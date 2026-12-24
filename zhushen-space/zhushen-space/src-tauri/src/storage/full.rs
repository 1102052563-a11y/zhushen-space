//! 本机完整快照。清单由当前 Windows 用户保护，ZIP 里的普通资源并不保密。
//! 恢复时校验并生成新目录，最后仅原子替换 active-profile，保留之前的整个目录。
use super::{decode, images, library, protection, Database, Result, APPLICATION_ID, VERSION};
use crate::backup::{directory, linked, regular_file, show_directory};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tempfile::NamedTempFile;
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

const POINTER: &str = "active-profile";
const DB: &str = "game.sqlite3";
const MANIFEST: &str = "manifest.dpapi";
const MAX_MANIFEST: u64 = 32 << 20;

#[derive(Serialize, Deserialize)]
struct Entry {
    name: String,
    size: u64,
    hash: String,
}
#[derive(Serialize, Deserialize)]
struct Manifest {
    format: u32,
    files: Vec<Entry>,
}

pub(super) fn check_dir(path: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_dir() || linked(&meta) {
        return Err("数据目录不能使用链接或联接点".into());
    }
    Ok(())
}

pub(super) fn active_root(base: &Path) -> Result<PathBuf> {
    let marker = base.join(POINTER);
    match fs::symlink_metadata(&marker) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(base.to_owned()),
        result => result?,
    };
    let mut name = String::new();
    regular_file(&marker)?.take(128).read_to_string(&mut name)?;
    if !name.strip_prefix("restore-").is_some_and(|s| {
        (6..=32).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric())
    }) {
        return Err("本机恢复目录标记损坏，已暂停启动".into());
    }
    let root = base.join(name);
    check_dir(&root)?;
    regular_file(&root.join(DB))?;
    Ok(root)
}

pub(super) fn show(db: &Database) -> Result<String> {
    let root = db.path.parent().ok_or("资源路径无效")?;
    check_dir(root)?;
    show_directory(root)?;
    Ok("null".into())
}

fn timestamp(name: &str) -> Option<u64> {
    let n = name.strip_prefix("lunhui-full-")?.strip_suffix(".zip")?;
    (n.len() == 13 && n.bytes().all(|c| c.is_ascii_digit()))
        .then(|| n.parse().ok())
        .flatten()
}

fn description(name: &str, size: u64, ms: u64) -> Value {
    json!({"name":name,"size":size,"createdAt":ms})
}

pub(super) fn list(db: &Database) -> Result<String> {
    let mut items = Vec::new();
    for entry in fs::read_dir(directory(&db.base)?)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let Some(ms) = timestamp(&name) else { continue };
        if let Ok(file) = regular_file(&entry.path()) {
            items.push(description(&name, file.metadata()?.len(), ms));
        }
    }
    items.sort_unstable_by_key(|v| std::cmp::Reverse(v["createdAt"].as_u64()));
    Ok(serde_json::to_string(&items)?)
}

fn safe_name(name: &str) -> bool {
    let hex = |s: &str, n| {
        s.len() == n
            && s.bytes()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    };
    match name.split('/').collect::<Vec<_>>().as_slice() {
        [DB] => true,
        ["images", file] => file.strip_suffix(".img").is_some_and(|s| hex(s, 64)),
        ["library", kind, file] if library::KINDS.contains(kind) => file
            .strip_prefix("item-")
            .and_then(|s| s.strip_suffix(".json"))
            .and_then(|s| s.rsplit_once('-'))
            .is_some_and(|(title, id)| {
                title.chars().count() <= 32
                    && title.chars().all(|c| c.is_alphanumeric() || c == '-')
                    && hex(id, 20)
            }),
        _ => false,
    }
}

fn entries(root: &Path, folder: &str, names: &mut Vec<String>) -> Result<()> {
    let mut path = root.to_owned();
    for part in folder.split('/') {
        path.push(part);
        match fs::symlink_metadata(&path) {
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
            _ => check_dir(&path)?,
        }
    }
    for item in fs::read_dir(path)? {
        let Ok(file) = item?.file_name().into_string() else {
            continue;
        };
        let name = format!("{folder}/{file}");
        if safe_name(&name) {
            names.push(name);
        }
    }
    Ok(())
}

