//! 用户世界书与正文预设。文件可独立编辑，SQLite 记录顺序、首次命名和最后一次有效内容。
use super::{Database, Result};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File, Metadata, OpenOptions},
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
};

pub(super) const KINDS: [&str; 3] = ["worldBooks", "textWorldBooks", "textPresets"];

pub(super) fn schema(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS library_items (
           kind TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, position INTEGER NOT NULL,
           etag TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(kind,id)
         )",
    )?;
    Ok(())
}

fn ready(db: &Connection) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM migrations WHERE id=41)",
        [],
        |r| r.get(0),
    )?)
}

fn linked(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    meta.file_type().is_symlink()
}

fn single_link(file: &File) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
        };
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: 文件句柄在调用期间保持打开，输出指针指向已分配的结构体。
        let ok = unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) };
        ok != 0 && info.nNumberOfLinks == 1
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        file.metadata().is_ok_and(|m| m.nlink() == 1)
    }
}

fn check_dir(path: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_dir() || linked(&meta) {
        return Err("资料库目录不能使用链接或联接点".into());
    }
    Ok(())
}

fn directory(parent: &Path, name: &str) -> Result<PathBuf> {
    check_dir(parent)?;
    let path = parent.join(name);
    if let Err(error) = fs::create_dir(&path) {
        if error.kind() != ErrorKind::AlreadyExists {
            return Err(error.into());
        }
    }
    check_dir(&path)?;
    Ok(path)
}

