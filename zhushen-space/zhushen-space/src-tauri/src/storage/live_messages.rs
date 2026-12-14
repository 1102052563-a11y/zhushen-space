//! 分页会话的局部写入。先取得写锁，再验证读取楼层时的版本。
use super::{history, images, write_messages, Result};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;

fn begin<'a>(db: &'a mut Connection, expected: &str) -> Result<Transaction<'a>> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if history::version(&tx)? != expected {
        return Err("对话已变化，请重新读取".into());
    }
    Ok(tx)
}

pub(super) fn patch(
    db: &Connection,
    writer: images::Writer,
    put: &mut [Value],
    remove: Vec<i64>,
) -> Result<()> {
    for id in remove {
        db.execute("DELETE FROM messages WHERE id=?1", [id])?;
    }
    write_messages(db, writer, put, true)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct TailPatch {
    expected: String,
    first_id: i64,
    put: Vec<Value>,
    remove: Vec<i64>,
    #[serde(default)]
    compact_images: bool,
}

impl TailPatch {
    pub(super) fn apply(
        mut self,
        db: &mut Connection,
        root: &Path,
        story: &mut images::StoryImages,
    ) -> Result<String> {
        let tx = begin(db, &self.expected)?;
        // 末页首楼是锚点。允许更新它，但不能移除它或改动更早的楼层。
        let anchored: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM messages WHERE id=?1)",
            [self.first_id],
            |row| row.get(0),
        )?;
        if !anchored
            || self.remove.iter().any(|&id| id <= self.first_id)
            || self
                .put
                .iter()
                .any(|m| m["id"].as_i64().is_none_or(|id| id < self.first_id))
        {
            return Err("对话更新超出当前尾页".into());
        }
        patch(&tx, story.writer(root), &mut self.put, self.remove)?;
        let mut reply = json!({"version":history::version(&tx)?});
        if self.compact_images {
            reply["receipts"] = serde_json::from_str(&story.receipts(&mut self.put)?)?;
        }
        let reply = serde_json::to_string(&reply)?;
        tx.commit()?;
        Ok(reply)
    }
}

pub(super) fn edit(
    db: &mut Connection,
    writer: images::Writer,
    expected: &str,
    id: i64,
    content: String,
) -> Result<String> {
    let tx = begin(db, expected)?;
    // 只打包新正文。其他字段沿用数据库内的图片引用，不展开图片或二次转义。
    let mut text = Value::String(content);
    writer.pack(&mut text)?;
    let user: bool = tx
        .query_row(
            "UPDATE messages SET body=json_set(json_remove(body,'$.raw'),'$.content',?2)
         WHERE id=?1 AND json_extract(body,'$.id') IS id
         RETURNING json_extract(body,'$.role') IS 'user'",
            params![id, text.as_str().ok_or("对话正文无效")?],
            |row| row.get(0),
        )
        .optional()?
        .ok_or("找不到要编辑的楼层")?;
    let last_user = user && tx.query_row(
        "SELECT NOT EXISTS(SELECT 1 FROM messages WHERE id>?1 AND json_extract(body,'$.role')='user')",
        [id],
        |row| row.get::<_, bool>(0),
    )?;
    let reply = json!({"version":history::version(&tx)?, "isLastUser":last_user}).to_string();
    tx.commit()?;
    Ok(reply)
}
