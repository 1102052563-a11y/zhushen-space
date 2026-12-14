//! 句柄只在当前页面和数据库连接有效。表中仅保留原有图片引用，不缓存原图或 base64。
use super::{pack_text, restore_parts, walk, Part, Result, MARKER, URL_SAFE_NO_PAD};
use base64::Engine;
use serde_json::Value;
use std::{collections::HashMap, path::Path, sync::Arc};

const PREFIX: &str = "lunhui-img:v1:";
const INVALID: &str = "正文图片引用无效或已过期，请重新载入对应存档";
const MAX_BATCH_BYTES: usize = 1024 * 1024;

#[derive(Default)]
pub(in super::super) struct StoryImages {
    by_token: HashMap<Arc<str>, Arc<str>>,
    by_marker: HashMap<Arc<str>, Arc<str>>,
    pending: Vec<Arc<str>>,
}

impl StoryImages {
    // 一次请求可能先签发句柄，再因其他图片损坏或写入提交失败而中断。
    // 只撤销本次新增的映射，已交给页面的句柄仍可用于显示、回退和保存。
    pub(in super::super) fn finish_request(&mut self, success: bool) {
        let pending = std::mem::take(&mut self.pending);
        if success || pending.is_empty() {
            return;
        }
        let count = pending.len();
        for token in pending {
            if let Some(marker) = self.by_token.remove(&token) {
                self.by_marker.remove(&marker);
            }
        }
        if count > self.by_token.len() {
            self.by_token.shrink_to_fit();
            self.by_marker.shrink_to_fit();
        }
    }

    #[cfg(test)]
    pub(in super::super) fn handle_count(&self) -> usize {
        assert!(self.pending.is_empty());
        assert_eq!(self.by_token.len(), self.by_marker.len());
        self.by_token.len()
    }

    fn issue(&mut self, field: &mut Value) -> Result<()> {
        let Value::String(text) = field else {
            return Ok(());
        };
        let Some(encoded) = text.strip_prefix(MARKER) else {
            return Ok(());
        };
        if let Some(token) = self.by_marker.get(text.as_str()) {
            *text = token.to_string();
            return Ok(());
        }
        // 带文字的片段、多个 URL 或由外部输入转义的伪引用按原路径解码。
        let parts: Vec<Part> = serde_json::from_str(encoded).map_err(|_| "图片引用格式损坏")?;
        if !matches!(parts.as_slice(), [Part::Binary { .. } | Part::Raw { .. }]) {
            return Ok(());
        }
        let token: Arc<str> = loop {
            let mut random = [0u8; 24];
            getrandom::fill(&mut random).map_err(|_| "无法生成本次会话的图片引用")?;
            let candidate = format!("{PREFIX}{}", URL_SAFE_NO_PAD.encode(random));
            if !self.by_token.contains_key(candidate.as_str()) {
                break candidate.into();
            }
        };
        let marker: Arc<str> = text.as_str().into();
        self.by_token.insert(token.clone(), marker.clone());
        self.by_marker.insert(marker, token.clone());
        *text = token.to_string();
        self.pending.push(token);
        Ok(())
    }

    pub(in super::super) fn defer_message(&mut self, message: &mut Value) -> Result<()> {
        if let Some(images) = message.get_mut("images").and_then(Value::as_array_mut) {
            for image in images {
                if let Some(url) = image.get_mut("url") {
                    self.issue(url)?;
                }
            }
        }
        if let Some(inputs) = message.get_mut("inputImages").and_then(Value::as_array_mut) {
            for input in inputs {
                self.issue(input)?;
            }
        }
        Ok(())
    }

    pub(in super::super) fn receipts(&mut self, messages: &mut [Value]) -> Result<String> {
        // SQL 按输入顺序覆盖重复 ID，只有最后写入的一条可以回传。
        let mut last = HashMap::new();
        for (index, message) in messages.iter().enumerate() {
            last.insert(message["id"].as_i64().ok_or("对话编号无效")?, index);
        }
        let mut result = Vec::new();
        for (index, message) in messages.iter_mut().enumerate() {
            let id = message["id"].as_i64().ok_or("对话编号无效")?;
            if last.get(&id) != Some(&index) {
                continue;
            }
            self.defer_message(message)?;
            for field in ["images", "inputImages"] {
                let Some(list) = message[field].as_array() else {
                    continue;
                };
                for (i, image) in list.iter().enumerate() {
                    let source = if field == "images" {
                        &image["url"]
                    } else {
                        image
                    };
                    // 仅允许当前会话签发的句柄，不回传外部地址、文件路径或未展开的原文。
                    if let Some(token) = source.as_str().filter(|s| self.by_token.contains_key(*s))
                    {
                        result.push((id, field, i, token.to_owned()));
                    }
                }
            }
        }
        Ok(serde_json::to_string(&result)?)
    }

    pub(in super::super) fn defer_slot(&mut self, data: &mut Value) -> Result<()> {
        for path in ["/messages", "/undo/messages"] {
            if let Some(messages) = data.pointer_mut(path).and_then(Value::as_array_mut) {
                for message in messages {
                    self.defer_message(message)?;
                }
            }
        }
        Ok(())
    }

