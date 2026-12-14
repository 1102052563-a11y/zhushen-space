//! 正文检索只索引可见的 content。每 64 楼共用一组倒排位图，位号就是块内楼号。
//! 哈希冲突只会增加复核次数。最终命中仍按原来的 Unicode 小写字面子串判断。
use super::{key_at, Connection, Result};
use rusqlite::{params, types::ValueRef};
use std::ops::Range;
#[cfg(test)]
mod tests;

const ROWS: usize = u64::BITS as usize;
const MAX_BLOCKS: usize = 2048;
const MASK_BYTES: usize = 16 * 1024 * 1024;

#[derive(Default)]
pub(in super::super) struct Search {
    version: String,
    external: i64,
    base: usize,
    width: usize,
    blocks: Vec<Option<Box<Block>>>,
}

struct Block {
    keys: [i64; ROWS],
    len: usize,
    masks: Box<[u64]>,
}

// 单字和相邻双字使用不同区域。双字的两个散列都必须命中，减少常见汉字的误报。
// 先对整行转小写，保留跟上下文有关的大小写转换（例如希腊语词尾）。
fn columns(text: &str, width: usize, limit: usize, mut visit: impl FnMut(usize)) {
    let quarter = width / 4;
    let mut previous: Option<u64> = None;
    for ch in text.chars().take(limit) {
        let code = ch as u64;
        let hash = code.wrapping_mul(0x9e3779b97f4a7c15);
        visit((hash >> 32) as usize & (quarter - 1));
        if let Some(prev) = previous {
            let pair = ((prev << 21) | code).wrapping_mul(0x517cc1b727220a95);
            visit(quarter + ((pair >> 26) as usize & (quarter - 1)));
            visit(2 * quarter + ((pair >> 48) as usize & (2 * quarter - 1)));
        }
        previous = Some(code);
    }
}

fn lowercase(value: ValueRef<'_>) -> Result<String> {
    match value {
        ValueRef::Text(bytes) => Ok(std::str::from_utf8(bytes)?.to_lowercase()),
        _ => Ok(String::new()),
    }
}

fn position(bits: u64, backward: bool) -> usize {
    if backward {
        ROWS - 1 - bits.leading_zeros() as usize
    } else {
        bits.trailing_zeros() as usize
    }
}

impl Block {
    // 首次遇到这块时只读一次正文，顺便记录本次查询的精确匹配位。
    fn build(
        db: &Connection,
        key: i64,
        len: usize,
        width: usize,
        needle: &str,
    ) -> Result<(Box<Self>, u64)> {
        let mut block = Box::new(Self {
            keys: [0; ROWS],
            len,
            masks: vec![0; width].into_boxed_slice(),
        });
        let mut stmt = db.prepare_cached(
            "SELECT id,json_extract(body,'$.content') FROM messages WHERE id>=?1 ORDER BY id LIMIT ?2"
        )?;
        let mut rows = stmt.query(params![key, len as i64])?;
        let mut matches = 0;
        for i in 0..len {
            let row = rows.next()?.ok_or("正文索引与楼层数不一致")?;
            block.keys[i] = row.get(0)?;
            let text = lowercase(row.get_ref(1)?)?;
            columns(&text, width, usize::MAX, |column| {
                block.masks[column] |= 1 << i
            });
            if text.contains(needle) {
                matches |= 1 << i;
            }
        }
        Ok((block, matches))
    }

    fn lookup(
        &self,
        db: &Connection,
        probe: &[usize],
        needle: &str,
        mut bits: u64,
        backward: bool,
    ) -> Result<Option<usize>> {
        for &column in probe {
            bits &= self.masks[column];
            if bits == 0 {
                return Ok(None);
            }
        }
        let mut stmt =
            db.prepare_cached("SELECT json_extract(body,'$.content') FROM messages WHERE id=?1")?;
        while bits != 0 {
            let i = position(bits, backward);
            let mut rows = stmt.query([self.keys[i]])?;
            let row = rows.next()?.ok_or("正文索引已过期")?;
            if lowercase(row.get_ref(0)?)?.contains(needle) {
                return Ok(Some(i));
            }
            bits &= !(1 << i);
        }
        Ok(None)
    }
}

impl Search {
    #[cfg(test)]
    pub(in super::super) fn bitmap_bytes(&self) -> usize {
        self.blocks
            .iter()
            .flatten()
            .map(|block| std::mem::size_of_val(&*block.masks))
            .sum()
    }

