//! 本机唯一可续跑的 Agent。摘要与正文分别由 DPAPI 保护，peek 无须读取大段历史。
use super::{protection, Connection, OpenFlags, OptionalExtension, Result, Value};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rusqlite::{params, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

const MAX_BYTES: usize = 32 << 20;
pub(super) const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;
const STALE: &str = "Agent 检查点已更新或已结束，请重新查看";
type Counts = BTreeMap<String, u64>;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Action {
    Start {
        snapshot: Value,
    },
    Peek,
    Plan {
        id: String,
        revision: u64,
        round: u64,
        tools: Vec<String>,
    },
    Claim {
        id: String,
        revision: u64,
    },
    Save {
        id: String,
        revision: u64,
        snapshot: Value,
    },
    Finish {
        id: String,
        revision: u64,
    },
    Discard {
        id: String,
        revision: u64,
    },
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    round: u64,
    tool_calls: u64,
    commits: u64,
    anchor_id: u64,
    floor_id: u64,
    preset_name: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Meta {
    id: String,
    revision: u64,
    updated_at: u64,
    #[serde(flatten)]
    progress: Progress,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
struct Limits {
    max_rounds: u64,
    max_tool_calls: u64,
    max_calls_per_tool: Counts,
    parallel_delegates: bool,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_rounds: 80,
            max_tool_calls: 10_000,
            max_calls_per_tool: Counts::new(),
            parallel_delegates: false,
        }
    }
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct RunContext {
    #[serde(default)]
    settings: Limits,
    anchor_hash: Option<String>,
    draft_key: Option<String>,
    turn_count: Option<u64>,
}

#[derive(Deserialize, Serialize)]
struct Header {
    meta: Meta,
    context: RunContext,
    #[serde(default)]
    per_tool_used: Counts,
    // 绑定对应的密文，防止不同轮次的正文被互换。
    digest: [u8; 32],
}

// 让前端按同一标记移除内存中的草稿。旧版没有标记时不猜测，也不改变密文格式。
#[derive(Serialize)]
struct Summary<'a> {
    #[serde(flatten)]
    meta: &'a Meta,
    #[serde(rename = "draftKey", skip_serializing_if = "Option::is_none")]
    draft_key: Option<&'a str>,
}

impl Header {
    fn summary(&self) -> Summary<'_> {
        Summary {
            meta: &self.meta,
            draft_key: self.context.draft_key.as_deref(),
        }
    }
}

pub(super) fn schema(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_checkpoint(
          slot INTEGER PRIMARY KEY CHECK(slot=1), header BLOB NOT NULL, payload BLOB NOT NULL
        );",
    )?;
    Ok(())
}

pub(super) fn clear(db: &Connection) -> Result<()> {
    db.execute("DELETE FROM agent_checkpoint", [])?;
    Ok(())
}

// 只操作完整备份的临时副本或验证过的恢复暂存库。旧备份允许没有这张表。
pub(super) fn strip_copy(path: &Path) -> Result<()> {
    let copy = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )?;
    copy.execute_batch(
        "PRAGMA trusted_schema=OFF; PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON;
         DROP TABLE IF EXISTS agent_checkpoint;
         DROP TABLE IF EXISTS narrative_checkpoint;
         DELETE FROM messages WHERE json_type(body,'$.agentDraft') = 'text'
            AND json_extract(body,'$.agentDraft') <> ''
            AND json_extract(body,'$.role') = 'assistant';",
    )?;
    Ok(())
}

fn valid_path(path: &str) -> bool {
    let Some((root, name)) = path.split_once('/') else {
        return false;
    };
    matches!(
        root,
        "output" | "scratch" | "plan" | "summaries" | "persist"
    ) && !name.contains(['\\', ':'])
        && !name.contains("..")
        && !name.chars().any(char::is_control)
        && name
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part.trim() == part)
}

fn has_credentials(value: &Value) -> bool {
    match value {
        Value::Array(items) => items.iter().any(has_credentials),
        Value::Object(fields) => fields.iter().any(|(key, val)| {
            // 同 portableSecrets 的凭据名称。工具开关和计数的键可以是任意工具名。
            if matches!(
                key.as_str(),
                "perSubUsed" | "perToolUsed" | "maxCallsPerTool" | "toolToggles"
            ) && val
                .as_object()
                .is_some_and(|map| map.values().all(|v| v.is_number() || v.is_boolean()))
            {
                return false;
            }
            matches!(
                key.replace(['-', '_'], "").to_ascii_lowercase().as_str(),
                "apikey"
                    | "apitoken"
                    | "openaikey"
                    | "localopenaikey"
                    | "azurekey"
                    | "googlekey"
                    | "depthkey"
                    | "rerankkey"
                    | "adminkey"
                    | "xapikey"
                    | "authorization"
                    | "proxyauthorization"
                    | "accesstoken"
                    | "refreshtoken"
                    | "chattoken"
                    | "authtoken"
                    | "token"
                    | "password"
                    | "apisecret"
                    | "secretkey"
                    | "privatekey"
                    | "clientsecret"
                    | "cookie"
            ) || has_credentials(val)
        }),
        _ => false,
    }
}