    fn marker(&self, token: &str) -> Result<String> {
        self.by_token
            .get(token)
            .map(|m| m.to_string())
            .ok_or_else(|| INVALID.into())
    }

    fn read_bounded(&self, root: &Path, token: &str, budget: usize) -> Result<Option<String>> {
        let encoded = self
            .by_token
            .get(token)
            .and_then(|marker| marker.strip_prefix(MARKER))
            .ok_or(INVALID)?;
        // 复用原有路径、链接、大小、哈希和编码检查，禁止客户端指定文件名或哈希。
        restore_parts(root, encoded, budget)
    }

    pub(in super::super) fn read(&self, root: &Path, token: &str) -> Result<String> {
        self.read_bounded(root, token, usize::MAX)?
            .ok_or_else(|| "图片超过大小限制".into())
    }

    // 返回与输入一一对应的非空前缀，剩余部分交给前端重新排队。首图允许独占响应。
    pub(in super::super) fn batch(&self, root: &Path, tokens: &[String]) -> Result<String> {
        if !(1..=8).contains(&tokens.len()) {
            return Err("每次只允许读取 1 到 8 张正文图片".into());
        }
        let mut out = vec![b'['];
        for (index, token) in tokens.iter().enumerate() {
            let start = out.len();
            let room = if index == 0 {
                usize::MAX
            } else {
                let Some(bytes) = MAX_BATCH_BYTES.checked_sub(start + br#",{"url":""}]"#.len())
                else {
                    break;
                };
                bytes
            };
            let (key, text) = match self.read_bounded(root, token, room) {
                Ok(Some(url)) => (br#"{"url":"#.as_slice(), url),
                Ok(None) => break,
                Err(error) => (br#"{"error":"#.as_slice(), error.to_string()),
            };
            // 逐张写入最终缓冲区，不保留整个批次的 URL 数组和 JSON 副本。
            out.reserve(text.len() + key.len() + 5);
            if index != 0 {
                out.push(b',');
            }
            out.extend_from_slice(key);
            serde_json::to_writer(&mut out, &text)?;
            out.push(b'}');
            // 旧 SVG 及错误信息的 JSON 转义可能占用更多字节。
            if out.len() + 1 > MAX_BATCH_BYTES {
                if index != 0 {
                    out.truncate(start);
                }
                break;
            }
        }
        out.push(b']');
        Ok(String::from_utf8(out)?)
    }

    pub(in super::super) fn writer<'a>(&'a self, root: &'a Path) -> Writer<'a> {
        Writer {
            root,
            session: self,
        }
    }
}

fn token_shape(text: &str) -> bool {
    text.strip_prefix(PREFIX).is_some_and(|suffix| {
        suffix.len() == 32
            && suffix
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    })
}

// 只有图片来源字段保留整个前缀。正文或提示词中的格式说明仍是普通文本。
pub(super) fn validate_field(key: &str, value: &Value) -> Result<()> {
    let malformed = |v: &Value| {
        v.as_str()
            .is_some_and(|s| s.starts_with(PREFIX) && !token_shape(s))
    };
    if key == "url" && malformed(value)
        || key == "inputImages"
            && value
                .as_array()
                .is_some_and(|items| items.iter().any(malformed))
    {
        return Err(INVALID.into());
    }
    reject_embedded(key)
}

// 仅允许直接引用。拼在其他文本中的临时句柄不能随备份传到下一次启动。
pub(in super::super) fn reject_embedded(text: &str) -> Result<()> {
    if text.split(PREFIX).skip(1).any(|suffix| {
        suffix.as_bytes().get(..32).is_some_and(|s| {
            s.iter()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
        })
    }) {
        return Err("数据中包含尚未展开的临时图片引用".into());
    }
    Ok(())
}

#[derive(Clone, Copy)]
pub(in super::super) struct Writer<'a> {
    root: &'a Path,
    session: &'a StoryImages,
}

impl Writer<'_> {
    pub(in super::super) fn pack(self, value: &mut Value) -> Result<()> {
        walk(value, true, &|text| {
            if token_shape(text) {
                // 原始引用已经入库且经过会话登记。直接写回，避免重复读取图片或二次转义。
                *text = self.session.marker(text)?;
                return Ok(());
            }
            reject_embedded(text)?;
            pack_text(self.root, text)
        })
    }

    pub(super) fn image_body(self, mut text: String) -> Result<(String, i64)> {
        // 头像等独立图片映射还需要记录完整 URL 长度。正文的自动存档不经过此处。
        if text.starts_with(PREFIX) {
            let size = self.session.read(self.root, &text)?.encode_utf16().count();
            return Ok((self.session.marker(&text)?, size as i64));
        }
        reject_embedded(&text)?;
        let size = text.encode_utf16().count();
        pack_text(self.root, &mut text)?;
        Ok((text, size as i64))
    }
}
