//! 当前时间线已经在数据库里。就地存档只接收元数据和状态，回退只送出状态。
//! 保留 slots 原有 JSON 格式，正文与配图引用不再通过 WebView 往返。
mod load;
use super::{
    clear_messages, history, images, insert_slot, prepare_slot, protection, write_states, Changes,
    Result, UNDO,
};
pub(super) use load::{has_live_undo, restore_head, restore_slot};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, value::RawValue, Value};
use sha2::{Digest, Sha256};
use std::path::Path;

#[derive(Deserialize)]
struct Slot<'a> {
    id: String,
    #[serde(borrow)]
    data: Snapshot<'a>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot<'a> {
    stores: String,
    #[serde(borrow)]
    messages: Option<&'a RawValue>,
    #[serde(borrow)]
    images: Option<&'a RawValue>,
    #[serde(borrow)]
    narrative_archive: Option<&'a RawValue>,
    #[serde(borrow)]
    undo: Option<&'a RawValue>,
}

impl Snapshot<'_> {
    fn open_stores(&self) -> Result<Value> {
        let mut slot = json!({"data":{"stores":self.stores}});
        protection::open_slot(&mut slot)?;
        Ok(slot["data"]["stores"].take())
    }

    fn legacy(&self) -> bool {
        self.images.is_some() || self.narrative_archive.is_some()
    }

    fn chat(&self) -> Result<Option<&RawValue>> {
        let Some(raw) = self.messages else {
            return Ok(None);
        };
        // RawValue 已校验 JSON，只需区分非空数组、空数组和错误类型。
        let rest = raw.get().strip_prefix('[').ok_or("存档对话格式无效")?;
        Ok((!rest.trim_start().starts_with(']')).then_some(raw))
    }
}

struct Record<'a> {
    body: &'a str,
    meta: &'a str,
    data: Snapshot<'a>,
}