    fn sync(&mut self, db: &Connection, total: usize, version: &str) -> Result<()> {
        if self.version == version {
            return Ok(());
        }
        let external: i64 = db.pragma_query_value(None, "data_version", |r| r.get(0))?;
        let dirty: Option<i64> =
            db.query_row("SELECT dirty FROM temp.message_revision", [], |r| r.get(0))?;
        let count = total.div_ceil(ROWS);
        let base = count.saturating_sub(MAX_BLOCKS);
        let size = count - base;
        let width = (MASK_BYTES / (8 * size.next_power_of_two())).min(8192);
        if self.external != external || self.base != base || self.width != width || dirty.is_none()
        {
            self.blocks.clear();
        } else if let Some(first) = dirty {
            // 插入、删除会移动后面的楼号。保留未变前缀，尾块追加后也要重新计算。
            for block in &mut self.blocks {
                if block
                    .as_ref()
                    .is_some_and(|b| b.len < ROWS || b.keys[b.len - 1] >= first)
                {
                    *block = None;
                }
            }
        }
        self.blocks.resize_with(size, || None);
        db.execute(
            "UPDATE temp.message_revision SET dirty=NULL WHERE dirty IS NOT NULL",
            [],
        )?;
        self.version = version.to_owned();
        self.external = external;
        self.base = base;
        self.width = width;
        Ok(())
    }

    // 连续建块只需上一个边界主键。反向时从下一块向前数至多 64 条。
    fn first_key(&self, db: &Connection, total: usize, block: usize) -> Result<i64> {
        if block > 0 {
            if let Some(prev) = &self.blocks[block - 1] {
                return prev.keys[ROWS - 1]
                    .checked_add(1)
                    .ok_or_else(|| "楼层主键越界".into());
            }
        }
        if let Some(Some(next)) = self.blocks.get(block + 1) {
            return Ok(db.query_row(
                "SELECT id FROM messages WHERE id<?1 ORDER BY id DESC LIMIT 1 OFFSET ?2",
                params![next.keys[0], (ROWS - 1) as i64],
                |row| row.get(0),
            )?);
        }
        key_at(db, total, (self.base + block) * ROWS)
    }

    pub(super) fn find(
        &mut self,
        db: &Connection,
        total: usize,
        version: &str,
        query: &str,
        from: Option<usize>,
        backward: bool,
    ) -> Result<Option<usize>> {
        let needle = query.trim().to_lowercase();
        if total == 0 || needle.is_empty() {
            return Ok(None);
        }
        self.sync(db, total, version)?;
        // 探针限制只影响预筛选，整段关键词仍参与最终复核。
        let mut probe = Vec::with_capacity(94);
        columns(&needle, self.width, 32, |column| probe.push(column));
        let from = from.filter(|i| *i < total);
        let ranges = if backward {
            let end = from.unwrap_or(total);
            [0..end, end..total]
        } else {
            let start = from.map_or(0, |i| i + 1);
            [start..total, 0..start]
        };
        for mut range in ranges {
            while !range.is_empty() {
                let n = (if backward { range.end - 1 } else { range.start }) / ROWS;
                // 超过 131072 楼时保留最近的块，早期区间用原有流式搜索，避免无界分配。
                if n < self.base {
                    let end = range.end.min(self.base * ROWS);
                    if let Some(hit) = scan(db, total, range.start..end, backward, &needle)? {
                        return Ok(Some(hit));
                    }
                    range.start = end;
                    continue;
                }
                let start = n * ROWS;
                let lo = range.start.saturating_sub(start);
                let hi = (range.end - start).min(ROWS);
                let valid = (u64::MAX << lo) & (u64::MAX >> (ROWS - hi));
                let i = n - self.base;
                let hit = if let Some(block) = &self.blocks[i] {
                    block.lookup(db, &probe, &needle, valid, backward)?
                } else {
                    let key = self.first_key(db, total, i)?;
                    let (block, matches) =
                        Block::build(db, key, (total - start).min(ROWS), self.width, &needle)?;
                    self.blocks[i] = Some(block);
                    let hits = matches & valid;
                    (hits != 0).then(|| position(hits, backward))
                };
                if let Some(offset) = hit {
                    return Ok(Some(start + offset));
                }
                if backward {
                    range.end = start;
                } else {
                    range.start = start + hi;
                }
            }
        }
        Ok(None)
    }
}

fn scan(
    db: &Connection,
    total: usize,
    range: Range<usize>,
    backward: bool,
    needle: &str,
) -> Result<Option<usize>> {
    let (first, sql) = if backward {
        (range.end - 1, "SELECT json_extract(body,'$.content') FROM messages WHERE id<=?1 ORDER BY id DESC LIMIT ?2")
    } else {
        (
            range.start,
            "SELECT json_extract(body,'$.content') FROM messages WHERE id>=?1 ORDER BY id LIMIT ?2",
        )
    };
    let mut stmt = db.prepare_cached(sql)?;
    let mut rows = stmt.query(params![key_at(db, total, first)?, range.len() as i64])?;
    for step in 0..range.len() {
        let row = rows.next()?.ok_or("正文楼层数不一致")?;
        if lowercase(row.get_ref(0)?)?.contains(needle) {
            return Ok(Some(if backward { first - step } else { first + step }));
        }
    }
    Ok(None)
}
