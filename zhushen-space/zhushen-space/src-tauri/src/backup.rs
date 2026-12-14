//! Desktop saves live outside the WebView profile. No command accepts a directory.
use serde::{de::IgnoredAny, Deserialize};
use std::{
    collections::HashMap,
    fs::{self, File, Metadata, OpenOptions},
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
};
use tauri::{ipc, Manager, WebviewWindow};

const MAX_BYTES: u64 = 256 * 1024 * 1024;
const AUTO: &str = "主神空间-自动备份.json";

fn valid_name(name: &str) -> bool {
    if name == AUTO {
        return true;
    }
    let Some(stamp) = name
        .strip_prefix("主神空间-存档-")
        .and_then(|s| s.strip_suffix(".json"))
    else {
        return false;
    };
    // YYYY-MM-DD-hh-mm-ss, matching backupCurrentToFolder.
    stamp.len() == 19
        && stamp.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 | 10 | 13 | 16 => b == b'-',
            _ => b.is_ascii_digit(),
        })
}

pub(crate) fn linked(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    meta.file_type().is_symlink()
}

pub(crate) fn directory(base: &Path) -> Result<PathBuf, String> {
    let dir = base.join("backups");
    // Validate the application directory before creating anything below it.
    for path in [base, &dir] {
        fs::create_dir_all(path).map_err(|e| format!("无法创建备份目录，{e}"))?;
        let meta = fs::symlink_metadata(path).map_err(|e| format!("无法检查备份目录，{e}"))?;
        if !meta.is_dir() || linked(&meta) {
            return Err("备份目录必须是普通文件夹，不能使用链接或联接点".into());
        }
    }
    Ok(dir)
}

fn local_directory(window: &WebviewWindow) -> Result<PathBuf, String> {
    crate::ensure_local(window)?;
    let mut base = window
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?;
    if tauri::is_dev() {
        base.push("dev");
    }
    directory(&base)
}

pub(crate) fn single_link(file: &File) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
        };
        // SAFETY: File owns this live handle and the API fills the output structure.
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        let ok = unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) };
        ok != 0 && info.nNumberOfLinks == 1
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        file.metadata().is_ok_and(|m| m.nlink() == 1)
    }
}

pub(crate) fn regular_file(path: &Path) -> Result<File, String> {
    let meta = fs::symlink_metadata(path).map_err(|e| format!("无法检查备份文件，{e}"))?;
    if !meta.is_file() || linked(&meta) {
        return Err("仅支持普通备份文件".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options
        .open(path)
        .map_err(|e| format!("无法打开备份，{e}"))?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || linked(&meta) || !single_link(&file) {
        return Err("不能使用链接文件".into());
    }
    Ok(file)
}

fn names(dir: &Path) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| format!("无法列出备份，{e}"))? {
        let entry = entry.map_err(|e| e.to_string())?;
        if let Ok(name) = entry.file_name().into_string() {
            if valid_name(&name) && regular_file(&entry.path()).is_ok() {
                out.push(name);
            }
        }
    }
    out.sort_unstable_by(|a, b| b.cmp(a));
    Ok(out)
}

// Check the envelope before replacing the last good automatic backup. Skip
// message contents and embedded images instead of materialising a second copy.
#[derive(Deserialize)]
struct Save {
    data: SaveData,
}

#[derive(Deserialize)]
struct SaveData {
    stores: HashMap<String, IgnoredAny>,
    #[serde(rename = "messages")]
    _messages: Vec<IgnoredAny>,
}

fn validate(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() as u64 > MAX_BYTES {
        return Err("单个备份上限为 256 MiB，请先清理图片或选择不含图的存档".into());
    }
    let text = std::str::from_utf8(bytes).map_err(|_| "备份编码无效")?;
    let save: Save = serde_json::from_str(text).map_err(|_| "备份损坏或存档格式不正确")?;
    if save.data.stores.is_empty() {
        return Err("没有可备份的进度".into());
    }
    Ok(())
}

fn write(dir: &Path, name: &str, bytes: &[u8]) -> Result<(), String> {
    if !valid_name(name) {
        return Err("备份文件名无效".into());
    }
    validate(bytes)?;
    let path = dir.join(name);
    let mut tmp =
        tempfile::NamedTempFile::new_in(dir).map_err(|e| format!("无法创建备份临时文件，{e}"))?;
    tmp.write_all(bytes)
        .and_then(|_| tmp.as_file().sync_all())
        .map_err(|e| format!("写入备份失败，请检查磁盘空间和权限，{e}"))?;
    if name == AUTO {
        match fs::symlink_metadata(&path) {
            Ok(_) => {
                regular_file(&path)?;
            }
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(format!("无法检查已有备份，{e}")),
        }
        tmp.persist(&path)
            .map_err(|e| format!("替换自动备份失败，{e}"))?;
    } else {
        tmp.persist_noclobber(&path)
            .map_err(|e| match e.error.kind() {
                ErrorKind::AlreadyExists => "同一秒内已有备份，请稍后重试".to_string(),
                _ => format!("保存备份失败，{e}"),
            })?;
    }
    Ok(())
}