// 借用当前行的 JSON 切片。只解析 stores 和必要字段，不收集所有消息对象。
fn with_slot<T>(
    db: &Connection,
    id: &str,
    read: impl FnOnce(Record<'_>) -> Result<T>,
) -> Result<Option<T>> {
    let mut stmt = db.prepare("SELECT body,meta FROM slots WHERE id=?1")?;
    let mut rows = stmt.query([id])?;
    let Some(row) = rows.next()? else {
        return Ok(None);
    };
    let body = row.get_ref(0)?.as_str()?;
    let slot: Slot<'_> = serde_json::from_str(body)?;
    if slot.id != id {
        return Err("存档编号无效".into());
    }
    read(Record {
        body,
        meta: row.get_ref(1)?.as_str()?,
        data: slot.data,
    })
    .map(Some)
}

fn token(body: &str) -> String {
    crate::updates::hex(&Sha256::digest(body.as_bytes()))
}

pub(super) fn head(db: &Connection, root: &Path) -> Result<String> {
    let head = with_slot(db, UNDO, |record| {
        let undo = record.data;
        let mut stores = undo.open_stores()?;
        images::unpack(root, &mut stores)?;
        Ok(json!({
            "stores": stores, "hasChat": undo.chat()?.is_some(),
            "legacy": undo.legacy(), "token": token(record.body)
        }))
    })?;
    Ok(serde_json::to_string(&head)?)
}

#[derive(Deserialize)]
struct Message {
    id: i64,
    #[serde(default)]
    role: Option<String>,
    #[serde(default, rename = "narrativeDraft")]
    draft: Value,
}

impl Message {
    fn pending(&self) -> bool {
        self.role.as_deref() == Some("assistant")
            && match &self.draft {
                Value::Null => false,
                Value::Bool(v) => *v,
                Value::Number(v) => v.as_f64() != Some(0.0),
                Value::String(s) => !s.is_empty(),
                _ => true,
            }
    }
}

fn verify(db: &Connection, expected: &str) -> Result<()> {
    if expected != history::version(db)? {
        return Err("存档操作期间对话已更新，请刷新后重试".into());
    }
    Ok(())
}

// 正文逐行复制到最终的 JSON 缓冲区，外来的字段名和值全部交给 serde 转义。
fn end_object(out: &mut Vec<u8>, fields: &Value) -> Result<()> {
    for (key, value) in fields.as_object().ok_or("无效存档")? {
        out.push(b',');
        serde_json::to_writer(&mut *out, key)?;
        out.push(b':');
        serde_json::to_writer(&mut *out, value)?;
    }
    out.push(b'}');
    Ok(())
}

fn append_messages(db: &Connection, out: &mut Vec<u8>, meta: &mut Value) -> Result<()> {
    let mut stmt = db.prepare("SELECT id,body FROM messages ORDER BY id")?;
    let mut rows = stmt.query([])?;
    let mut users = 0usize;
    let mut tip = None;
    while let Some(row) = rows.next()? {
        let body = row.get_ref(1)?.as_str()?;
        let message: Message = serde_json::from_str(body)?;
        if message.id != row.get::<_, i64>(0)? {
            return Err("对话编号与正文不一致".into());
        }
        if message.pending() {
            continue;
        }
        if tip.is_some() {
            out.push(b',');
        }
        out.extend_from_slice(body.as_bytes());
        tip = Some(message.id);
        if message.role.as_deref() == Some("user") {
            users += 1;
        }
    }
    if let Some(id) = tip {
        meta["tipMsgId"] = json!(id);
    } else {
        meta.as_object_mut().ok_or("无效存档")?.remove("tipMsgId");
    }
    // 累计回合数可能跨世界，仅旧档没有累计数时才回退到本时间线的统计。
    if meta["preview"]["turn"] == 0 {
        meta["preview"]["turn"] = json!(users);
    }
    Ok(())
}

pub(super) fn save(
    db: &mut Connection,
    writer: images::Writer,
    mut slot: Value,
    expected: &str,
    embed_undo: bool,
) -> Result<String> {
    if !slot["data"]["messages"]
        .as_array()
        .is_some_and(Vec::is_empty)
        || slot["data"].get("undo").is_some()
        || (embed_undo && slot["id"] == UNDO)
    {
        return Err("就地存档不能附带对话或回退点".into());
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    verify(&tx, expected)?;
    let id = prepare_slot(writer, &mut slot)?;
    let mut data = slot
        .as_object_mut()
        .and_then(|m| m.remove("data"))
        .ok_or("无效存档")?;
    data.as_object_mut().ok_or("无效存档")?.remove("messages");
    let mut out = br#"{"data":{"messages":["#.to_vec();
    append_messages(&tx, &mut out, &mut slot)?;
    out.push(b']');
    if embed_undo {
        with_slot(&tx, UNDO, |record| {
            let undo = record.data;
            if let Some(messages) = undo.chat()? {
                // 损坏或属于其它用户的密文会让整个新存档无法打开，必须在覆盖前拦截。
                undo.open_stores()?;
                // 只嵌入本机已加密的状态和已打包的正文，避免递归嵌套旧快照。
                out.extend_from_slice(br#","undo":{"stores":"#);
                serde_json::to_writer(&mut out, &undo.stores)?;
                out.extend_from_slice(br#","messages":"#);
                out.extend_from_slice(messages.get().as_bytes());
                out.push(b'}');
            }
            Ok(())
        })?;
    }
    end_object(&mut out, &data)?;
    end_object(&mut out, &slot)?;
    insert_slot(&tx, &id, &slot, std::str::from_utf8(&out)?, true)?;
    tx.commit()?;
    Ok(serde_json::to_string(&id)?)
}

pub(super) fn restore(
    db: &mut Connection,
    root: &Path,
    changes: Changes,
    expected_token: &str,
    expected: Option<&str>,
) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if let Some(version) = expected {
        verify(&tx, version)?;
    }
    with_slot(&tx, UNDO, |record| {
        let undo = record.data;
        if token(record.body) != expected_token {
            return Err("回退点已更新，请重试".into());
        }
        if undo.legacy() {
            return Err("此回退点需要同时恢复图片或归档".into());
        }
        let messages = undo.chat()?.ok_or("回退点没有对话")?;
        write_states(&tx, changes)?;
        restore_messages(&tx, root, Some(messages))
    })?
    .ok_or("回退点不存在")?;
    tx.commit()?;
    Ok(())
}

// 消息直接引用存档里的已打包 JSON。恢复和回退共用相同的检查点清理、主键校验与写入路径。
fn restore_messages(db: &Connection, root: &Path, messages: Option<&RawValue>) -> Result<()> {
    clear_messages(db)?;
    let Some(raw) = messages else {
        return Ok(());
    };
    let rows: Vec<&RawValue> = serde_json::from_str(raw.get())?;
    let mut put = db.prepare("INSERT INTO messages(id,body) VALUES(?1,?2)")?;
    for row in rows {
        let message: Message = serde_json::from_str(row.get())?;
        if images::has_refs(row.get()) {
            // 正文内嵌图片损坏会导致整楼无法打开，须在切档前报错。独立配图和附件
            // 仍延迟到显示时再访问文件，校验时签发的临时引用不写入当前会话或数据库。
            let mut check = serde_json::from_str(row.get())?;
            images::StoryImages::default().defer_message(&mut check)?;
            images::unpack(root, &mut check)?;
        }
        put.execute(params![message.id, row.get()])?;
    }
    Ok(())
}
