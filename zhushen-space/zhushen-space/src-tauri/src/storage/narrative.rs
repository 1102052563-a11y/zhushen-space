//! 单机正文的重试点。用户输入与提示序列不随备份导出，恢复时只认原来的末楼。
use super::{protection, Connection, OptionalExtension, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rusqlite::{params, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

const MAX_BYTES: usize = 32 << 20;
const STALE: &str = "正文检查点已更新或已结束，请重新查看";
const CHANGED: &str = "玩家输入或末楼已改变，已停止正文写入";

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Action {
    Start { snapshot: Box<Snapshot> },
    Peek,
    Claim { id: String, revision: u64 },
    Finish { id: String, revision: u64 },
    Discard { id: String, revision: u64 },
}

// 正文与待提交规划只接收文本。拒绝携带连接信息、请求头、多模态数组等附加字段。
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Planning {
    stage: String,
    scene: String,
    recall: String,
    tabletop: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Message {
    role: String,
    content: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Snapshot {
    schema: u8,
    anchor_id: u64,
    floor_id: u64,
    turn_count: u64,
    preset_name: String,
    draft_key: String,
    anchor_hash: String,
    user_text: String,
    messages: Vec<Message>,
    stream: bool,
    prefilled_open_think: bool,
    // 缺省沿用自动名单。显式空数组表示本次无人同步结算。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    settlement_party: Option<Vec<String>>,
    // 兼容旧版传来的快照；此字段不再写入或参与请求路由。
    #[serde(default, rename = "viaTavern", skip_serializing)]
    _legacy_route: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    planning: Option<Planning>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Meta {
    id: String,
    revision: u64,
    updated_at: u64,
    anchor_id: u64,
    floor_id: u64,
    turn_count: u64,
    preset_name: String,
    draft_key: String,
}

#[derive(Deserialize, Serialize)]
struct Header {
    meta: Meta,
    digest: [u8; 32],
    anchor_digest: [u8; 32],
}

fn checkpoint_id() -> Result<String> {
    let mut bytes = [0; 24];
    getrandom::fill(&mut bytes).map_err(|_| "无法生成检查点编号")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn now() -> Result<u64> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)?
        .as_millis()
        .try_into()?)
}

pub(super) fn schema(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS narrative_checkpoint(
            slot INTEGER PRIMARY KEY CHECK(slot=1), header BLOB NOT NULL, payload BLOB NOT NULL
        );",
    )?;
    Ok(())
}

pub(super) fn clear(db: &Connection) -> Result<()> {
    db.execute("DELETE FROM narrative_checkpoint", [])?;
    Ok(())
}

pub(super) fn pending(db: &Connection) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM narrative_checkpoint)",
        [],
        |r| r.get(0),
    )?)
}

fn current(db: &Connection) -> Result<Option<Header>> {
    let bytes: Option<Vec<u8>> = db
        .query_row(
            "SELECT header FROM narrative_checkpoint WHERE slot=1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    bytes
        .map(|v| Ok(serde_json::from_slice(&protection::unprotect(&v)?)?))
        .transpose()
}

// 与前端的 anchorHash 独立。绑定已持久化输入及图片引用，允许在预留楼层更新本次草稿。
fn check_anchor(db: &Connection, meta: &Meta) -> Result<[u8; 32]> {
    let anchor: String = db.query_row(
        "SELECT json_array(json_extract(body,'$.content'),json_extract(body,'$.raw'),json_extract(body,'$.inputImages'))
         FROM messages WHERE id=?1 AND json_extract(body,'$.role')='user' AND json_type(body,'$.content')='text'
           AND NOT EXISTS(
              SELECT 1 FROM messages WHERE id>?1 AND
                 (id<>?2 OR json_extract(body,'$.role') IS NOT 'assistant'
                         OR json_extract(body,'$.narrativeDraft') IS NOT ?3)
           )",
        params![i64::try_from(meta.anchor_id)?, i64::try_from(meta.floor_id)?, meta.draft_key], |row| row.get(0),
    ).optional()?.ok_or(CHANGED)?;
    Ok(Sha256::digest(anchor.as_bytes()).into())
}

fn valid_key(key: &str) -> bool {
    key.len() == 36
        && key.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_hexdigit(),
        })
}

