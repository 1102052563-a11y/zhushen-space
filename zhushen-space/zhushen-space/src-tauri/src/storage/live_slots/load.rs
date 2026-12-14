//! 普通档、分支和滚动快照先读取待合并的游戏状态，再在写事务中还原其余各表。
//! 令牌同时绑定对话版本、目标槽和将成为回退点的上一份滚动快照。
use super::{
    end_object, images, insert_slot, restore_messages, verify, with_slot, write_states, Changes,
    Record, Result, Snapshot, UNDO,
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, value::RawValue, Value};
use sha2::{Digest, Sha256};
use std::path::Path;

struct Source<'a> {
    slot: Record<'a>,
    embedded: Option<Snapshot<'a>>,
    previous: Option<Record<'a>>,
}

impl Source<'_> {
    fn token(&self, db: &Connection) -> Result<String> {
        let mut hash = Sha256::new();
        // 即使完整列表没有前端分页版本，合并状态期间的对话写入也不能被旧请求覆盖。
        let version = super::history::version(db)?;
        hash.update((version.len() as u64).to_be_bytes());
        hash.update(version.as_bytes());
        for record in std::iter::once(&self.slot).chain(self.previous.as_ref()) {
            for text in [record.body, record.meta] {
                hash.update((text.len() as u64).to_be_bytes());
                hash.update(text.as_bytes());
            }
        }
        Ok(crate::updates::hex(&hash.finalize()))
    }

    fn restore_undo(&self, db: &Connection) -> Result<()> {
        let mut out = br#"{"data":"#.to_vec();
        let meta = if let Some(undo) = &self.embedded {
            // 手动存档带的回退点只取状态与消息，沿用主槽的预览。
            #[derive(Serialize)]
            struct UndoData<'a> {
                stores: &'a str,
                messages: &'a RawValue,
            }
            undo.open_stores()?;
            serde_json::to_writer(
                &mut out,
                &UndoData {
                    stores: &undo.stores,
                    messages: undo.chat()?.ok_or("回退点没有对话")?,
                },
            )?;
            self.slot.meta
        } else if let Some(prev) = &self.previous {
            // 和网页端一样保留上一份滚动快照的全部字段，包括旧版可能附带的图片。
            if prev.data.chat()?.is_none() {
                return clear_undo(db);
            }
            prev.data.open_stores()?;
            #[derive(Deserialize)]
            struct Body<'a> {
                #[serde(borrow)]
                data: &'a RawValue,
            }
            let body: Body<'_> = serde_json::from_str(prev.body)?;
            out.extend_from_slice(body.data.get().as_bytes());
            prev.meta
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
        // 两个 SELECT 共用外层游标的读快照。固定前缀和时间戳可直接使用主键范围。
        if embedded.is_none() && id.starts_with("autosnap_") {
            let previous: Option<String> = db.query_row(
                "SELECT id FROM slots WHERE id >= 'autosnap_' AND id < ?1 ORDER BY id DESC LIMIT 1",
                [id],
                |r| r.get(0),
            ).optional()?;
            if let Some(previous_id) = previous {
                return with_slot(db, &previous_id, |previous| {
                    read(Source {
                        slot,
                        embedded,
                        previous: Some(previous),
                    })
                })?
                .ok_or_else(|| "滚动快照已变化，请重试".into());
            }
        }
        read(Source {
            slot,
            embedded,
            previous: None,
        })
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
