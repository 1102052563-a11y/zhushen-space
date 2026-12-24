//! 普通档、分支和滚动快照先读取待合并的游戏状态，再在写事务中还原其余各表。
//! 令牌绑定对话版本和目标槽。只有该槽内嵌的发送前状态可以成为回退点。
use super::{
    end_object, images, insert_slot, restore_messages, verify, with_slot, write_states, Changes,
    Record, Result, Snapshot, UNDO,
};
use rusqlite::{Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, value::RawValue, Value};
use sha2::{Digest, Sha256};
use std::path::Path;

struct Source<'a> {
    slot: Record<'a>,
    embedded: Option<Snapshot<'a>>,
}

// 旧存档可能把其他分支的回退点再嵌入手动档。比对正文，忽略稍后补到楼层的配图等字段。
// 直接借用 JSON 切片，避免给长对话再分配两份正文。
#[derive(Deserialize)]
struct Anchor<'a> {
    id: i64,
    #[serde(borrow)]
    role: Option<&'a str>,
    #[serde(borrow)]
    content: Option<&'a RawValue>,
}

impl Anchor<'_> {
    fn same_floor(&self, other: &Anchor<'_>) -> bool {
        self.id == other.id
            && self.role == other.role
            && self.content.map(RawValue::get) == other.content.map(RawValue::get)
    }
}

fn matches_history(current: Option<&RawValue>, before: &RawValue) -> bool {
    let Some(current) = current else {
        return false;
    };
    let (Ok(rows), Ok(prefix)) = (
        serde_json::from_str::<Vec<Anchor<'_>>>(current.get()),
        serde_json::from_str::<Vec<Anchor<'_>>>(before.get()),
    ) else {
        return false;
    };
    !prefix.is_empty()
        && prefix.len() <= rows.len()
        && rows.iter().zip(&prefix).all(|(a, b)| a.same_floor(b))
        && rows[prefix.len()..]
            .iter()
            .filter(|row| row.role == Some("user"))
            .count()
            <= 1
}

// 旧版本可能已把跨回合或其他分支的快照放进 undo-point。按楼核对当前库，
// 不向前端传正文、不展开图片、不修改回退点，也不影响回退后重算的读取。
pub(in super::super) fn has_live_undo(db: &Connection, expected: Option<&str>) -> Result<bool> {
    if let Some(version) = expected {
        if super::history::version(db)? != version {
            return Ok(false);
        }
    }
    let valid = with_slot(db, UNDO, |slot| {
        let Some(before) = slot.data.chat()? else {
            return Ok(false);
        };
        let Ok(prefix) = serde_json::from_str::<Vec<Anchor<'_>>>(before.get()) else {
            return Ok(false);
        };
        let mut stmt = db.prepare("SELECT body FROM messages ORDER BY id")?;
        let mut rows = stmt.query([])?;
        let mut previous = prefix.iter();
        let mut user_seen = false;
        while let Some(row) = rows.next()? {
            let current: Anchor<'_> = serde_json::from_str(row.get_ref(0)?.as_str()?)?;
            if let Some(old) = previous.next() {
                if !current.same_floor(old) {
                    return Ok(false);
                }
            } else if current.role == Some("user") {
                if user_seen {
                    return Ok(false);
                }
                user_seen = true;
            }
        }
        Ok(user_seen)
    })?
    .unwrap_or(false);
    if let Some(version) = expected {
        return Ok(valid && super::history::version(db)? == version);
    }
    Ok(valid)
}

