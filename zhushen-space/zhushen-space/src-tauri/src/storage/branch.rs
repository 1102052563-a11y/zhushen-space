//! 分支树只缓存回合边界。正文摘要按页生成，不解包图片、思维链或存档数据。
use super::{history, images, Result};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::json;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Window {
    expected: String,
    limit: usize,
    end: Option<usize>,
    parent_id: Option<i64>,
}

struct Turn {
    first: i64,
    tip: i64,
}

pub(super) struct Index {
    version: String,
    count: usize,
    opening: bool,
    turns: Vec<Turn>,
}

impl Index {
    fn build(db: &Connection, version: String) -> Result<Self> {
        let mut stmt = db.prepare_cached(
            "SELECT id,json_extract(body,'$.role') IS 'user' FROM messages ORDER BY id",
        )?;
        let mut rows = stmt.query([])?;
        let mut turns: Vec<Turn> = Vec::new();
        let mut opening = false;
        let mut count = 0;
        while let Some(row) = rows.next()? {
            let id = row.get(0)?;
            let user = row.get::<_, bool>(1)?;
            if count == 0 {
                opening = !user;
            }
            if user || turns.is_empty() {
                turns.push(Turn { first: id, tip: id });
            } else if let Some(turn) = turns.last_mut() {
                turn.tip = id;
            }
            count += 1;
        }
        Ok(Self {
            version,
            count,
            opening,
            turns,
        })
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    turn: usize,
    user_msg_id: i64,
    tip_msg_id: i64,
    user_text: String,
    text: String,
}

// 先剔除整段再截断，长思考块不能被切开并混入摘要。图片打包字段不传输私有引用。
fn preview(text: &str, limit: usize) -> String {
    if images::has_refs(text) {
        return String::new();
    }
    let mut out = String::new();
    let mut chars = 0;
    let mut hidden = None;
    let mut space = false;
    let mut bracket = false;
    let mut quoted = false;
    let mut line_start = true;
    for (i, part) in text.split('<').enumerate() {
        let mut body = part;
        if i > 0 {
            if let Some((tag, suffix)) = part.split_once('>') {
                if let Some(close) = hidden {
                    if tag.trim().eq_ignore_ascii_case(close) {
                        hidden = None;
                    }
                } else {
                    hidden = match tag.split_whitespace().next().unwrap_or("") {
                        name if name.eq_ignore_ascii_case("think") => Some("/think"),
                        "检定结果" => Some("/检定结果"),
                        "世界结算" => Some("/世界结算"),
                        "击杀结算" => Some("/击杀结算"),
                        _ => None,
                    };
                }
                body = suffix;
                space = !out.is_empty();
            }
        }
        if hidden.is_some() {
            continue;
        }
        for c in body.chars() {
            if c == '\n' || c == '\r' {
                line_start = true;
                quoted = false;
            }
            if c.is_whitespace() {
                space = !out.is_empty();
                continue;
            }
            if line_start && (c == '>' || c == '＞') {
                quoted = true;
            }
            line_start = false;
            if quoted {
                continue;
            }
            if c == '【' {
                bracket = true;
                space = !out.is_empty();
            }
            if bracket {
                if c == '】' {
                    bracket = false;
                }
                continue;
            }
            if chars + usize::from(space) >= limit {
                out.pop();
                out.push('…');
                return out;
            }
            if space {
                out.push(' ');
                chars += 1;
                space = false;
            }
            out.push(c);
            chars += 1;
        }
    }
    out
}

impl Window {
    pub(super) fn read(self, db: &Connection, cache: &mut Option<Index>) -> Result<String> {
        if !(1..=80).contains(&self.limit) || (self.end.is_some() && self.parent_id.is_some()) {
            return Err("分支分页参数无效".into());
        }
        let version = history::version(db)?;
        if version != self.expected {
            return Err("对话已变化，请重新载入后查看分支。".into());
        }
        let index = match cache {
            Some(index) if index.version == version => index,
            _ => cache.insert(Index::build(db, version.clone())?),
        };
        let total = index.turns.len();
        // 和前端 attachIndex 一致。页面从末端分组，跳到某条支线后仍可连续翻页。
        let end = if let Some(parent) = self.parent_id {
            let upto = index.turns.partition_point(|turn| turn.tip <= parent);
            total - total.saturating_sub(upto.max(1)) / self.limit * self.limit
        } else {
            self.end.unwrap_or(total).min(total)
        };
        let start = end.saturating_sub(self.limit);
        let mut result = Vec::with_capacity(end - start);
        let mut stmt = db.prepare_cached(
            "SELECT id, json_extract(body,'$.role') IS 'assistant',
             coalesce(json_extract(body,'$.content'),'')
             FROM messages WHERE id BETWEEN ?1 AND ?2 ORDER BY id",
        )?;
        for (i, turn) in index.turns[start..end].iter().enumerate() {
            let n = start + i + usize::from(!index.opening);
            let mut row = Row {
                turn: n,
                user_msg_id: if n == 0 { -1 } else { turn.first },
                tip_msg_id: turn.tip,
                user_text: String::new(),
                text: String::new(),
            };
            let mut messages = stmt.query(params![turn.first, turn.tip])?;
            while let Some(message) = messages.next()? {
                let first = message.get::<_, i64>(0)? == turn.first;
                if first && n > 0 {
                    row.user_text = preview(message.get_ref(2)?.as_str()?, 40);
                } else if first || message.get::<_, bool>(1)? {
                    row.text = preview(message.get_ref(2)?.as_str()?, 68);
                    if !row.text.is_empty() {
                        break;
                    }
                }
            }
            result.push(row);
        }
        if history::version(db)? != version {
            return Err("读取时对话已变化，请重试。".into());
        }
        Ok(json!({
            "version": version, "start": start, "total": total, "messageCount": index.count,
            "rows": result, "nextTipId": index.turns.get(end).map(|t| t.tip)
        })
        .to_string())
    }
}