// 固定内存复制，即使压缩包包含很大的数据库也不需要整包读进内存。
fn transfer(reader: impl Read, mut writer: impl Write, size: u64) -> Result<String> {
    let mut input = reader.take(size.checked_add(1).ok_or("文件过大")?);
    let mut digest = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    let mut count = 0;
    loop {
        let n = input.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        count += n as u64;
        if count > size {
            return Err("备份文件大小已变化".into());
        }
        digest.update(&buffer[..n]);
        writer.write_all(&buffer[..n])?;
    }
    if count != size {
        return Err("备份文件不完整".into());
    }
    Ok(digest
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

// 只清理备份副本或已经校验的恢复暂存库，正在使用的正文断点保留在原库。
fn strip_copy(path: &Path) -> Result<()> {
    let copy = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )?;
    copy.execute_batch(
        "PRAGMA trusted_schema=OFF; PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON;",
    )?;
    super::retire_old_checkpoints(&copy, false)?;
    copy.execute_batch(
        "DROP TABLE IF EXISTS narrative_checkpoint;
         DELETE FROM messages WHERE json_type(body,'$.narrativeDraft')='text'
            AND json_extract(body,'$.narrativeDraft')<>''
            AND json_extract(body,'$.role')='assistant';",
    )?;
    Ok(())
}

pub(super) fn create(db: &Database) -> Result<String> {
    let root = db.path.parent().ok_or("资源路径无效")?;
    check_dir(root)?;
    let dir = directory(&db.base)?;
    let ms: u64 = SystemTime::now()
        .duration_since(UNIX_EPOCH)?
        .as_millis()
        .try_into()?;
    let name = format!("lunhui-full-{ms}.zip");
    let snapshot = tempfile::tempdir_in(root)?;
    let sql = snapshot.path().join(DB);
    db.conn
        .execute("VACUUM INTO ?1", [sql.to_str().ok_or("无法解析备份路径")?])?;
    validate(snapshot.path(), root)?;
    strip_copy(&sql)?;

    let mut names = vec![DB.to_string()];
    entries(root, "images", &mut names)?;
    for kind in library::KINDS {
        entries(root, &format!("library/{kind}"), &mut names)?;
    }
    let mut tmp = NamedTempFile::new_in(&dir)?;
    let mut zip = ZipWriter::new(tmp.as_file_mut());
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let mut files = Vec::with_capacity(names.len());
    for item in names {
        let path = if item == DB {
            sql.clone()
        } else {
            root.join(&item)
        };
        let input = regular_file(&path)?;
        let size = input.metadata()?.len();
        zip.start_file(&item, options.large_file(size >= u32::MAX as u64))?;
        let hash = transfer(input, &mut zip, size)?;
        if item.starts_with("images/") && item != format!("images/{hash}.img") {
            return Err(format!("图片校验失败，{item}").into());
        }
        files.push(Entry {
            name: item,
            size,
            hash,
        });
    }
    let data = protection::protect(&serde_json::to_vec(&Manifest { format: 1, files })?)?;
    if data.len() as u64 > MAX_MANIFEST {
        return Err("备份文件清单过大".into());
    }
    zip.start_file(MANIFEST, options)?;
    zip.write_all(&data)?;
    zip.finish()?.sync_all()?;
    let size = tmp.as_file().metadata()?.len();
    tmp.persist_noclobber(dir.join(&name))?;
    Ok(description(&name, size, ms).to_string())
}

fn validate(folder: &Path, resources: &Path) -> Result<()> {
    let db = Connection::open_with_flags(
        folder.join(DB),
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
    let version: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
    let app: i64 = db.pragma_query_value(None, "application_id", |r| r.get(0))?;
    if version != VERSION || app != APPLICATION_ID {
        return Err("完整备份版本与当前客户端不兼容".into());
    }
    let check: String = db.pragma_query_value(None, "quick_check", |r| r.get(0))?;
    let migrated: bool = db.query_row(
        "SELECT count(*)=3 FROM migrations WHERE id IN (1,40,41)",
        [],
        |r| r.get(0),
    )?;
    if check != "ok" || !migrated {
        return Err("备份数据库不完整".into());
    }
    for table in [
        "game_state",
        "slots",
        "messages",
        "archive",
        "image_refs",
        "library_items",
    ] {
        let col = if table == "game_state" {
            "value"
        } else {
            "body"
        };
        let mut stmt = db.prepare(&format!("SELECT {col} FROM {table}"))?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let text = row.get_ref(0)?.as_str()?;
            match table {
                "game_state" => {
                    protection::open(text)?;
                }
                "image_refs" => images::unpack(resources, &mut Value::String(text.into()))?,
                "library_items" => {
                    serde_json::from_str::<Value>(text)?;
                }
                _ => {
                    decode(resources, text, table == "slots", None)?;
                }
            }
        }
    }
    Ok(())
}

fn extract(file: File, root: &Path) -> Result<()> {
    let mut zip = ZipArchive::new(file)?;
    let manifest: Manifest = {
        let entry = zip.by_name(MANIFEST)?;
        if entry.size() > MAX_MANIFEST || entry.compression() != CompressionMethod::Stored {
            return Err("备份清单格式无效".into());
        }
        let mut bytes = Vec::new();
        entry.take(MAX_MANIFEST + 1).read_to_end(&mut bytes)?;
        let plain = protection::unprotect(&bytes)
            .map_err(|_| "无法验证备份清单，请使用创建备份的本机 Windows 账户")?;
        serde_json::from_slice(&plain)?
    };
    if manifest.format != 1 || zip.len() != manifest.files.len() + 1 {
        return Err("备份清单版本或数量不符".into());
    }
    let mut seen = HashSet::new();
    for item in &manifest.files {
        if !safe_name(&item.name) || !seen.insert(item.name.as_str()) {
            return Err("备份包含不允许的路径或重复文件".into());
        }
        let entry = zip.by_name(&item.name)?;
        if entry.compression() != CompressionMethod::Stored
            || entry.size() != item.size
            || !entry.is_file()
        {
            return Err("备份文件格式或大小不符".into());
        }
        let path = root.join(&item.name);
        let parent = path.parent().ok_or("缺少文件目录")?;
        fs::create_dir_all(parent)?;
        check_dir(parent)?;
        let mut out = File::create_new(&path)?;
        if transfer(entry, &mut out, item.size)? != item.hash {
            return Err(format!("备份文件校验失败，{}", item.name).into());
        }
        out.sync_all()?;
    }
    if !seen.contains(DB) {
        return Err("备份缺少数据库".into());
    }
    validate(root, root)
}

pub(super) fn restore(db: &mut Database, name: &str) -> Result<String> {
    timestamp(name).ok_or("完整备份文件名无效")?;
    let file = regular_file(&directory(&db.base)?.join(name))?;
    let staging = tempfile::Builder::new()
        .prefix("restore-")
        .rand_bytes(12)
        .tempdir_in(&db.base)?;
    extract(file, staging.path())?;
    strip_copy(&staging.path().join(DB))?;
    let mut pointer = NamedTempFile::new_in(&db.base)?;
    let profile = staging
        .path()
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("恢复目录名称无效")?;
    pointer.write_all(profile.as_bytes())?;
    pointer.as_file().sync_all()?;
    // 先保留已验证的目录，避免异常中断导致指针指向已经清理的临时目录。
    let _profile = staging.keep();
    pointer.persist(db.base.join(POINTER))?;
    db.retired = true;
    Ok("null".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_managed_relative_files_are_accepted() {
        assert!(safe_name(
            "library/textPresets/item-测试-1234567890abcdef1234.json"
        ));
        assert!(safe_name("game.sqlite3"));
        for name in [
            "../game.sqlite3",
            "C:/game.sqlite3",
            "images/../game.sqlite3",
            "images/foo.img",
            "library/worldBooks/item-..\\bad-1234567890abcdef1234.json",
            "library/worldBooks/.env",
            "game.sqlite3:secret",
            "backups/other.zip",
        ] {
            assert!(!safe_name(name));
        }
    }
}
