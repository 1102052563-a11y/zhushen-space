//! 桌面端专用 SQLite。命令只接受游戏操作，前端不能提供路径、表名或 SQL。
mod agent;
mod agent_history;
mod branch;
mod fact_vectors;
mod full;
mod history;
mod images;
mod library;
mod live_messages;
mod live_slots;
mod narrative;
pub(crate) mod protection;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs::{self, File},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::{ipc, Manager, State, WebviewWindow};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
type Changes = BTreeMap<String, Option<String>>;
const APPLICATION_ID: i64 = 0x4C484753; // LHGS
const VERSION: i64 = 2;
const UNDO: &str = "undo-point";

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
enum Request {
    Info {
        #[serde(default)]
        startup: bool,
    },
    Images {
        action: String,
        #[serde(default)]
        payload: Value,
    },
    Library {
        action: String,
        #[serde(default)]
        payload: Value,
    },
    Agent {
        action: agent::Action,
        expected: Option<String>,
    },
    AgentHistoryOpen(agent_history::Open),
    AgentHistoryPage(agent_history::Page),
    Narrative {
        action: narrative::Action,
        expected: Option<String>,
    },
    FactVectors {
        action: fact_vectors::Action,
    },
    OpenResources,
    FullList,
    FullBackup,
    FullRestore {
        name: String,
    },
    MigrationBegin,
    MigrationSlot {
        slot: Value,
    },
    MigrationCommit {
        slots: i64,
        messages: Vec<Value>,
        archive: Vec<Value>,
        states: Changes,
    },
    MigrationRollback,
    TrimCaches,
    States,
    StatePatch {
        changes: Changes,
    },
    SlotGet {
        id: String,
        #[serde(default, rename = "deferImages")]
        defer_images: bool,
    },
    SlotHasChat {
        id: String,
    },
    StoryImage {
        token: String,
    },
    StoryImages {
        tokens: Vec<String>,
    },
    SlotPut {
        slot: Value,
    },
    SlotPutLive {
        slot: Value,
        expected: String,
        #[serde(rename = "embedUndo")]
        embed_undo: bool,
    },
    SlotUndoHead,
    SlotRestoreHead {
        id: String,
    },
    RestoreSlot {
        id: String,
        changes: Changes,
        token: String,
        expected: Option<String>,
    },
    RestoreUndo {
        changes: Changes,
        token: String,
        expected: Option<String>,
    },
    SlotAddMany {
        slots: Vec<Value>,
    },
    SlotDelete {
        id: String,
    },
    SlotKeys,
    SlotMeta,
    SlotEditMeta {
        id: String,
        name: Option<String>,
        #[serde(rename = "updatedAt")]
        updated_at: Option<u64>,
        pinned: Option<bool>,
    },
    SlotAll,
    Messages {
        cursor: Option<history::Cursor>,
        #[serde(default, rename = "deferImages")]
        defer_images: bool,
    },
    MessageWindow(history::Window),
    BranchWindow(branch::Window),
    MessageEdit {
        expected: String,
        id: i64,
        content: String,
    },
    MessagesPatchTail(live_messages::TailPatch),
    MessagesPatch {
        put: Vec<Value>,
        remove: Vec<i64>,
        #[serde(default, rename = "compactImages")]
        compact_images: bool,
    },
    MessagesReplace {
        messages: Vec<Value>,
    },
    Archive {
        cursor: Option<history::Cursor>,
    },
    ArchiveAppend {
        entries: Vec<Value>,
    },
    ArchiveReplace {
        entries: Vec<Value>,
    },
    Restore {
        changes: Changes,
        messages: Vec<Value>,
        archive: Option<Vec<Value>>,
        #[serde(default)]
        images: Value,
        undo: Option<Value>,
        #[serde(rename = "keepUndo")]
        keep_undo: bool,
    },
}

#[derive(Default)]
pub struct Storage(Mutex<Option<Database>>);