fn start(db: &Connection, snapshot: Snapshot) -> Result<String> {
    if pending(db)? {
        return Err("已有未完成的正文，请先重试或放弃".into());
    }
    if snapshot.schema != 1
        || snapshot.floor_id <= snapshot.anchor_id
        || snapshot.floor_id > MAX_SAFE_INTEGER
        || snapshot.turn_count > MAX_SAFE_INTEGER
        || snapshot.preset_name.len() > 16 << 10
        || snapshot.settlement_party.as_ref().is_some_and(|ids| {
            ids.len() > 24 || ids.iter().any(|id| id.is_empty() || id.len() > 256)
        })
        || snapshot.anchor_hash.is_empty()
        || snapshot.anchor_hash.len() > 1024
        || !valid_key(&snapshot.draft_key)
        || !snapshot
            .messages
            .first()
            .is_some_and(|m| m.role == "system")
        || !snapshot
            .messages
            .iter()
            .all(|m| matches!(m.role.as_str(), "system" | "user" | "assistant"))
    {
        return Err("正文检查点格式或楼层无效".into());
    }
    let plain = serde_json::to_vec(&snapshot)?;
    if plain.len() > MAX_BYTES {
        return Err("正文检查点超过 32 MiB，请缩短提示或历史".into());
    }
    let meta = Meta {
        id: checkpoint_id()?,
        revision: 1,
        updated_at: now()?,
        anchor_id: snapshot.anchor_id,
        floor_id: snapshot.floor_id,
        turn_count: snapshot.turn_count,
        preset_name: snapshot.preset_name,
        draft_key: snapshot.draft_key,
    };
    let anchor_digest = check_anchor(db, &meta)?;
    let payload = protection::protect(&plain)?;
    let head = Header {
        meta,
        digest: Sha256::digest(&payload).into(),
        anchor_digest,
    };
    db.execute(
        "INSERT INTO narrative_checkpoint(slot,header,payload) VALUES(1,?1,?2)",
        params![protection::protect(&serde_json::to_vec(&head)?)?, payload],
    )?;
    Ok(serde_json::to_string(&head.meta)?)
}

fn claim(db: &Connection, mut head: Header) -> Result<String> {
    let payload: Vec<u8> = db.query_row(
        "SELECT payload FROM narrative_checkpoint WHERE slot=1",
        [],
        |row| row.get(0),
    )?;
    if <[u8; 32]>::from(Sha256::digest(&payload)) != head.digest {
        return Err("正文检查点校验失败".into());
    }
    // 仅 start 能写入快照，后续领取只重签摘要，无需复制整棵提示树。
    let snapshot = String::from_utf8(protection::unprotect(&payload)?)?;
    head.meta.revision += 1;
    head.meta.updated_at = now()?;
    db.execute(
        "UPDATE narrative_checkpoint SET header=?1 WHERE slot=1",
        [protection::protect(&serde_json::to_vec(&head)?)?],
    )?;
    Ok(format!(
        r#"{{"meta":{},"snapshot":{}}}"#,
        serde_json::to_string(&head.meta)?,
        snapshot
    ))
}

// 只清除持票者的预览，不能误删成品或其他回合。删除预览会推进分页版本，
// 版本与票据一起提交，保证前端能接着写入正式回复。
fn consume(db: &Connection, meta: &Meta, expected: Option<&str>) -> Result<String> {
    if let Some(version) = expected {
        if super::history::version(db)? != version {
            return Err("对话已变化，请重新读取".into());
        }
    }
    db.execute(
        "DELETE FROM messages WHERE id=?1 AND json_extract(body,'$.role')='assistant'
           AND json_extract(body,'$.narrativeDraft')=?2",
        params![i64::try_from(meta.floor_id)?, meta.draft_key],
    )?;
    clear(db)?;
    Ok(if expected.is_some() {
        serde_json::json!({"version":super::history::version(db)?}).to_string()
    } else {
        "null".into()
    })
}

pub(super) fn request(
    db: &mut Connection,
    action: Action,
    expected: Option<&str>,
) -> Result<String> {
    use Action::*;
    if expected.is_some() && !matches!(action, Finish { .. } | Discard { .. }) {
        return Err("仅在结束或放弃时接受对话版本".into());
    }
    if matches!(action, Peek) {
        return Ok(serde_json::to_string(&current(db)?.map(|h| h.meta))?);
    }
    // 与读档共用 SQLite 写锁。先验证票据，再允许结算或清理。
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let result = match action {
        Start { snapshot } => start(&tx, *snapshot)?,
        Claim { ref id, revision } | Finish { ref id, revision } | Discard { ref id, revision } => {
            let head = current(&tx)?
                .filter(|h| &h.meta.id == id && h.meta.revision == revision)
                .ok_or(STALE)?;
            if !matches!(action, Discard { .. })
                && check_anchor(&tx, &head.meta)? != head.anchor_digest
            {
                return Err(CHANGED.into());
            }
            if matches!(action, Claim { .. }) {
                claim(&tx, head)?
            } else {
                // 允许玩家在编辑输入后放弃重试。即使楼层 id 已复用，也不删除其他回复。
                consume(&tx, &head.meta, expected)?
            }
        }
        Peek => unreachable!(),
    };
    tx.commit()?;
    Ok(result)
}
