//! 图片按原始字节寻址。逻辑键只存在 SQLite，任何输入都不能指定本地文件路径。
mod story;
use super::{Database, Result};
use base64::{
    engine::general_purpose::{STANDARD, STANDARD_NO_PAD, URL_SAFE, URL_SAFE_NO_PAD},
    Engine,
};
use percent_encoding::{percent_decode_str, percent_encode, AsciiSet, NON_ALPHANUMERIC};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, Metadata, OpenOptions},
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
};
pub(super) use story::{reject_embedded, StoryImages, Writer};

const MARKER: &str = "\u{1e}lunhui-images-v1:";
const MAX_IMAGE: u64 = 256 * 1024 * 1024;
const MIGRATION: i64 = 40;
// 与网页 encodeURIComponent 生成的 SVG data URL 保持逐字节一致。
const COMPONENT: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'!')
    .remove(b'~')
    .remove(b'*')
    .remove(b'\'')
    .remove(b'(')
    .remove(b')');

fn linked(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        // 同时排除 Windows 目录联接点。
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if meta.is_file() && meta.nlink() != 1 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}

fn directory(root: &Path, create: bool) -> Result<PathBuf> {
    let check = |path: &Path| -> Result<()> {
        let meta = fs::symlink_metadata(path)?;
        if linked(&meta) || !meta.is_dir() {
            return Err("图片目录无效，不能使用链接".into());
        }
        Ok(())
    };
    check(root)?;
    let dir = root.join("images");
    if create {
        match fs::create_dir(&dir) {
            Ok(()) => {}
            Err(err) if err.kind() == ErrorKind::AlreadyExists => {}
            Err(err) => return Err(err.into()),
        }
    }
    check(&dir)?;
    Ok(dir)
}

fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn read_image(root: &Path, hash: &str) -> Result<Vec<u8>> {
    read_image_bounded(root, hash, MAX_IMAGE)?.ok_or_else(|| "图片超过大小限制".into())
}

// None 表示本批余量不足。先查文件大小，再限制实际读取量，防止文件在检查后变大。
fn read_image_bounded(root: &Path, hash: &str, budget: u64) -> Result<Option<Vec<u8>>> {
    if hash.len() != 64
        || !hash
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err("图片引用无效".into());
    }
    let path = directory(root, false)
        .map_err(|err| format!("无法读取图片目录：{err}"))?
        .join(format!("{hash}.img"));
    let meta =
        fs::symlink_metadata(&path).map_err(|_| format!("图片文件缺失或不可读：{hash}.img"))?;
    if !meta.is_file() || linked(&meta) || meta.len() > MAX_IMAGE {
        return Err(format!("图片文件不是普通文件或超出大小限制：{hash}.img").into());
    }
    if meta.len() > budget {
        return Ok(None);
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options.open(path)?;
    if linked(&file.metadata()?) {
        return Err("图片文件不能是链接".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
        };
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: 句柄来自当前仍打开的文件，输出缓冲区由本函数分配。
        let ok = unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) };
        if ok == 0 || info.nNumberOfLinks != 1 {
            return Err("图片文件不能是硬链接".into());
        }
    }
    let mut bytes = Vec::new();
    file.take(budget.min(MAX_IMAGE) + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > budget && budget < MAX_IMAGE {
        return Ok(None);
    }
    if bytes.len() as u64 > MAX_IMAGE || digest(&bytes) != hash {
        return Err(format!("图片文件损坏：{hash}.img").into());
    }
    Ok(Some(bytes))
}

fn save_image(root: &Path, bytes: &[u8]) -> Result<String> {
    if bytes.len() as u64 > MAX_IMAGE {
        return Err("单张图片超过 256 MiB".into());
    }
    let hash = digest(bytes);
    let dir = directory(root, true)?;
    let path = dir.join(format!("{hash}.img"));
    match fs::symlink_metadata(&path) {
        Ok(_) => {
            read_image(root, &hash)?;
        }
        Err(e) if e.kind() == ErrorKind::NotFound => {
            // 数据先原子落盘再提交引用。失败最多留下未引用文件，不能覆盖其他存档的图片。
            let mut file = tempfile::NamedTempFile::new_in(&dir)?;
            file.write_all(bytes)?;
            file.as_file().sync_all()?;
            if let Err(err) = file.persist_noclobber(path) {
                if err.error.kind() != ErrorKind::AlreadyExists {
                    return Err(err.error.into());
                }
                read_image(root, &hash)?;
            }
            #[cfg(unix)]
            std::fs::File::open(&dir)?.sync_all()?;
        }
        Err(e) => return Err(e.into()),
    }
    Ok(hash)
}