fn validate(snapshot: &Value, prev: Option<&Header>) -> Result<(Progress, RunContext)> {
    let p = Progress::deserialize(snapshot).map_err(|_| "Agent 检查点摘要格式错误")?;
    let context = RunContext::deserialize(snapshot).map_err(|_| "Agent 运行预算或锚点无效")?;
    let limits = &context.settings;
    let cap = Limits::default();
    if snapshot.get("settings").is_some_and(|s| !s.is_object())
        || !(1..=cap.max_rounds).contains(&limits.max_rounds)
        || !(1..=cap.max_tool_calls).contains(&limits.max_tool_calls)
        || p.floor_id <= p.anchor_id
        || p.floor_id > MAX_SAFE_INTEGER
        || context.turn_count.is_some_and(|n| n > MAX_SAFE_INTEGER)
        || context
            .draft_key
            .as_ref()
            .is_some_and(|s| s.is_empty() || s.len() > 1024)
        || context.anchor_hash.as_ref().is_some_and(|s| s.len() > 1024)
        || p.preset_name.len() > 16 << 10
        || p.round > limits.max_rounds
        || p.tool_calls > limits.max_tool_calls
        || p.commits > p.tool_calls
    {
        return Err("Agent 检查点的楼层或运行预算无效".into());
    }
    if let Some(old) = prev {
        let q = &old.meta.progress;
        if context != old.context
            || p.anchor_id != q.anchor_id
            || p.floor_id != q.floor_id
            || p.preset_name != q.preset_name
            || p.round != q.round + 1
            || p.tool_calls < q.tool_calls
            || p.commits < q.commits
            || p.commits - q.commits > p.tool_calls - q.tool_calls
        {
            return Err("Agent 轮次、预算或楼层与当前检查点不一致".into());
        }
    } else if p.round != 0 || p.tool_calls != 0 || p.commits != 0 {
        return Err("Agent 必须从第零轮开始".into());
    }
    let files = snapshot["files"].as_object().ok_or("缺少 Agent 工作区")?;
    if !files
        .iter()
        .all(|(path, text)| valid_path(path) && text.is_string())
    {
        return Err("Agent 工作区路径或内容无效".into());
    }
    if let Some(reads) = snapshot.get("reads") {
        let records = reads.as_object().ok_or("Agent 工作区读记录无效")?;
        if !records
            .iter()
            .all(|(path, entry)| files.contains_key(path) && entry.is_object())
        {
            return Err("Agent 工作区读记录与文件不匹配".into());
        }
    }
    if has_credentials(snapshot) {
        return Err("Agent 检查点不能包含连接凭据".into());
    }
    Ok((p, context))
}

fn current(db: &Connection) -> Result<Option<Header>> {
    let header: Option<Vec<u8>> = db
        .query_row(
            "SELECT header FROM agent_checkpoint WHERE slot=1",
            [],
            |row| row.get(0),
        )
        .optional()?;
    header
        .map(|bytes| Ok(serde_json::from_slice(&protection::unprotect(&bytes)?)?))
        .transpose()
}

pub(super) fn checkpoint_id() -> Result<String> {
    let mut bytes = [0; 24];
    getrandom::fill(&mut bytes).map_err(|_| "无法生成检查点编号")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

pub(super) fn now() -> Result<u64> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)?
        .as_millis()
        .try_into()?)
}

fn valid_tool(name: &str) -> bool {
    !name.trim().is_empty() && name.len() <= 256 && !name.chars().any(char::is_control)
}

fn usage(snapshot: &Value, total: u64, limits: &Limits, prev: Option<&Header>) -> Result<Counts> {
    let caps = &limits.max_calls_per_tool;
    if caps.len() > 10_000
        || caps
            .iter()
            .any(|(k, v)| !valid_tool(k) || *v > MAX_SAFE_INTEGER)
    {
        return Err("Agent 单工具预算无效".into());
    }
    // 无单工具预算的旧快照可只记总数。一旦开始使用明细，保存时不能通过省略字段清零。
    let Some(value) = snapshot.get("perToolUsed") else {
        if prev.is_some_and(|old| !old.per_tool_used.is_empty())
            || total > 0 && caps.values().any(|n| *n > 0)
        {
            return Err("缺少 Agent 工具调用明细".into());
        }
        return Ok(Counts::new());
    };
    let counts = Counts::deserialize(value).map_err(|_| "Agent 工具计数格式无效")?;
    if counts.len() > 10_000
        || counts.iter().any(|(name, n)| {
            !valid_tool(name) || *n > total || caps.get(name).is_some_and(|cap| *cap > 0 && n > cap)
        })
        || counts.values().sum::<u64>() != total
        || prev.is_some_and(|old| {
            old.per_tool_used
                .iter()
                .any(|(name, n)| counts.get(name).copied().unwrap_or(0) < *n)
        })
    {
        return Err("Agent 工具明细与已用预算不一致".into());
    }
    Ok(counts)
}

