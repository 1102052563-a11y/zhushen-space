//! 长对话按主键向前读，避免 OFFSET 重扫和一次性展开整个图库。
use super::{decode, Result};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::Path;
mod search;
pub(super) use search::Search;

const MAX_ROWS: usize = 128;
const TARGET_BYTES: usize = 1024 * 1024;

pub(super) enum Table {
    Messages,
    Archive,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Cursor {
    // 字符串保留整个 SQLite INTEGER 范围，避免在 WebView 往返时被舍入。
    start: String,
    changes: u64,
    external: i64,
}

pub(super) fn page(
    db: &Connection,
    root: &Path,
    table: Table,
    cursor: Option<Cursor>,
    mut story: Option<&mut super::images::StoryImages>,
) -> Result<String> {
    // 前端已串行化整次读取。额外识别当前连接和其他连接的写入，拒绝把两份历史拼到一起。
    let changes = db.total_changes();
    let external: i64 = db.pragma_query_value(None, "data_version", |r| r.get(0))?;
    let start = match cursor {
        Some(c) if c.changes == changes && c.external == external => c.start.parse::<i64>()?,
        Some(_) => return Err("读取期间数据库发生变化，请重新读取对话".into()),
        None => i64::MIN,
    };
    let query = match table {
        Table::Messages => "SELECT id,body FROM messages WHERE id>=?1 ORDER BY id LIMIT ?2",
        Table::Archive => {
            "SELECT seq,json_set(body,'$.seq',seq) FROM archive WHERE seq>=?1 ORDER BY seq LIMIT ?2"
        }
    };
    let mut stmt = db.prepare_cached(query)?;
    let mut rows = stmt.query(params![start, (MAX_ROWS + 1) as i64])?;
    let mut out = String::from(r#"{"rows":["#);
    let mut next = None;
    let mut count = 0;
    while let Some(row) = rows.next()? {
        // 每条记录只展开一次。超过目标大小的单条消息仍要完整返回，下一页只预读主键。
        if count >= MAX_ROWS || out.len() >= TARGET_BYTES {
            next = Some(Cursor {
                start: row.get::<_, i64>(0)?.to_string(),
                changes,
                external,
            });
            break;
        }
        if count != 0 {
            out.push(',');
        }
        let body = row.get_ref(1)?.as_str()?;
        if super::images::has_refs(body) {
            out.push_str(&decode(root, body, false, story.as_deref_mut())?);
        } else {
            // 表中存放的已是序列化的 JSON，纯文本消息无需再次解析和编码。
            out.push_str(body);
        }
        count += 1;
    }
    // 释放本页读快照后再验证一次，覆盖外部提交恰好发生在首次检查和 SELECT 之间的情况。
    drop(rows);
    if db.pragma_query_value(None, "data_version", |r| r.get::<_, i64>(0))? != external {
        return Err("读取期间数据库发生变化，请重新读取对话".into());
    }
    out.push_str(r#"],"next":"#);
    out.push_str(&serde_json::to_string(&next)?);
    out.push('}');
    Ok(out)
}

// 普通状态、任务日志等写入不影响旧楼层。连接内的计数器与消息修改一起提交或回滚，
// 关闭连接即销毁，不修改数据库格式。连接外的写入仍用 SQLite data_version 检查。
pub(super) fn track_messages(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TEMP TABLE message_revision(session TEXT, revision INTEGER, dirty INTEGER);
         INSERT INTO message_revision VALUES(hex(randomblob(16)), 0, NULL);",
    )?;
    // 记录上次正文检索以来受影响的最小主键。主键改变时新旧位置都可能影响楼号。
    for (event, key) in [
        ("INSERT", "NEW.id"),
        ("UPDATE", "min(OLD.id, NEW.id)"),
        ("DELETE", "OLD.id"),
    ] {
        db.execute_batch(&format!(
            "CREATE TEMP TRIGGER messages_{event} AFTER {event} ON main.messages BEGIN
             UPDATE message_revision SET revision = revision + 1,
             dirty = CASE WHEN dirty IS NULL OR {key} < dirty THEN {key} ELSE dirty END; END;"
        ))?;
    }
    Ok(())
}

pub(super) fn version(db: &Connection) -> Result<String> {
    let external: i64 = db.pragma_query_value(None, "data_version", |r| r.get(0))?;
    let local: String = db.query_row(
        "SELECT session || ':' || revision FROM temp.message_revision",
        [],
        |r| r.get(0),
    )?;
    Ok(format!("{local}:{external}"))
}

// 只记当前版本的统计值。连续翻页无须反复扫描数据库，也不在内存中保留正文。
pub(super) struct Counts {
    version: String,
    total: usize,
    users: Option<i64>,
}

impl Counts {
    fn read(db: &Connection, version: &str, users: bool) -> Result<Self> {
        let (total, users) = if users {
            db.query_row(
                "SELECT count(*), count(*) FILTER (WHERE json_extract(body,'$.role')='user')
                 FROM messages",
                [],
                |r| Ok((r.get::<_, i64>(0)?, Some(r.get(1)?))),
            )?
        } else {
            (
                db.query_row("SELECT count(*) FROM messages", [], |r| r.get::<_, i64>(0))?,
                None,
            )
        };
        Ok(Self {
            version: version.to_owned(),
            total: total as usize,
            users,
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Window {
    limit: usize,
    expected: Option<String>,
    start: Option<usize>,
    end: Option<usize>,
    id: Option<i64>,
    query: Option<String>,
    from: Option<usize>,
    #[serde(default)]
    backward: bool,
    count_users: Option<bool>,
}

// 楼层序号与消息主键不同。只从近端略过主键，不读取跨过的正文和图片。
fn key_at(db: &Connection, total: usize, index: usize) -> Result<i64> {
    let tail = total - index - 1;
    let sql = if index <= tail {
        "SELECT id FROM messages ORDER BY id LIMIT 1 OFFSET ?1"
    } else {
        "SELECT id FROM messages ORDER BY id DESC LIMIT 1 OFFSET ?1"
    };
    Ok(db.query_row(sql, [index.min(tail) as i64], |row| row.get(0))?)
}

impl Window {
    pub(super) fn read(
        self,
        db: &Connection,
        root: &Path,
        story: &mut super::images::StoryImages,
        counts: &mut Option<Counts>,
        search: &mut Search,
    ) -> Result<String> {
        use std::fmt::Write;
        let modes = [
            self.start.is_some(),
            self.end.is_some(),
            self.id.is_some(),
            self.query.is_some(),
        ];
        if !(1..=MAX_ROWS).contains(&self.limit) || modes.into_iter().filter(|x| *x).count() > 1 {
            return Err("对话分页参数无效".into());
        }
        let current = version(db)?;
        if self.expected.as_ref().is_some_and(|v| *v != current) {
            return Err("对话已变化，请重新读取".into());
        }
        let tx = db.unchecked_transaction()?;
        let need_users = self.expected.is_none() && self.count_users != Some(false);
        if counts
            .as_ref()
            .is_none_or(|c| c.version != current || (need_users && c.users.is_none()))
        {
            *counts = Some(Counts::read(&tx, &current, need_users)?);
        }
        let counts = counts.as_ref().ok_or("读取楼层总数失败")?;
        let total = counts.total;
        if total == 0 {
            *search = Search::default();
        }
        let found = if let Some(id) = self.id {
            use rusqlite::OptionalExtension;
            tx.query_row(
                "SELECT (SELECT count(*) FROM messages WHERE id < ?1)
                 FROM messages WHERE id = ?1",
                [id],
                |r| r.get::<_, i64>(0),
            )
            .optional()?
            .map(|n| n as usize)
        } else if let Some(query) = &self.query {
            search.find(&tx, total, &current, query, self.from, self.backward)?
        } else {
            None
        };
        let seeking = self.id.is_some() || self.query.is_some();
        // 默认从尾部倒取，命中搜索或指定 start 时则从目标楼向后取。
        let reverse = self.start.is_none() && !seeking;
        let edge = if seeking {
            found.unwrap_or(0)
        } else {
            self.start.or(self.end).unwrap_or(total).min(total)
        };
        let mut page = Vec::with_capacity(self.limit);
        let in_bounds = if reverse { edge > 0 } else { edge < total };
        if (!seeking || found.is_some()) && in_bounds {
            let first = if reverse { edge - 1 } else { edge };
            let key = key_at(&tx, total, first)?;
            let mut stmt = tx.prepare_cached(if reverse {
                "SELECT body FROM messages WHERE id<=?1 ORDER BY id DESC LIMIT ?2"
            } else {
                "SELECT body FROM messages WHERE id>=?1 ORDER BY id LIMIT ?2"
            })?;
            let mut rows = stmt.query(params![key, self.limit as i64])?;
            let mut bytes = 0;
            while let Some(row) = rows.next()? {
                let raw = row.get_ref(0)?.as_str()?;
                if !page.is_empty() && bytes + raw.len() > TARGET_BYTES {
                    break;
                }
                let body = if super::images::has_refs(raw) {
                    decode(root, raw, false, Some(story))?
                } else {
                    raw.to_owned()
                };
                bytes += body.len() + 1;
                page.push(body);
                if bytes >= TARGET_BYTES {
                    break;
                }
            }
        }
        let start = if reverse {
            page.reverse();
            edge - page.len()
        } else {
            edge
        };
        let mut out = format!(
            r#"{{"start":{start},"total":{total},"version":{}"#,
            serde_json::to_string(&current)?
        );
        if seeking {
            write!(out, r#","match":{}"#, serde_json::to_string(&found)?)?;
        }
        if need_users {
            let n = counts.users.ok_or("读取对话回合数失败")?;
            write!(out, r#","userCount":{n}"#)?;
        }
        tx.commit()?;
        if version(db)? != current {
            return Err("读取期间对话已变化，请重新读取".into());
        }
        out.push_str(r#","rows":["#);
        for (i, body) in page.into_iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(&body);
        }
        out.push_str("]}");
        Ok(out)
    }
}