// 保留 URL 头、JSON 空白、图片之外的字串和编码风格。商店图集本身是 JSON 字符串。
#[derive(Serialize, Deserialize)]
enum Part {
    Text(String),
    Binary {
        media: String,
        hash: String,
        url_safe: bool,
        padded: bool,
    },
    Raw {
        media: String,
        hash: String,
        escaped: bool,
    },
}

fn codec(url_safe: bool, padded: bool) -> &'static base64::engine::general_purpose::GeneralPurpose {
    match (url_safe, padded) {
        (true, true) => &URL_SAFE,
        (true, false) => &URL_SAFE_NO_PAD,
        (false, true) => &STANDARD,
        (false, false) => &STANDARD_NO_PAD,
    }
}

fn pack_text(root: &Path, text: &mut String) -> Result<()> {
    let mut parts = Vec::new();
    let mut cursor = 0;
    for (start, _) in text.match_indices("data:image/") {
        if start < cursor {
            continue;
        }
        let tail = &text[start..];
        let Some(sep) = tail.bytes().take(1024).position(|b| b == b',') else {
            continue;
        };
        let (header, body) = (&tail[..sep], &tail[sep + 1..]);
        if header.contains(['"', '\n', '\r', '<', '>']) {
            continue;
        }
        let pos = start + header.len() + 1;
        if header.to_ascii_lowercase().ends_with(";base64") {
            let length = body
                .bytes()
                .take_while(|c| {
                    c.is_ascii_alphanumeric() || matches!(c, b'+' | b'/' | b'=' | b'_' | b'-')
                })
                .count();
            if length == 0 {
                continue;
            }
            let encoded = &body[..length];
            let url_safe = encoded.contains(['-', '_']);
            let padded = encoded.ends_with('=');
            let Ok(bytes) = codec(url_safe, padded).decode(encoded) else {
                continue;
            };
            if start > cursor {
                parts.push(Part::Text(text[cursor..start].into()));
            }
            parts.push(Part::Binary {
                media: header["data:image/".len()..].into(),
                hash: save_image(root, &bytes)?,
                url_safe,
                padded,
            });
            cursor = pos + length;
        } else if start == 0 && !body.is_empty() {
            let escaped = body.contains('%');
            let bytes: std::borrow::Cow<'_, [u8]> = percent_decode_str(body).into();
            // 非规范转义的原图仍原样保留，以免往返时改变 URL 文本。
            if escaped && percent_encode(&bytes, COMPONENT).to_string() != body {
                continue;
            }
            parts.push(Part::Raw {
                media: header["data:image/".len()..].into(),
                hash: save_image(root, &bytes)?,
                escaped,
            });
            cursor = text.len();
            break;
        }
    }
    // 任何外部伪造的引用均作为原文转义一次。读出时只展开一层，绝不再次解释原文。
    if parts.is_empty() && !text.starts_with(MARKER) {
        return Ok(());
    }
    if cursor < text.len() {
        parts.push(Part::Text(text[cursor..].into()));
    }
    *text = format!("{MARKER}{}", serde_json::to_string(&parts)?);
    Ok(())
}

fn unpack_text(root: &Path, text: &mut String) -> Result<()> {
    let Some(encoded) = text.strip_prefix(MARKER) else {
        return Ok(());
    };
    *text = restore_parts(root, encoded, usize::MAX)?.ok_or("图片超过大小限制")?;
    Ok(())
}

