//! 长期记忆的派生向量。只保存内容键、模型和 f32 小端字节，不保存正文或接口配置。
//! 与旧 IndexedDB 一致，每个内容键只保留最后一次计算的向量。
use super::{Connection, Result};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

const MIGRATION: i64 = 42;
const MAX_DIM: usize = 16_384;
const MAX_KEYS: usize = 100_000;
const MAX_BATCH: usize = 256;
const MAX_FLOATS: usize = 1 << 20;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct VectorRow {
    k: String,
    model: String,
    vec: Vec<f32>,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Action {
    Status,
    Put {
        rows: Vec<VectorRow>,
        #[serde(default)]
        legacy: bool,
    },
    Migrated,
    Clear,
    Prune {
        keys: Vec<String>,
    },
    Present {
        model: String,
        keys: Vec<String>,
        dim: Option<usize>,
    },
    Search {
        model: String,
        keys: Vec<String>,
        query: Vec<f32>,
        #[serde(rename = "topK")]
        top_k: usize,
        threshold: f64,
    },
}

#[derive(Serialize)]
struct Status {
    count: i64,
    migrated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    removed: Option<usize>,
}

#[derive(Serialize)]
struct Hit<'a> {
    key: &'a str,
    score: f64,
}

pub(super) fn schema(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS fact_vectors(
          k TEXT PRIMARY KEY NOT NULL,
          model TEXT NOT NULL,
          dim INTEGER NOT NULL CHECK(dim BETWEEN 1 AND 16384),
          vec BLOB NOT NULL CHECK(typeof(vec)='blob' AND length(vec)=4*dim)
        );",
    )?;
    Ok(())
}

fn migrated(db: &Connection) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM migrations WHERE id=?1)",
        [MIGRATION],
        |r| r.get(0),
    )?)
}

fn status(db: &Connection, removed: Option<usize>) -> Result<String> {
    Ok(serde_json::to_string(&Status {
        count: db.query_row("SELECT count(*) FROM fact_vectors", [], |r| r.get(0))?,
        migrated: migrated(db)?,
        removed,
    })?)
}

fn valid(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.len() <= max && !s.chars().any(char::is_control)
}

fn valid_vector(vec: &[f32]) -> bool {
    (1..=MAX_DIM).contains(&vec.len())
        && vec.iter().all(|x| x.is_finite())
        && vec.iter().any(|&x| x != 0.0)
}

// 同一条记忆可能从多个入口入池。按输入顺序去重，避免重复命中占据 topK。
fn unique_keys(keys: &[String]) -> Result<Vec<&str>> {
    if keys.len() > MAX_KEYS || keys.iter().any(|k| !valid(k, 256)) {
        return Err("记忆向量键或数量无效".into());
    }
    let mut seen = HashSet::with_capacity(keys.len());
    Ok(keys
        .iter()
        .map(String::as_str)
        .filter(|&k| seen.insert(k))
        .collect())
}

fn put(db: &Connection, rows: &[VectorRow], legacy: bool) -> Result<()> {
    if rows.len() > MAX_BATCH || rows.iter().map(|r| r.vec.len()).sum::<usize>() > MAX_FLOATS {
        return Err("单批记忆向量过多，请分批写入".into());
    }
    if legacy && migrated(db)? {
        // 迁移完成或玩家主动清空后，延迟送达的旧批次不能重新写入。
        return Ok(());
    }
    let mut insert = db.prepare_cached(
        "INSERT INTO fact_vectors(k,model,dim,vec) VALUES(?1,?2,?3,?4)
         ON CONFLICT(k) DO UPDATE SET model=excluded.model,dim=excluded.dim,vec=excluded.vec
         WHERE NOT ?5",
    )?;
    let mut bytes = Vec::new();
    for row in rows {
        if !valid(&row.k, 256) || !valid(&row.model, 1024) || !valid_vector(&row.vec) {
            return Err("记忆向量记录无效".into());
        }
        bytes.clear();
        bytes.reserve(4 * row.vec.len());
        for x in &row.vec {
            bytes.extend_from_slice(&x.to_le_bytes());
        }
        insert.execute(params![
            row.k,
            row.model,
            row.vec.len() as i64,
            bytes,
            legacy
        ])?;
    }
    Ok(())
}