impl Source<'_> {
    fn token(&self, db: &Connection) -> Result<String> {
        let mut hash = Sha256::new();
        // 即使完整列表没有前端分页版本，合并状态期间的对话写入也不能被旧请求覆盖。
        let version = super::history::version(db)?;
        hash.update((version.len() as u64).to_be_bytes());
        hash.update(version.as_bytes());
        for text in [self.slot.body, self.slot.meta] {
            hash.update((text.len() as u64).to_be_bytes());
            hash.update(text.as_bytes());
        }
        Ok(crate::updates::hex(&hash.finalize()))
    }

    fn restore_undo(&self, db: &Connection) -> Result<()> {
        let mut out = br#"{"data":"#.to_vec();
        let meta = if let Some(undo) = &self.embedded {
            // 随档回退点只取状态与消息，沿用主槽的预览。
            #[derive(Serialize)]
            struct UndoData<'a> {
                stores: &'a str,
                messages: &'a RawValue,
            }
            undo.open_stores()?;
            let messages = undo.chat()?.ok_or("回退点没有对话")?;
            if !matches_history(self.slot.data.messages, messages) {
                return clear_undo(db);
            }
            serde_json::to_writer(
                &mut out,
                &UndoData {
                    stores: &undo.stores,
                    messages,
                },
            )?;
            self.slot.meta
        } else {
            return clear_undo(db);
        };

        let mut meta: Value = serde_json::from_str(meta)?;
        if !meta.is_object() || meta.get("data").is_some() {
            return Err("存档预览格式无效".into());
        }
        meta["id"] = json!(UNDO);
        meta["name"] = json!("↩ 回退点");
        end_object(&mut out, &meta)?;
        insert_slot(db, UNDO, &meta, std::str::from_utf8(&out)?, true)
    }
}

fn clear_undo(db: &Connection) -> Result<()> {
    db.execute("DELETE FROM slots WHERE id=?1", [UNDO])?;
    Ok(())
}

fn with_source<T>(
    db: &Connection,
    id: &str,
    read: impl FnOnce(Source<'_>) -> Result<T>,
) -> Result<Option<T>> {
    if id.is_empty() || id == UNDO {
        return Err("普通存档编号无效".into());
    }
    with_slot(db, id, |slot| {
        let mut embedded = None;
        if let Some(raw) = slot.data.undo {
            let undo: Snapshot<'_> = serde_json::from_str(raw.get())?;
            if undo.chat()?.is_some() {
                embedded = Some(undo);
            }
        }
        // 旧滚动快照没有可靠的父回合。时间相邻的快照可能来自其他分支。
        read(Source { slot, embedded })
    })
}

pub(in super::super) fn restore_head(db: &Connection, root: &Path, id: &str) -> Result<String> {
    let head = with_source(db, id, |source| {
        let mut stores = source.slot.data.open_stores()?;
        images::unpack(root, &mut stores)?;
        Ok(json!({"stores": stores, "token": source.token(db)?}))
    })?;
    Ok(serde_json::to_string(&head)?)
}

fn restore_archive(db: &Connection, root: &Path, raw: &RawValue) -> Result<()> {
    let records: Vec<&RawValue> = serde_json::from_str(raw.get())?;
    db.execute("DELETE FROM archive", [])?;
    // 顺序由归档数组决定，沿用原有恢复逻辑，忽略旧 seq。
    let mut put = db.prepare("INSERT INTO archive(body) VALUES(json_remove(?1,'$.seq'))")?;
    for record in records {
        let entry = record.get();
        if !entry.starts_with('{') {
            return Err("正文归档记录无效".into());
        }
        if images::has_refs(entry) {
            images::unpack(root, &mut serde_json::from_str(entry)?)?;
        }
        put.execute([entry])?;
    }
    Ok(())
}

pub(in super::super) fn restore_slot(
    db: &mut Connection,
    root: &Path,
    id: &str,
    changes: Changes,
    token: &str,
    expected: Option<&str>,
) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if let Some(version) = expected {
        verify(&tx, version)?;
    }
    with_source(&tx, id, |source| {
        if source.token(&tx)? != token {
            return Err("对话、存档或回退点已更新，请重试".into());
        }
        let data = &source.slot.data;
        write_states(&tx, changes)?;
        restore_messages(&tx, root, data.messages)?;
        if let Some(raw) = data.images {
            images::restore_stored(&tx, root, serde_json::from_str(raw.get())?)?;
        }
        if let Some(raw) = data.narrative_archive {
            restore_archive(&tx, root, raw)?;
        }
        source.restore_undo(&tx)
    })?
    .ok_or("存档已不存在")?;
    tx.commit()?;
    Ok(())
}