fn restore_parts(root: &Path, encoded: &str, budget: usize) -> Result<Option<String>> {
    let parts: Vec<Part> = serde_json::from_str(encoded).map_err(|_| "图片引用格式损坏")?;
    let mut restored = String::new();
    for part in parts {
        match part {
            Part::Text(value) => restored.push_str(&value),
            Part::Binary {
                media,
                hash,
                url_safe,
                padded,
            } => {
                restored.push_str(&format!("data:image/{media},"));
                let room = budget.saturating_sub(restored.len());
                let limit = (room / 4) * 3 + if padded { 0 } else { (room % 4) * 3 / 4 };
                let Some(bytes) = read_image_bounded(root, &hash, limit as u64)? else {
                    return Ok(None);
                };
                codec(url_safe, padded).encode_string(bytes, &mut restored);
            }
            Part::Raw {
                media,
                hash,
                escaped,
            } => {
                restored.push_str(&format!("data:image/{media},"));
                let room = budget.saturating_sub(restored.len());
                let Some(bytes) = read_image_bounded(root, &hash, room as u64)? else {
                    return Ok(None);
                };
                if escaped {
                    for part in percent_encode(&bytes, COMPONENT) {
                        if part.len() > budget.saturating_sub(restored.len()) {
                            return Ok(None);
                        }
                        restored.push_str(part);
                    }
                } else {
                    restored.push_str(std::str::from_utf8(&bytes)?);
                }
            }
        }
    }
    Ok(Some(restored))
}

fn walk(
    value: &mut Value,
    check_keys: bool,
    edit: &impl Fn(&mut String) -> Result<()>,
) -> Result<()> {
    match value {
        Value::String(s) => edit(s)?,
        Value::Array(items) => {
            for item in items {
                walk(item, check_keys, edit)?;
            }
        }
        Value::Object(obj) => {
            for (key, item) in obj {
                // 对象键名无法用图片标记替换。写入时拒绝临时地址，读取时保留旧格式。
                if check_keys {
                    story::validate_field(key, item)?;
                }
                walk(item, check_keys, edit)?;
            }
        }
        _ => {}
    }
    Ok(())
}

// JSON 会转义开头的控制字符。用其后的固定字串快速排除不含图片引用的记录。
pub(super) fn has_refs(body: &str) -> bool {
    body.contains(&MARKER[1..])
}

pub(super) fn pack(root: &Path, value: &mut Value) -> Result<()> {
    walk(value, false, &|s| pack_text(root, s))
}

pub(super) fn unpack(root: &Path, value: &mut Value) -> Result<()> {
    walk(value, false, &|s| unpack_text(root, s))
}

pub(super) fn schema(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS image_refs (
           key TEXT PRIMARY KEY NOT NULL, body TEXT NOT NULL, size INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS image_import (
           key TEXT PRIMARY KEY NOT NULL, body TEXT NOT NULL, size INTEGER NOT NULL
         );",
    )?;
    Ok(())
}

fn write(db: &Connection, writer: Writer, key: &str, body: String, staging: bool) -> Result<()> {
    if key.is_empty() {
        return Err("图片键不能为空".into());
    }
    reject_embedded(key)?;
    let (body, size) = writer.image_body(body)?;
    write_packed(db, key, &body, size, staging)
}

fn write_packed(db: &Connection, key: &str, body: &str, size: i64, staging: bool) -> Result<()> {
    let sql = if staging {
        "INSERT INTO image_import(key, body, size) VALUES(?1, ?2, ?3)"
    } else {
        "INSERT INTO image_refs(key, body, size) VALUES(?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET body=excluded.body, size=excluded.size"
    };
    db.prepare_cached(sql)?.execute(params![key, body, size])?;
    Ok(())
}

fn snapshot(key: &str) -> bool {
    key == "player"
        || ["npc:", "npcitem:", "item:", "map:", "outfit:", "train:"]
            .iter()
            .any(|prefix| key.starts_with(prefix))
}

// 由读档的外层事务保证与对话和游戏状态一起提交。
pub(super) fn restore(db: &Connection, writer: Writer, images: Value) -> Result<()> {
    restore_with(db, images, |key, body| write(db, writer, key, body, false))
}

// 存档内是磁盘引用，逐张验证文件、计算原始 URL 长度，直接复用引用。
// 同时只展开一张图片，不把所有立绘转成 base64 后再重新打包。
pub(super) fn restore_stored(db: &Connection, root: &Path, images: Value) -> Result<()> {
    restore_with(db, images, |key, body| {
        reject_embedded(key)?;
        let mut text = body.clone();
        unpack_text(root, &mut text)?;
        reject_embedded(&text)?;
        write_packed(db, key, &body, text.encode_utf16().count() as i64, false)
    })
}