struct Database {
    conn: Connection,
    agent_history: Option<agent_history::Session>,
    counts: Option<history::Counts>,
    search: history::Search,
    branch_index: Option<branch::Index>,
    story: images::StoryImages,
    path: PathBuf,
    base: PathBuf,
    retired: bool,
    // 每个窗口会缓存一份实时状态，不能让第二个实例用过期缓存覆盖进度。
    _lock: File,
}

impl Database {
    fn open(root: &Path) -> Result<Self> {
        fs::create_dir_all(root)?;
        full::check_dir(root)?;
        let lock = File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(root.join("game.lock"))?;
        lock.try_lock()
            .map_err(|_| "无法锁定游戏数据库，请关闭其他正在运行的轮回乐园窗口后重试")?;
        let active = full::active_root(root)?;
        let path = active.join("game.sqlite3");
        let conn = Connection::open_with_flags(
            &path,
            OpenFlags::SQLITE_OPEN_READ_WRITE
                | OpenFlags::SQLITE_OPEN_CREATE
                | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?;
        conn.busy_timeout(Duration::from_secs(5))?;
        let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
        let app_id: i64 = conn.pragma_query_value(None, "application_id", |row| row.get(0))?;
        if version > VERSION {
            return Err("该数据库由更新版本创建，请升级客户端".into());
        }
        conn.execute_batch(
            "PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON;",
        )?;
        if version == 0 && app_id == 0 {
            if conn.query_row("SELECT count(*) FROM sqlite_master", [], |row| {
                row.get::<_, i64>(0)
            })? != 0
            {
                return Err("数据库中已有其他数据，无法初始化".into());
            }
            let tx = conn.unchecked_transaction()?;
            tx.execute_batch(include_str!("schema.sql"))?;
            images::schema(&tx)?;
            library::schema(&tx)?;
            tx.pragma_update(None, "application_id", APPLICATION_ID)?;
            tx.pragma_update(None, "user_version", VERSION)?;
            tx.commit()?;
        } else if app_id != APPLICATION_ID || !matches!(version, 1 | VERSION) {
            return Err("无法识别本机游戏数据库".into());
        } else if version == 1 {
            upgrade_v1(&conn, &active)?;
            conn.execute_batch(
                "PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE);",
            )?;
        }
        agent::schema(&conn)?;
        narrative::schema(&conn)?;
        fact_vectors::schema(&conn)?;
        conn.execute_batch("PRAGMA journal_mode=WAL;")?;
        history::track_messages(&conn)?;
        Ok(Self {
            conn,
            agent_history: None,
            counts: None,
            search: history::Search::default(),
            branch_index: None,
            story: images::StoryImages::default(),
            path,
            base: root.to_path_buf(),
            retired: false,
            _lock: lock,
        })
    }

    fn migrated(&self) -> Result<bool> {
        Ok(self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM migrations WHERE id=1)",
            [],
            |row| row.get(0),
        )?)
    }

    fn info(&self) -> Result<String> {
        // 封面只检查是否存在未完回合。恢复面板仍由游戏模块读取和解密。
        let counts: [i64; 5] = self.conn.query_row(
            "SELECT (SELECT count(*) FROM slots), (SELECT count(*) FROM messages),
                    (SELECT count(*) FROM archive), (SELECT count(*) FROM game_state),
                    EXISTS(SELECT 1 FROM agent_checkpoint) OR EXISTS(SELECT 1 FROM narrative_checkpoint)",
            [],
            |row| Ok([row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?]),
        )?;
        Ok(
            json!({"path": self.path, "version": VERSION, "migrated": self.migrated()?,
            "slots":counts[0], "messages":counts[1], "archive":counts[2], "states":counts[3],
            "hasPendingTurn":counts[4] != 0})
            .to_string(),
        )
    }

    fn rollback(&self) -> Result<()> {
        if !self.conn.is_autocommit() {
            self.conn.execute_batch("ROLLBACK")?;
        }
        Ok(())
    }

    // 多个大存档逐个穿过 IPC。所有旧数据和迁移标志在同一次 COMMIT 后才可见。
    fn migrate(&self, req: Request) -> Result<String> {
        let db = &self.conn;
        let root = self.path.parent().ok_or("数据库目录无效")?;
        let writer = self.story.writer(root);
        match req {
            Request::MigrationBegin => {
                self.rollback()?; // 上次导入时重载了页面
                if self.migrated()? {
                    return Err("旧数据已迁移".into());
                }
                db.execute_batch("BEGIN IMMEDIATE")?;
            }
            Request::MigrationRollback => self.rollback()?,
            _ if db.is_autocommit() => return Err("没有正在执行的迁移".into()),
            Request::MigrationSlot { slot } => {
                write_slot(db, writer, slot, false)?;
            }
            Request::MigrationCommit {
                slots,
                mut messages,
                archive,
                states,
            } => {
                let count: i64 = db.query_row("SELECT count(*) FROM slots", [], |r| r.get(0))?;
                if count != slots {
                    return Err("迁移存档数量不一致".into());
                }
                write_messages(db, writer, &mut messages, false)?;
                write_archive(db, writer, archive, true)?;
                write_states(db, states)?;
                db.execute("INSERT INTO migrations(id) VALUES(1)", [])?;
                db.execute_batch("COMMIT")?;
            }
            _ => return Err("非法迁移请求".into()),
        }
        Ok("null".into())
    }

    fn clear_indexes(&mut self) {
        self.search = history::Search::default();
        self.branch_index = None;
        self.counts = None;
    }

    // 只释放可以重建的索引。保留连接、临时版本表、Agent 历史会话和已签发的图片句柄。
    fn trim_caches(&mut self) -> Result<()> {
        if self.retired || !self.conn.is_autocommit() {
            return Ok(());
        }
        self.clear_indexes();
        self.conn.flush_prepared_statement_cache();
        self.conn.release_memory()?;
        Ok(())
    }

    fn run(&mut self, req: Request) -> Result<String> {
        let result = self.dispatch(req);
        self.story.finish_request(result.is_ok());
        result
    }

    fn dispatch(&mut self, req: Request) -> Result<String> {
        use Request::*;
        if matches!(req, TrimCaches) {
            self.trim_caches()?;
            return Ok("null".into());
        }
        if self.retired {
            return Err("完整备份已恢复，等待重新载入".into());
        }
        match req {
            Info { startup } => {
                let info = self.info()?;
                // WebView 重载会复用连接。仅新页面启动后放弃上一页的会话，
                // 普通状态查询、同页读档、后台回收均不能使仍在使用的句柄失效。
                if startup && self.conn.is_autocommit() {
                    self.story = images::StoryImages::default();
                    self.agent_history = None;
                    self.clear_indexes();
                }
                return Ok(info);
            }
            MigrationBegin | MigrationRollback | MigrationSlot { .. } | MigrationCommit { .. } => {
                let result = self.migrate(req);
                if result.is_err() {
                    self.rollback()?;
                }
                return result;
            }
            _ if !self.conn.is_autocommit() || !self.migrated()? => {
                return Err("游戏数据库尚未完成迁移".into())
            }
            Images { action, payload } => return images::request(self, &action, payload),
            Library { action, payload } => return library::request(self, &action, payload),
            Agent { action, expected } => {
                return agent::request(&mut self.conn, action, expected.as_deref())
            }
            Narrative { action, expected } => {
                return narrative::request(&mut self.conn, action, expected.as_deref())
            }
            FactVectors { action } => return fact_vectors::request(&mut self.conn, action),
            OpenResources => return full::show(self),
            FullList => return full::list(self),
            FullBackup => return full::create(self),
            FullRestore { name } => return full::restore(self, &name),
            _ => {}
        }
        let root = self.path.parent().ok_or("数据库目录无效")?;
        let db = &mut self.conn;
        let writer = self.story.writer(root);
        match req {
            AgentHistoryOpen(request) => return request.open(db, &mut self.agent_history),
            AgentHistoryPage(request) => {
                return request.read(db, root, self.agent_history.as_ref())
            }
            States => {
                let mut stmt = db.prepare("SELECT key, value FROM game_state")?;
                let pairs = stmt
                    .query_map([], |row| {
                        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                    })?
                    .collect::<rusqlite::Result<BTreeMap<_, _>>>()?;
                let states: BTreeMap<_, _> = pairs
                    .into_iter()
                    .map(|(k, v)| Ok((k, protection::open(&v)?)))
                    .collect::<Result<_>>()?;
                return Ok(serde_json::to_string(&states)?);
            }
            StoryImage { token } => {
                return Ok(serde_json::to_string(&self.story.read(root, &token)?)?);
            }
            StoryImages { tokens } => return self.story.batch(root, &tokens),
            SlotHasChat { id } => {
                let present: bool = db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM slots WHERE id=?1 AND json_array_length(body,'$.data.messages')>0)",
                    [id], |r| r.get(0),
                )?;
                return Ok(present.to_string());
            }
            SlotGet { id, defer_images } => {
                let body: Option<String> = db
                    .query_row("SELECT body FROM slots WHERE id=?1", [id], |row| row.get(0))
                    .optional()?;
                return body
                    .map(|text| decode(root, &text, true, defer_images.then_some(&mut self.story)))
                    .unwrap_or_else(|| Ok("null".into()));
            }
            SlotMeta => return records(db, "SELECT meta FROM slots ORDER BY id"),
            SlotEditMeta {
                id,
                name,
                updated_at,
                pinned,
            } => edit_slot_meta(db, &id, name.as_deref(), updated_at, pinned)?,
            SlotAll => {
                return collect_records(db, "SELECT body FROM slots ORDER BY id", |body| {
                    decode(root, body, true, None)
                })
            }
            SlotKeys => return records(db, "SELECT json_quote(id) FROM slots ORDER BY id"),
            MessageWindow(window) => {
                return window.read(
                    db,
                    root,
                    &mut self.story,
                    &mut self.counts,
                    &mut self.search,
                )
            }
            BranchWindow(window) => return window.read(db, &mut self.branch_index),
            MessageEdit {
                expected,
                id,
                content,
            } => return live_messages::edit(db, writer, &expected, id, content),
            MessagesPatchTail(patch) => return patch.apply(db, root, &mut self.story),
            Messages {
                cursor,
                defer_images,
            } => {
                return history::page(
                    db,
                    root,
                    history::Table::Messages,
                    cursor,
                    defer_images.then_some(&mut self.story),
                )
            }
            Archive { cursor } => {
                return history::page(db, root, history::Table::Archive, cursor, None)
            }
            SlotPut { slot } => {
                return Ok(serde_json::to_string(&write_slot(db, writer, slot, true)?)?)
            }
            SlotPutLive {
                slot,
                expected,
                embed_undo,
            } => return live_slots::save(db, writer, slot, &expected, embed_undo),
            SlotUndoHead => return live_slots::head(db, root),
            SlotRestoreHead { id } => return live_slots::restore_head(db, root, &id),
            RestoreSlot {
                id,
                changes,
                token,
                expected,
            } => live_slots::restore_slot(db, root, &id, changes, &token, expected.as_deref())?,
            RestoreUndo {
                changes,
                token,
                expected,
            } => live_slots::restore(db, root, changes, &token, expected.as_deref())?,
            SlotDelete { id } => {
                db.execute("DELETE FROM slots WHERE id=?1", [id])?;
            }
            _ => {
                let tx = db.transaction()?;
                match req {
                    SlotAddMany { slots } => {
                        for slot in slots {
                            write_slot(&tx, writer, slot, false)?;
                        }
                    }
                    StatePatch { changes } => write_states(&tx, changes)?,
                    MessagesPatch {
                        mut put,
                        remove,
                        compact_images,
                    } => {
                        live_messages::patch(&tx, writer, &mut put, remove)?;
                        if compact_images {
                            // 沿用已经打包的消息。签发或序列化失败会回滚，只有提交成功才返回句柄。
                            let response = self.story.receipts(&mut put)?;
                            tx.commit()?;
                            return Ok(response);
                        }
                    }
                    MessagesReplace { messages } => replace_messages(&tx, writer, messages)?,
                    ArchiveAppend { entries } => write_archive(&tx, writer, entries, false)?,
                    ArchiveReplace { entries } => replace_archive(&tx, writer, entries)?,
                    Restore {
                        changes,
                        messages,
                        archive,
                        images,
                        undo,
                        keep_undo,
                    } => {
                        write_states(&tx, changes)?;
                        replace_messages(&tx, writer, messages)?;
                        if !images.is_null() {
                            images::restore(&tx, writer, images)?;
                        }
                        if let Some(entries) = archive {
                            replace_archive(&tx, writer, entries)?;
                        }
                        if !keep_undo {
                            if let Some(slot) = undo {
                                if slot["id"] != UNDO {
                                    return Err("回退点编号无效".into());
                                }
                                write_slot(&tx, writer, slot, true)?;
                            } else {
                                tx.execute("DELETE FROM slots WHERE id=?1", [UNDO])?;
                            }
                        }
                    }
                    _ => unreachable!(),
                }
                tx.commit()?;
            }
        }
        Ok("null".into())
    }
}