fn read(dir: &Path, name: &str) -> Result<Vec<u8>, String> {
    if !valid_name(name) {
        return Err("备份文件名无效".into());
    }
    let file = regular_file(&dir.join(name))?;
    if file.metadata().map_err(|e| e.to_string())?.len() > MAX_BYTES {
        return Err("单个备份上限为 256 MiB".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("读取备份失败，{e}"))?;
    validate(&bytes)?;
    Ok(bytes)
}

#[tauri::command(async)]
pub fn backup_directory(window: WebviewWindow) -> Result<String, String> {
    Ok(local_directory(&window)?.display().to_string())
}

#[tauri::command(async)]
pub fn open_backup_directory(window: WebviewWindow) -> Result<(), String> {
    let dir = local_directory(&window)?;
    show_directory(&dir)
}

pub(crate) fn show_directory(dir: &Path) -> Result<(), String> {
    #[cfg(windows)]
    let opener =
        PathBuf::from(std::env::var_os("SystemRoot").ok_or("找不到系统目录")?).join("explorer.exe");
    #[cfg(target_os = "macos")]
    let opener = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let opener = "xdg-open";
    std::process::Command::new(opener)
        .arg(dir)
        .spawn()
        .map_err(|e| format!("无法打开备份目录，{e}"))?;
    Ok(())
}

#[tauri::command(async)]
pub fn list_backups(window: WebviewWindow) -> Result<Vec<String>, String> {
    names(&local_directory(&window)?)
}

#[tauri::command(async)]
pub fn write_backup(window: WebviewWindow, request: ipc::Request<'_>) -> Result<(), String> {
    let dir = local_directory(&window)?;
    let encoded = request
        .headers()
        .get("x-save-name")
        .and_then(|header| header.to_str().ok())
        .ok_or("缺少备份文件名")?;
    let name = percent_encoding::percent_decode_str(encoded)
        .decode_utf8()
        .map_err(|_| "备份文件名编码无效")?;
    let ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("需要二进制备份内容".into());
    };
    write(&dir, &name, bytes)
}

#[tauri::command(async)]
pub fn read_backup(window: WebviewWindow, name: String) -> Result<ipc::Response, String> {
    read(&local_directory(&window)?, &name).map(ipc::Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;
    const MANUAL: &str = "主神空间-存档-2026-06-24-12-30-00.json";
    const SAVE: &[u8] = br#"{"data":{"stores":{"drpg-game":"{}"},"messages":[]}}"#;
    const NEXT: &[u8] = br#"{"data":{"stores":{"drpg-game":"{}"},"messages":[{"turn":2}]}}"#;

    #[test]
    fn manual_is_unique_and_auto_is_replaceable() {
        let root = tempfile::tempdir().unwrap();
        let dir = directory(root.path()).unwrap();
        write(&dir, MANUAL, SAVE).unwrap();
        assert!(write(&dir, MANUAL, NEXT).is_err());
        assert_eq!(read(&dir, MANUAL).unwrap(), SAVE);
        write(&dir, AUTO, SAVE).unwrap();
        write(&dir, AUTO, NEXT).unwrap();
        for bad in [
            b"{}".as_slice(),
            br#"{"data":{"stores":{},"messages":[]}}"#,
            br#"{"data":{"stores":{"drpg-game":"{}"},"messages":{}}}"#,
            b"{",
        ] {
            assert!(write(&dir, AUTO, bad).is_err());
        }
        assert_eq!(read(&dir, AUTO).unwrap(), NEXT);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        assert_eq!(names(&dir).unwrap(), [AUTO, MANUAL]);
    }

    #[test]
    fn reject_paths_links_and_unrelated_files() {
        let root = tempfile::tempdir().unwrap();
        let dir = directory(root.path()).unwrap();
        for invalid in [
            "../主神空间-自动备份.json",
            r"..\主神空间-自动备份.json",
            "主神空间-存档-../../something.json",
            "settings.json",
            "主神空间-自动备份.json:stream",
        ] {
            assert!(write(&dir, invalid, SAVE).is_err());
            assert!(read(&dir, invalid).is_err());
        }
        let external = root.path().join("user.json");
        fs::write(&external, SAVE).unwrap();
        fs::hard_link(&external, dir.join(AUTO)).unwrap();
        fs::write(dir.join("other.json"), SAVE).unwrap();
        fs::create_dir(dir.join(MANUAL)).unwrap();
        assert!(names(&dir).unwrap().is_empty());
        assert!(read(&dir, AUTO).is_err());
        assert!(write(&dir, AUTO, NEXT).is_err());
        assert_eq!(fs::read(external).unwrap(), SAVE);
    }
}