// 按模型顺序在本次查询的副本上试算。失败重试、暂停和未执行的计划都不会扣除额度。
fn plan(mut head: Header, round: u64, tools: Vec<String>) -> Result<String> {
    let limits = &head.context.settings;
    let progress = &head.meta.progress;
    if round != progress.round + 1 || round > limits.max_rounds {
        return Err("Agent 派工轮次与当前检查点不一致或已超出轮数预算".into());
    }
    if tools.len() > 10_000 || tools.iter().any(|name| !valid_tool(name)) {
        return Err("Agent 派工列表无效".into());
    }
    let mut total = progress.tool_calls;
    let mut decisions = Vec::with_capacity(tools.len());
    for name in tools {
        if total >= limits.max_tool_calls {
            decisions.push("total");
            continue;
        }
        let cap = limits.max_calls_per_tool.get(&name).copied().unwrap_or(0);
        let used = head.per_tool_used.entry(name).or_default();
        if cap > 0 && *used >= cap {
            decisions.push("tool");
            continue;
        }
        *used += 1;
        total += 1;
        decisions.push("allow");
    }
    let parallelism = if limits.parallel_delegates { 2 } else { 1 };
    Ok(serde_json::json!({"decisions":decisions, "parallelism":parallelism}).to_string())
}

fn write(db: &Connection, snapshot: &Value, prev: Option<&Header>) -> Result<String> {
    let (progress, context) = validate(snapshot, prev)?;
    let per_tool_used = usage(snapshot, progress.tool_calls, &context.settings, prev)?;
    let plain = serde_json::to_vec(snapshot)?;
    if plain.len() > MAX_BYTES {
        return Err("Agent 检查点超过 32 MiB，请缩短历史或工作区内容".into());
    }
    let (id, revision) = match prev {
        Some(old) => (old.meta.id.clone(), old.meta.revision + 1),
        None => (checkpoint_id()?, 1),
    };
    let payload = protection::protect(&plain)?;
    let header = Header {
        meta: Meta {
            id,
            revision,
            updated_at: now()?,
            progress,
        },
        context,
        per_tool_used,
        digest: Sha256::digest(&payload).into(),
    };
    let encrypted = protection::protect(&serde_json::to_vec(&header)?)?;
    db.execute(
        if prev.is_some() {
            "UPDATE agent_checkpoint SET header=?1,payload=?2 WHERE slot=1"
        } else {
            "INSERT INTO agent_checkpoint(slot,header,payload) VALUES(1,?1,?2)"
        },
        params![encrypted, payload],
    )?;
    Ok(serde_json::to_string(&header.summary())?)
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
        return Ok(serde_json::to_string(
            &current(db)?.as_ref().map(Header::summary),
        )?);
    }
    // 修改前先取得 SQLite 写锁，再比较密文中的 id 和 revision。plan 只读取当前摘要。
    let tx = db.transaction_with_behavior(if matches!(action, Plan { .. }) {
        TransactionBehavior::Deferred
    } else {
        TransactionBehavior::Immediate
    })?;
    let head = current(&tx)?;
    match &action {
        Start { .. } if super::narrative::pending(&tx)? => {
            return Err("已有未完成的正文，请先重试或放弃".into())
        }
        Start { .. } if head.is_some() => {
            return Err("已有未完成的 Agent 运行，请先继续或放弃".into())
        }
        Claim { id, revision }
        | Plan { id, revision, .. }
        | Save { id, revision, .. }
        | Finish { id, revision }
        | Discard { id, revision }
            if !head
                .as_ref()
                .is_some_and(|h| h.meta.id == *id && h.meta.revision == *revision) =>
        {
            return Err(STALE.into())
        }
        _ => {}
    }
    let response = match action {
        Start { snapshot } | Save { snapshot, .. } => write(&tx, &snapshot, head.as_ref())?,
        Plan { round, tools, .. } => plan(head.ok_or(STALE)?, round, tools)?,
        Claim { .. } => {
            let mut header = head.ok_or(STALE)?;
            let payload: Vec<u8> = tx.query_row(
                "SELECT payload FROM agent_checkpoint WHERE slot=1",
                [],
                |row| row.get(0),
            )?;
            if <[u8; 32]>::from(Sha256::digest(&payload)) != header.digest {
                return Err("Agent 检查点校验失败".into());
            }
            let snapshot = String::from_utf8(protection::unprotect(&payload)?)?;
            header.meta.revision += 1;
            header.meta.updated_at = now()?;
            tx.execute(
                "UPDATE agent_checkpoint SET header=?1 WHERE slot=1",
                [protection::protect(&serde_json::to_vec(&header)?)?],
            )?;
            // snapshot 是 write 校验并序列化过的 JSON，不再构造一份完整的 Value 树。
            format!(
                r#"{{"meta":{},"snapshot":{}}}"#,
                serde_json::to_string(&header.summary())?,
                snapshot
            )
        }
        Finish { .. } | Discard { .. } => {
            let header = head.ok_or(STALE)?;
            super::consume_checkpoint(
                &tx,
                header.meta.progress.floor_id,
                header.context.draft_key.as_deref(),
                expected,
                clear,
            )?
        }
        Peek => unreachable!(),
    };
    tx.commit()?;
    Ok(response)
}