// v1 的图片内嵌在存档和对话中。仅收集主键，逐行迁移，避免同时加载所有大存档。
fn upgrade_v1(db: &Connection, root: &Path) -> Result<()> {
    let tx = db.unchecked_transaction()?;
    let story = images::StoryImages::default();
    images::schema(&tx)?;
    library::schema(&tx)?;
    for (table, key, field) in [
        ("game_state", "key", "value"),
        ("slots", "id", "body"),
        ("messages", "id", "body"),
        ("archive", "seq", "body"),
    ] {
        let keys = tx
            .prepare(&format!("SELECT {key} FROM {table}"))?
            .query_map([], |r| r.get::<_, rusqlite::types::Value>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut get = tx.prepare(&format!("SELECT {field} FROM {table} WHERE {key}=?1"))?;
        let mut put = tx.prepare(&format!("UPDATE {table} SET {field}=?2 WHERE {key}=?1"))?;
        for id in keys {
            let text: String = get.query_row([&id], |r| r.get(0))?;
            let wrapped = match table {
                "game_state" => protection::seal(&text)?,
                "slots" => {
                    let slot: Value = serde_json::from_str(&text)?;
                    if id
                        != rusqlite::types::Value::Text(write_slot(
                            &tx,
                            story.writer(root),
                            slot,
                            true,
                        )?)
                    {
                        return Err("旧存档的编号不一致".into());
                    }
                    continue;
                }
                _ => {
                    let mut item = serde_json::from_str(&text)?;
                    images::pack(root, &mut item)?;
                    serde_json::to_string(&item)?
                }
            };
            put.execute(params![id, wrapped])?;
        }
    }
    tx.pragma_update(None, "user_version", VERSION)?;
    tx.commit()?;
    Ok(())
}

fn decode(
    root: &Path,
    body: &str,
    slot: bool,
    story: Option<&mut images::StoryImages>,
) -> Result<String> {
    let mut item: Value = serde_json::from_str(body)?;
    if slot {
        protection::open_slot(&mut item)?;
        if let Some(story) = story {
            story.defer_slot(&mut item["data"])?;
        }
        images::unpack(root, &mut item["data"])?;
    } else {
        if let Some(story) = story {
            story.defer_message(&mut item)?;
        }
        images::unpack(root, &mut item)?;
    }
    Ok(serde_json::to_string(&item)?)
}

// 存档列表不查询含图片的 body 列。
fn records(db: &Connection, query: &str) -> Result<String> {
    collect_records(db, query, |text| Ok(text.to_owned()))
}

fn collect_records(
    db: &Connection,
    query: &str,
    decode_row: impl Fn(&str) -> Result<String>,
) -> Result<String> {
    let mut stmt = db.prepare(query)?;
    let mut rows = stmt.query([])?;
    let mut out = String::from("[");
    while let Some(row) = rows.next()? {
        if out.len() > 1 {
            out.push(',');
        }
        out.push_str(&decode_row(row.get_ref(0)?.as_str()?)?);
    }
    out.push(']');
    Ok(out)
}

fn write_slot(
    db: &Connection,
    writer: images::Writer,
    mut slot: Value,
    overwrite: bool,
) -> Result<String> {
    let id = prepare_slot(writer, &mut slot)?;
    let body = serde_json::to_string(&slot)?;
    slot.as_object_mut().ok_or("无效存档")?.remove("data");
    insert_slot(db, &id, &slot, &body, overwrite)?;
    Ok(id)
}

fn prepare_slot(writer: images::Writer, slot: &mut Value) -> Result<String> {
    let id = slot["id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .ok_or("存档编号无效")?
        .to_owned();
    if !slot["data"]["stores"].is_object() {
        return Err("存档快照无效".into());
    }
    writer.pack(&mut slot["data"])?;
    protection::seal_slot(slot)?;
    Ok(id)
}

fn insert_slot(db: &Connection, id: &str, slot: &Value, body: &str, overwrite: bool) -> Result<()> {
    let sql = if overwrite {
        "INSERT INTO slots(id,meta,body) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET meta=excluded.meta,body=excluded.body"
    } else {
        "INSERT INTO slots(id,meta,body) VALUES(?1,?2,?3)"
    };
    let meta = slot.to_string();
    images::reject_embedded(&meta)?;
    db.execute(sql, params![id, meta, body])?;
    Ok(())
}

// 只接受白名单字段。元数据与存档内容在同一条语句中更新，不展开加密状态和配图。
fn edit_slot_meta(
    db: &Connection,
    id: &str,
    name: Option<&str>,
    updated_at: Option<u64>,
    pinned: Option<bool>,
) -> Result<()> {
    let mut patch = json!({});
    if let Some(name) = name.map(str::trim).filter(|s| !s.is_empty()) {
        patch["name"] = json!(name);
    }
    if let Some(time) = updated_at {
        patch["updatedAt"] = json!(time);
    }
    if let Some(flag) = pinned {
        patch["branch"] = json!({ "pinned": flag });
    }
    let patch = patch.to_string();
    images::reject_embedded(&patch)?;
    let changed = db.execute(
        "UPDATE slots SET meta=json_patch(meta,?2),body=json_patch(body,?2)
         WHERE id=?1 AND json_extract(meta,'$.id')=?1 AND json_extract(body,'$.id')=?1
           AND (?3 OR (json_type(meta,'$.branch')='object' AND json_type(body,'$.branch')='object'))",
        params![id, patch, pinned.is_none()],
    )?;
    if changed != 1 {
        return Err("未找到要修改的存档或支线。".into());
    }
    Ok(())
}

fn write_states(db: &Connection, changes: Changes) -> Result<()> {
    let mut put = db.prepare_cached("INSERT INTO game_state(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value")?;
    for (key, value) in changes {
        if !key.starts_with("drpg-") && key != "zhushen-save-v1" {
            return Err("游戏状态键无效".into());
        }
        if let Some(text) = value {
            images::reject_embedded(&key)?;
            images::reject_embedded(&text)?;
            put.execute([key, protection::seal(&text)?])?;
        } else {
            db.execute("DELETE FROM game_state WHERE key=?1", [key])?;
        }
    }
    Ok(())
}

fn replace_messages(
    db: &Connection,
    writer: images::Writer,
    mut messages: Vec<Value>,
) -> Result<()> {
    clear_messages(db)?;
    write_messages(db, writer, &mut messages, false)
}

// 领取者已在同一写事务中核验票据。只清除它自己的预览，不能误删成品或其它回合。
// 删除预览会推进分页版本。读回版本与消费票据一起提交，确保前端能接着写入正式回复。
fn consume_checkpoint(
    tx: &rusqlite::Transaction<'_>,
    floor: u64,
    key: Option<&str>,
    expected: Option<&str>,
    clear: fn(&Connection) -> Result<()>,
) -> Result<String> {
    if let Some(version) = expected {
        if history::version(tx)? != version {
            return Err("对话已变化，请重新读取".into());
        }
    }
    if let Some(key) = key.filter(|s| !s.is_empty()) {
        tx.execute(
            "DELETE FROM messages WHERE id=?1 AND json_extract(body,'$.role')='assistant'
               AND json_extract(body,'$.agentDraft')=?2",
            params![i64::try_from(floor)?, key],
        )?;
    }
    clear(tx)?;
    Ok(if expected.is_some() {
        json!({"version":history::version(tx)?}).to_string()
    } else {
        "null".into()
    })
}

fn clear_messages(db: &Connection) -> Result<()> {
    // 读档、回退和新游戏与上一条时间线的检查点一同切换，失败则一同回滚。
    agent::clear(db)?;
    narrative::clear(db)?;
    db.execute("DELETE FROM messages", [])?;
    Ok(())
}

fn write_messages(
    db: &Connection,
    writer: images::Writer,
    messages: &mut [Value],
    update: bool,
) -> Result<()> {
    let mut put = db.prepare_cached(if update {
        "INSERT INTO messages(id,body) VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET body=excluded.body"
    } else {
        "INSERT INTO messages(id,body) VALUES(?1,?2)"
    })?;
    for item in messages {
        let id = item["id"].as_i64().ok_or("对话编号无效")?;
        writer.pack(item)?;
        put.execute(params![id, item.to_string()])?;
    }
    Ok(())
}

fn replace_archive(db: &Connection, writer: images::Writer, entries: Vec<Value>) -> Result<()> {
    db.execute("DELETE FROM archive", [])?;
    write_archive(db, writer, entries, false)
}

fn write_archive(
    db: &Connection,
    writer: images::Writer,
    entries: Vec<Value>,
    preserve_seq: bool,
) -> Result<()> {
    let mut stmt = db.prepare_cached("INSERT INTO archive(seq,body) VALUES(?1,?2)")?;
    for mut item in entries {
        let seq = item
            .as_object_mut()
            .ok_or("正文归档记录无效")?
            .remove("seq");
        let id = if preserve_seq {
            seq.as_ref().and_then(Value::as_i64)
        } else {
            None
        };
        writer.pack(&mut item)?;
        stmt.execute(params![id, item.to_string()])?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn storage_request(
    window: WebviewWindow,
    storage: State<'_, Storage>,
    request: ipc::Request<'_>,
) -> std::result::Result<ipc::Response, String> {
    crate::ensure_local(&window)?;
    let ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("数据库需要二进制请求".into());
    };
    let req =
        serde_json::from_slice::<Request>(bytes).map_err(|_| "无法解析游戏数据，请检查存档格式")?;
    let mut state = storage
        .0
        .lock()
        .map_err(|_| "数据库状态异常，请重新启动客户端")?;
    if matches!(req, Request::Info { startup: true }) && state.as_ref().is_some_and(|db| db.retired)
    {
        *state = None;
    }
    if state.is_none() {
        // 后台通知可能早于首次打开数据库，不能为回收缓存反而创建连接。
        if matches!(req, Request::TrimCaches) {
            return Ok(ipc::Response::new(b"null".to_vec()));
        }
        let mut root = window
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?;
        if tauri::is_dev() {
            root.push("dev");
        }
        *state = Some(Database::open(&root).map_err(|e| format!("无法打开本机数据库，{e}"))?);
    }
    state
        .as_mut()
        .unwrap()
        .run(req)
        .map(|text| ipc::Response::new(text.into_bytes()))
        .map_err(|e| format!("SQLite 操作失败，{e}"))
}

#[cfg(test)]
mod tests;