fn present(db: &Connection, model: &str, keys: &[String], dim: Option<usize>) -> Result<String> {
    if !valid(model, 1024) || dim.is_some_and(|n| !(1..=MAX_DIM).contains(&n)) {
        return Err("记忆向量模型或维度无效".into());
    }
    let dim = dim.map(|n| n as i64);
    let mut stmt = db.prepare_cached(
        "SELECT 1 FROM fact_vectors WHERE k=?1 AND model=?2 AND (?3 IS NULL OR dim=?3)",
    )?;
    let mut result = Vec::new();
    for key in unique_keys(keys)? {
        if stmt.exists(params![key, model, dim])? {
            result.push(key);
        }
    }
    Ok(serde_json::to_string(&result)?)
}

// 入库和查询均使用前端归一化后的 Float32Array。按与 JS 相同的顺序用 f64 累加，
// 只借用 SQLite 当前行的 blob，不把整个向量库读入 Rust 或发回 WebView。
fn dot(bytes: &[u8], query: &[f32]) -> Result<f64> {
    if bytes.len() != query.len() * 4 {
        return Err("本地记忆向量长度异常，请重建索引".into());
    }
    let mut score = 0.0;
    for (b, &q) in bytes.chunks_exact(4).zip(query) {
        let value = f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
        score += f64::from(value) * f64::from(q);
    }
    if !score.is_finite() {
        return Err("本地记忆向量数值异常，请重建索引".into());
    }
    Ok(score)
}

fn search(
    db: &Connection,
    model: &str,
    keys: &[String],
    query: &[f32],
    top_k: usize,
    threshold: f64,
) -> Result<String> {
    if !valid(model, 1024)
        || !valid_vector(query)
        || !(1..=10_000).contains(&top_k)
        || !threshold.is_finite()
    {
        return Err("记忆向量查询参数无效".into());
    }
    let mut stmt =
        db.prepare_cached("SELECT vec FROM fact_vectors WHERE k=?1 AND model=?2 AND dim=?3")?;
    let mut hits = Vec::new();
    for key in unique_keys(keys)? {
        let mut rows = stmt.query(params![key, model, query.len() as i64])?;
        if let Some(row) = rows.next()? {
            let score = dot(row.get_ref(0)?.as_blob()?, query)?;
            if score >= threshold {
                hits.push(Hit { key, score });
            }
        }
    }
    // 稳定排序使同分条目沿用记忆池顺序。
    hits.sort_by(|a, b| b.score.total_cmp(&a.score));
    hits.truncate(top_k);
    Ok(serde_json::to_string(&hits)?)
}

pub(super) fn request(db: &mut Connection, action: Action) -> Result<String> {
    use Action::*;
    let tx = db.transaction()?;
    let mut removed = None;
    match action {
        Status => {}
        Put { rows, legacy } => put(&tx, &rows, legacy)?,
        Clear | Migrated => {
            if matches!(action, Clear) {
                tx.execute("DELETE FROM fact_vectors", [])?;
            }
            tx.execute(
                "INSERT OR IGNORE INTO migrations(id) VALUES(?1)",
                [MIGRATION],
            )?;
        }
        Prune { keys } => {
            let keep = serde_json::to_string(&unique_keys(&keys)?)?;
            // 只传一个参数，避免大记忆池超过 SQLite 的绑定数量上限。
            removed = Some(tx.execute(
                "DELETE FROM fact_vectors WHERE k NOT IN (SELECT value FROM json_each(?1))",
                [keep],
            )?);
        }
        Present { model, keys, dim } => return present(&tx, &model, &keys, dim),
        Search {
            model,
            keys,
            query,
            top_k,
            threshold,
        } => return search(&tx, &model, &keys, &query, top_k, threshold),
    }
    let response = status(&tx, removed)?;
    tx.commit()?;
    Ok(response)
}

#[cfg(test)]
mod tests;