fn read(path: &Path) -> Result<Option<Vec<u8>>> {
    check_dir(path.parent().ok_or("缺少资料库目录")?)?;
    let meta = match fs::symlink_metadata(path) {
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        result => result?,
    };
    if !meta.is_file() || linked(&meta) {
        return Err("仅支持普通 JSON 文件".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let mut file = options.open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() || linked(&meta) || !single_link(&file) {
        return Err("资料库不接受链接文件".into());
    }
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    Ok(Some(bytes))
}

fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

// 路径仅由固定类别和生成的文件名拼成。改名不改变文件位置，id 不直接参与路径拼接。
fn filename(title: &str, id: &str) -> String {
    let safe: String = title
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '-')
        .take(32)
        .collect();
    format!("item-{safe}-{}.json", &digest(id.as_bytes())[..20])
}

fn validate(item: &Value) -> Result<(&str, &str)> {
    let id = item["id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or("资料缺少 id")?;
    let name = item["name"].as_str().ok_or("资料缺少名称")?;
    if item["builtin"].as_bool() == Some(true)
        || !item["entries"]
            .as_array()
            .is_some_and(|entries| entries.iter().all(Value::is_object))
        || (item.get("regexScripts").is_some() && !item["regexScripts"].is_array())
    {
        return Err("请使用用户世界书或正文预设格式".into());
    }
    Ok((id, name))
}

struct Item {
    id: String,
    title: String,
    etag: String,
    body: String,
}

fn items(conn: &Connection, kind: &str) -> Result<Vec<Item>> {
    let mut stmt = conn
        .prepare("SELECT id,title,etag,body FROM library_items WHERE kind=?1 ORDER BY position")?;
    let rows = stmt.query_map([kind], |r| {
        Ok(Item {
            id: r.get(0)?,
            title: r.get(1)?,
            etag: r.get(2)?,
            body: r.get(3)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn external(path: &Path, item: &Item, kind: &str) -> Result<Option<(Value, String)>> {
    let bytes = read(path)?.ok_or("文件缺失")?;
    let etag = digest(&bytes);
    if etag == item.etag {
        return Ok(None);
    }
    let value: Value =
        serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes))?;
    if validate(&value)?.0 != item.id {
        return Err("外部修改不能更改 id".into());
    }
    // 对外部文件检查实际条目类型，避免把仅语法正确的损坏数据覆盖到最后有效副本。
    let preset = kind == "textPresets";
    if preset != value["regexScripts"].is_array()
        || !value["entries"].as_array().is_some_and(|entries| {
            entries.iter().all(|entry| {
                entry["content"].is_string()
                    && if preset {
                        entry["role"].is_string() && !entry["identifier"].is_null()
                    } else {
                        entry["key"]
                            .as_array()
                            .is_some_and(|keys| keys.iter().all(Value::is_string))
                    }
            })
        })
    {
        return Err("条目与当前资料分类不符，请检查世界书关键词或预设角色及内容".into());
    }
    Ok(Some((value, etag)))
}

// 合法外部编辑直接生效。损坏、缺失或被替换为链接的文件保持原样，单项回退到上一次有效内容。
fn load(conn: &mut Connection, root: &Path) -> Result<String> {
    let tx = conn.transaction()?;
    let mut data = json!({});
    let mut files = json!({});
    let mut issues = Vec::new();
    for kind in KINDS {
        let dir = directory(root, kind)?;
        let mut entries = Vec::new();
        files[kind] = json!({});
        for item in items(&tx, kind)? {
            let file = filename(&item.title, &item.id);
            files[kind][&item.id] = json!(file);
            match external(&dir.join(&file), &item, kind) {
                Ok(Some((value, etag))) => {
                    tx.execute(
                        "UPDATE library_items SET body=?3,etag=?4 WHERE kind=?1 AND id=?2",
                        params![kind, item.id, value.to_string(), etag],
                    )?;
                    entries.push(value);
                    continue;
                }
                Ok(None) => {}
                Err(error) => issues.push(format!("{kind}/{file}，{error}")),
            }
            entries.push(serde_json::from_str(&item.body)?);
        }
        data[kind] = Value::Array(entries);
    }
    tx.commit()?;
    Ok(json!({"data": data, "files": files, "issues": issues, "path": root}).to_string())
}

struct Change {
    path: PathBuf,
    expected: Option<String>,
    content: Option<Vec<u8>>,
}

impl Change {
    // 先整批预检，再在每次原子替换前重新核对。重试时可接受上次已落盘的相同字节。
    fn check(&self) -> Result<bool> {
        let current = read(&self.path)?;
        if current == self.content {
            return Ok(false);
        }
        if current.as_deref().map(digest) != self.expected {
            let name = self.path.file_name().unwrap().to_string_lossy();
            return Err(format!(
                "「{name}」已在外部更改。请先导出未保存的编辑，再从资料库重新载入。"
            )
            .into());
        }
        Ok(true)
    }

    fn apply(self) -> Result<()> {
        if let Some(content) = &self.content {
            let mut tmp = tempfile::NamedTempFile::new_in(self.path.parent().unwrap())?;
            tmp.write_all(content)?;
            tmp.as_file().sync_all()?;
            if self.check()? {
                if self.expected.is_none() {
                    tmp.persist_noclobber(&self.path)?;
                } else {
                    tmp.persist(&self.path)?;
                }
            }
        } else if self.check()? {
            fs::remove_file(&self.path)?;
        }
        Ok(())
    }
}

fn save(conn: &mut Connection, root: &Path, data: Value, initialize: bool) -> Result<String> {
    let tx = conn.transaction()?;
    let mut changes = Vec::new();
    let mut files = json!({});
    for kind in KINDS {
        let dir = directory(root, kind)?;
        files[kind] = json!({});
        let mut previous: HashMap<_, _> = items(&tx, kind)?
            .into_iter()
            .map(|v| (v.id.clone(), v))
            .collect();
        let mut seen = HashSet::new();
        for (position, value) in data[kind]
            .as_array()
            .ok_or("资料库数据不完整")?
            .iter()
            .enumerate()
        {
            let position = i64::try_from(position)?;
            let (id, name) = validate(value)?;
            if !seen.insert(id) {
                return Err("同类资料包含重复 id，请检查导入文件".into());
            }
            let old = previous.remove(id);
            let title = old.as_ref().map_or(name, |v| v.title.as_str());
            let file = filename(title, id);
            files[kind][id] = json!(file);
            let body = value.to_string();
            if old.as_ref().is_some_and(|v| v.body == body) {
                tx.execute(
                    "UPDATE library_items SET position=?3 WHERE kind=?1 AND id=?2 AND position<>?3",
                    params![kind, id, position],
                )?;
                continue;
            }
            let bytes = serde_json::to_vec_pretty(value)?;
            tx.execute(
                "INSERT OR REPLACE INTO library_items(kind,id,title,position,etag,body)
                VALUES(?1,?2,?3,?4,?5,?6)",
                params![kind, id, title, position, digest(&bytes), body],
            )?;
            changes.push(Change {
                path: dir.join(file),
                expected: old.map(|v| v.etag),
                content: Some(bytes),
            });
        }
        for old in previous.into_values() {
            tx.execute(
                "DELETE FROM library_items WHERE kind=?1 AND id=?2",
                params![kind, old.id],
            )?;
            changes.push(Change {
                path: dir.join(filename(&old.title, &old.id)),
                expected: Some(old.etag),
                content: None,
            });
        }
    }
    if initialize {
        tx.execute("INSERT INTO migrations(id) VALUES(41)", [])?;
    }
    for change in &changes {
        change.check()?;
    }
    for change in changes {
        change.apply()?;
    }
    tx.commit()?;
    Ok(files.to_string())
}

fn open_folder(root: &Path) -> Result<String> {
    #[cfg(windows)]
    let opener =
        PathBuf::from(std::env::var_os("SystemRoot").ok_or("找不到系统目录")?).join("explorer.exe");
    #[cfg(target_os = "macos")]
    let opener = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let opener = "xdg-open";
    std::process::Command::new(opener).arg(root).spawn()?;
    Ok("null".into())
}

pub(super) fn request(db: &mut Database, action: &str, payload: Value) -> Result<String> {
    let initialized = ready(&db.conn)?;
    if action == "ready" {
        return Ok(initialized.to_string());
    }
    let root = directory(db.path.parent().ok_or("资料库路径不可用")?, "library")?;
    match action {
        "initialize" if !initialized => save(&mut db.conn, &root, payload, true),
        "save" if initialized => save(&mut db.conn, &root, payload, false),
        "load" if initialized => load(&mut db.conn, &root),
        "open" if initialized => open_folder(&root),
        _ => Err("资料库状态与操作不匹配".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (Connection, tempfile::TempDir, Value) {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE migrations (id INTEGER PRIMARY KEY)")
            .unwrap();
        schema(&db).unwrap();
        let data = json!({
            "worldBooks":[{"id":"../id", "name":"../CON:书", "entries":[]}],
            "textWorldBooks":[{"id":"../id", "name":"正文世界", "entries":[]}],
            "textPresets":[{"id":"builtin:我的预设", "name":"预设", "entries":[], "regexScripts":[]}]
        });
        (db, tempfile::tempdir().unwrap(), data)
    }

    fn snapshot(db: &mut Connection, root: &Path) -> Value {
        serde_json::from_str(&load(db, root).unwrap()).unwrap()
    }

    #[test]
    fn independent_files_external_edit_and_delete() {
        let (mut db, root, mut data) = setup();
        let dir = root.path();
        assert!(!ready(&db).unwrap());
        save(&mut db, dir, data.clone(), true).unwrap();
        assert!(ready(&db).unwrap());
        let original = snapshot(&mut db, dir);
        assert_eq!(original["data"], data);
        for kind in KINDS {
            assert_eq!(fs::read_dir(dir.join(kind)).unwrap().count(), 1);
        }
        let file = original["files"]["worldBooks"]["../id"].as_str().unwrap();
        assert!(!file.contains(['/', '\\', ':']));
        let path = dir.join("worldBooks").join(file);
        data["worldBooks"][0]["name"] = json!("外部改名");
        let bytes = data["worldBooks"][0].to_string();
        fs::write(&path, format!("\u{feff}{bytes}")).unwrap();
        assert_eq!(snapshot(&mut db, dir)["data"], data);
        data["textPresets"] = json!([]);
        save(&mut db, dir, data.clone(), false).unwrap();
        assert_eq!(snapshot(&mut db, dir)["data"], data);
        assert_eq!(
            fs::read_to_string(path).unwrap(),
            format!("\u{feff}{bytes}")
        );
        assert_eq!(fs::read_dir(dir.join("textPresets")).unwrap().count(), 0);
    }

    #[test]
    fn malformed_external_entries_keep_the_last_good_copy() {
        let (mut db, root, mut data) = setup();
        let dir = root.path();
        save(&mut db, dir, data.clone(), true).unwrap();
        let original = snapshot(&mut db, dir);
        let path = dir
            .join("worldBooks")
            .join(original["files"]["worldBooks"]["../id"].as_str().unwrap());
        data["worldBooks"][0]["entries"] = json!([{"key": "错误类型", "content":"段落"}]);
        fs::write(path, data["worldBooks"][0].to_string()).unwrap();
        let next = snapshot(&mut db, dir);
        assert_eq!(next["data"], original["data"]);
        assert_eq!(next["issues"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn external_conflict_prevents_overwrite_and_other_partial_writes() {
        let (mut db, root, mut data) = setup();
        let dir = root.path();
        save(&mut db, dir, data.clone(), true).unwrap();
        let original = snapshot(&mut db, dir);
        let path = dir.join("textPresets").join(
            original["files"]["textPresets"]["builtin:我的预设"]
                .as_str()
                .unwrap(),
        );
        fs::write(&path, "{").unwrap();
        data["worldBooks"][0]["name"] = json!("不应提前写入");
        data["textPresets"] = json!([]);
        assert!(save(&mut db, dir, data, false).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "{");
        let next = snapshot(&mut db, dir);
        assert_eq!(next["data"], original["data"]);
        assert_eq!(next["issues"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn links_and_invalid_entries_do_not_commit_migration() {
        let (mut db, root, mut data) = setup();
        let dir = root.path();
        let target = dir.join("target");
        fs::write(&target, "outside").unwrap();
        let folder = directory(dir, "worldBooks").unwrap();
        let path = folder.join(filename("../CON:书", "../id"));
        fs::hard_link(&target, &path).unwrap();
        assert!(save(&mut db, dir, data.clone(), true).is_err());
        assert_eq!(fs::read_to_string(target).unwrap(), "outside");
        fs::remove_file(path).unwrap();
        data["textPresets"][0]["entries"] = json!("bad");
        assert!(save(&mut db, dir, data, true).is_err());
        assert!(!ready(&db).unwrap());
        assert!(items(&db, "worldBooks").unwrap().is_empty());
    }
}