fn restore_with(
    db: &Connection,
    images: Value,
    put: impl Fn(&str, String) -> Result<()>,
) -> Result<()> {
    if images.is_null() {
        return Ok(());
    }
    let Value::Object(images) = images else {
        return Err("存档图片格式无效".into());
    };
    let with_outfits = images.keys().any(|k| k.starts_with("outfit:"));
    let keys = db
        .prepare("SELECT key FROM image_refs")?
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for key in keys {
        if snapshot(&key) && (with_outfits || !key.starts_with("outfit:")) {
            db.prepare_cached("DELETE FROM image_refs WHERE key=?1")?
                .execute([key])?;
        }
    }
    for (key, value) in images {
        if !snapshot(&key) {
            continue;
        }
        let Value::String(body) = value else {
            return Err("存档图片内容无效".into());
        };
        put(&key, body)?;
    }
    Ok(())
}

#[derive(Deserialize)]
struct Edit {
    put: Vec<(String, String)>,
    remove: Vec<String>,
}

pub(super) fn request(db: &mut Database, action: &str, payload: Value) -> Result<String> {
    let root = db.path.parent().ok_or("数据库路径无效")?;
    let sql = &mut db.conn;
    let writer = db.story.writer(root);
    let ready: bool = sql.query_row(
        "SELECT EXISTS(SELECT 1 FROM migrations WHERE id=?1)",
        [MIGRATION],
        |r| r.get(0),
    )?;
    match action {
        "ready" => return Ok(ready.to_string()),
        // 逐项读取旧库，最后一次提交映射和完成标志。中断时下次启动从头导入。
        "begin" if !ready => {
            sql.execute("DELETE FROM image_import", [])?;
        }
        "stage" if !ready => {
            let (key, body): (String, String) = serde_json::from_value(payload)?;
            write(sql, writer, &key, body, true)?;
        }
        "finish" if !ready => {
            let tx = sql.transaction()?;
            let count: i64 = tx.query_row("SELECT count(*) FROM image_import", [], |r| r.get(0))?;
            if Some(count) != payload.as_i64() {
                return Err("旧图片数量不一致，迁移已停止".into());
            }
            tx.execute("INSERT OR IGNORE INTO image_refs(key,body,size) SELECT key,body,size FROM image_import", [])?;
            tx.execute("DELETE FROM image_import", [])?;
            tx.execute("INSERT INTO migrations(id) VALUES(?1)", [MIGRATION])?;
            tx.commit()?;
        }
        _ if !ready => return Err("图片库尚未迁移".into()),
        "get" => {
            let key = payload.as_str().ok_or("图片键无效")?;
            let mut body = sql
                .query_row("SELECT body FROM image_refs WHERE key=?1", [key], |r| {
                    r.get::<_, String>(0)
                })
                .optional()?;
            if let Some(text) = body.as_mut() {
                unpack_text(root, text)?;
            }
            return Ok(serde_json::to_string(&body)?);
        }
        "meta" => {
            let mut stmt = sql.prepare("SELECT key, size FROM image_refs ORDER BY key")?;
            let rows = stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            return Ok(serde_json::to_string(&rows)?);
        }
        "edit" => {
            let Edit { put, remove } = serde_json::from_value(payload)?;
            let tx = sql.transaction()?;
            for key in remove {
                tx.prepare_cached("DELETE FROM image_refs WHERE key=?1")?
                    .execute([key])?;
            }
            for (key, body) in put {
                write(&tx, writer, &key, body, false)?;
            }
            tx.commit()?;
        }
        // 文件还可能由历史存档或消息引用。只删除映射，不直接删底层文件。
        "clear" => {
            sql.execute("DELETE FROM image_refs", [])?;
        }
        _ => return Err("未知或已结束的图片操作".into()),
    }
    Ok("null".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    const DATA: &str = "data:image/png;base64,YWJj";

    #[test]
    fn deduplicates_binary_content_and_restores_exact_strings() -> Result<()> {
        let dir = tempdir()?;
        let before = json!({
            "data": {"images": {"player":DATA, "npc:C1":"data:image/jpeg;base64,YWJj"}},
            "messages":[{"images":[{"url":DATA}]}],
            "shop":format!("[  \"{DATA}\", \"https://example.invalid/image\"  ]"),
            "url":"https://example.invalid/a", "text": "原文🌌"
        });
        let mut value = before.clone();
        pack(dir.path(), &mut value)?;
        assert!(!value.to_string().contains("YWJj"));
        assert!(!value.to_string().contains("data:image/"));
        let folder = dir.path().join("images");
        assert_eq!(fs::read_dir(&folder)?.count(), 1);
        assert_eq!(
            fs::read(
                folder.join("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad.img")
            )?,
            b"abc"
        );
        unpack(dir.path(), &mut value)?;
        assert_eq!(before, value);
        Ok(())
    }

    #[test]
    fn svg_and_urlsafe_preserve_their_original_encoding() -> Result<()> {
        let dir = tempdir()?;
        let original = json!([
            "data:image/svg+xml,%3Csvg%2F%3E",
            "data:image/svg+xml,<svg/>",
            "data:image/png;base64,-_8"
        ]);
        let mut value = original.clone();
        pack(dir.path(), &mut value)?;
        assert_eq!(fs::read_dir(dir.path().join("images"))?.count(), 2);
        unpack(dir.path(), &mut value)?;
        assert_eq!(value, original);
        Ok(())
    }

    #[test]
    fn rejects_hard_linked_images() -> Result<()> {
        let dir = tempdir()?;
        let hash = save_image(dir.path(), b"abc")?;
        fs::hard_link(
            dir.path().join("images").join(format!("{hash}.img")),
            dir.path().join("alias"),
        )?;
        assert!(read_image(dir.path(), &hash).is_err());
        Ok(())
    }

    #[test]
    fn quoted_references_cannot_read_other_files() -> Result<()> {
        let dir = tempdir()?;
        let mut forged = json!(DATA);
        pack(dir.path(), &mut forged)?;
        let other = tempdir()?;
        let mut imported = forged.clone();
        pack(other.path(), &mut imported)?;
        unpack(other.path(), &mut imported)?;
        assert_eq!(imported, forged);
        assert!(read_image(dir.path(), "../game.sqlite3").is_err());
        assert!(read_image(dir.path(), &"F".repeat(64)).is_err());
        Ok(())
    }

    #[test]
    fn missing_and_corrupted_content_is_never_silently_replaced() -> Result<()> {
        let dir = tempdir()?;
        let mut value = json!(DATA);
        pack(dir.path(), &mut value)?;
        let path = dir
            .path()
            .join("images")
            .join(format!("{}.img", digest(b"abc")));
        fs::write(&path, b"changed")?;
        assert!(unpack(dir.path(), &mut value).is_err());
        assert!(pack(dir.path(), &mut json!(DATA)).is_err());
        assert_eq!(fs::read(&path)?, b"changed");
        fs::remove_file(&path)?;
        assert!(unpack(dir.path(), &mut value).is_err());
        Ok(())
    }

    #[test]
    fn partial_import_restarts_and_snapshot_restore_keeps_global_keys() -> Result<()> {
        let dir = tempdir()?;
        let mut db = Database::open(dir.path())?;
        request(&mut db, "begin", Value::Null)?;
        request(&mut db, "stage", json!(["old", DATA]))?;
        assert!(request(&mut db, "finish", json!(2)).is_err());
        assert_eq!(request(&mut db, "ready", Value::Null)?, "false");
        request(&mut db, "begin", Value::Null)?;
        for key in [
            "player",
            "outfit:C1:1",
            "shop-sign:s",
            "train:C1:1",
            "joy-girl:id",
        ] {
            request(&mut db, "stage", json!([key, DATA]))?;
        }
        request(&mut db, "finish", json!(5))?;
        assert!(request(&mut db, "begin", Value::Null).is_err());
        assert_eq!(request(&mut db, "get", json!("old"))?, "null");
        let root = db.path.parent().unwrap().to_path_buf();
        {
            let tx = db.conn.transaction()?;
            restore(
                &tx,
                db.story.writer(&root),
                json!({"npc:C1": "new", "shop-sign:s":"replace"}),
            )?;
            tx.commit()?;
        }
        for key in ["outfit:C1:1", "shop-sign:s", "joy-girl:id"] {
            assert_eq!(
                request(&mut db, "get", json!(key))?,
                json!(DATA).to_string()
            );
        }
        assert_eq!(request(&mut db, "get", json!("player"))?, "null");
        assert_eq!(request(&mut db, "get", json!("train:C1:1"))?, "null");
        assert_eq!(
            request(&mut db, "get", json!("npc:C1"))?,
            json!("new").to_string()
        );
        {
            let tx = db.conn.transaction()?;
            assert!(restore(&tx, db.story.writer(&root), json!({"outfit:C1:2":false})).is_err());
        }
        assert_eq!(
            request(&mut db, "get", json!("npc:C1"))?,
            json!("new").to_string()
        );
        Ok(())
    }
}
