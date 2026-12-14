//! Agent 只检索本次玩家输入前的历史。会话里只留稀疏主键，每页单独做提示词处理。
//! 摘要写入加密检查点，重启后重新核验，不能用另一条时间线上的同号楼替换旧正文。
use super::{history, images, Connection, Result};
use rusqlite::params;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;

const STRIDE: usize = 96;
const MAX_BYTES: usize = 1 << 20;
const STALE: &str = "Agent 的历史记录已变化，请重新检查当前进度";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Open {
    expected: Option<String>,
    anchor_id: i64,
    length: usize,
    last_id: i64,
    digest: Option<String>,
}

#[derive(Deserialize)]
pub(super) struct Page {
    session: String,
    start: usize,
    limit: usize,
}

pub(super) struct Session {
    keys: Vec<i64>,
    length: usize,
    anchor: i64,
    external: i64,
}

fn external_version(db: &Connection) -> Result<i64> {
    Ok(db.pragma_query_value(None, "data_version", |row| row.get(0))?)
}

// 只有前缀的改动会令会话失效。当前回合反复更新预览楼，不影响并行的子代理。
// TEMP 触发器随连接销毁，写入回滚时标志一并还原。
fn watch(db: &Connection, anchor: i64) -> Result<String> {
    db.execute_batch(
        "CREATE TEMP TABLE IF NOT EXISTS agent_history_guard(anchor INTEGER, token TEXT);
         CREATE TEMP TRIGGER IF NOT EXISTS agent_guard_insert AFTER INSERT ON main.messages
           BEGIN DELETE FROM agent_history_guard WHERE NEW.id < anchor; END;
         CREATE TEMP TRIGGER IF NOT EXISTS agent_guard_update AFTER UPDATE ON main.messages
           BEGIN DELETE FROM agent_history_guard WHERE NEW.id < anchor OR OLD.id < anchor; END;
         CREATE TEMP TRIGGER IF NOT EXISTS agent_guard_delete AFTER DELETE ON main.messages
           BEGIN DELETE FROM agent_history_guard WHERE OLD.id < anchor; END;
         DELETE FROM agent_history_guard;",
    )?;
    Ok(db.query_row(
        "INSERT INTO agent_history_guard VALUES(?1,hex(randomblob(16))) RETURNING token",
        [anchor],
        |row| row.get(0),
    )?)
}

impl Open {
    pub(super) fn open(self, db: &mut Connection, active: &mut Option<Session>) -> Result<String> {
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some(expected) = &self.expected {
            if history::version(&tx)? != *expected {
                return Err(STALE.into());
            }
        }
        if self.length == 0 || self.last_id >= self.anchor_id || !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM messages WHERE id=?1 AND json_extract(body,'$.role')='user')",
            [self.anchor_id], |r| r.get::<_, bool>(0),
        )? {
            return Err(STALE.into());
        }
        let mut keys = Vec::new();
        let mut hash = Sha256::new();
        let mut count = 0;
        let mut last = None;
        {
            // 直接散列 SQLite 借出的字节，不解包图片，也不分配整局消息数组。
            let mut stmt = tx.prepare("SELECT id,body FROM messages WHERE id<?1 ORDER BY id")?;
            let mut rows = stmt.query([self.anchor_id])?;
            while let Some(row) = rows.next()? {
                let id = row.get::<_, i64>(0)?;
                if count % STRIDE == 0 {
                    keys.push(id);
                }
                let bytes = row.get_ref(1)?.as_str()?.as_bytes();
                hash.update(id.to_le_bytes());
                hash.update((bytes.len() as u64).to_le_bytes());
                hash.update(bytes);
                last = Some(id);
                count += 1;
            }
        }
        let digest = crate::updates::hex(&hash.finalize());
        if self.length != count
            || last != Some(self.last_id)
            || self.digest.is_some_and(|s| s != digest)
        {
            return Err(STALE.into());
        }
        let session = watch(&tx, self.anchor_id)?;
        let external = external_version(&tx)?;
        tx.commit()?;
        *active = Some(Session {
            keys,
            length: count,
            anchor: self.anchor_id,
            external,
        });
        Ok(json!({ "digest": digest, "session": session }).to_string())
    }
}

impl Page {
    pub(super) fn read(
        self,
        db: &mut Connection,
        root: &Path,
        active: Option<&Session>,
    ) -> Result<String> {
        let index = active.ok_or(STALE)?;
        if self.start >= index.length || !(1..=STRIDE).contains(&self.limit) {
            return Err("Agent 历史范围无效".into());
        }
        let tx = db.transaction()?;
        if external_version(&tx)? != index.external
            || !tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM agent_history_guard WHERE token=?1)",
                [&self.session],
                |row| row.get::<_, bool>(0),
            )?
        {
            return Err(STALE.into());
        }
        let limit = self.limit.min(index.length - self.start);
        let mut out = String::from("[");
        {
            // 只取提示词需要的文本。raw 已存在时不再发送 display 文本、附件、选项或思维链。
            let mut stmt = tx.prepare_cached(
                "SELECT id,json_extract(body,'$.role'),json_extract(body,'$.raw'),
                        json_extract(body,'$.content') FROM messages
                 WHERE id>=?1 AND id<?2 ORDER BY id LIMIT ?3 OFFSET ?4",
            )?;
            let mut rows = stmt.query(params![
                index.keys[self.start / STRIDE],
                index.anchor,
                limit as i64,
                (self.start % STRIDE) as i64
            ])?;
            for n in 0..limit {
                let row = rows.next()?.ok_or(STALE)?;
                let role = row.get::<_, String>(1)?;
                let raw = row.get::<_, Option<String>>(2)?;
                let key = if raw.is_some() { "raw" } else { "content" };
                let source = match raw {
                    Some(s) => s,
                    None => row.get::<_, Option<String>>(3)?.unwrap_or_default(),
                };
                let mut text = Value::String(source);
                images::unpack(root, &mut text)?;
                let item = json!({"id":row.get::<_,i64>(0)?, "role":role, (key):text}).to_string();
                if n > 0 {
                    if out.len() + item.len() + 2 > MAX_BYTES {
                        break;
                    }
                    out.push(',');
                }
                out.push_str(&item);
            }
        }
        tx.commit()?;
        if external_version(db)? != index.external {
            return Err(STALE.into());
        }
        out.push(']');
        Ok(out)
    }
}
