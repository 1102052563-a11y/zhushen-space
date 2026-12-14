use super::super::{track_messages, version};
use super::*;
use serde_json::json;
use std::time::Instant;

fn prepare(db: &Connection) -> Result<()> {
    db.execute_batch("CREATE TABLE messages(id INTEGER PRIMARY KEY, body TEXT NOT NULL)")?;
    track_messages(db)
}

#[test]
fn lazy_search_retains_clean_blocks_across_tail_writes() -> Result<()> {
    let db = Connection::open_in_memory()?;
    prepare(&db)?;
    db.execute_batch(
        "WITH RECURSIVE nums(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM nums WHERE i<192)
        INSERT INTO messages SELECT i*3,json_object('content','楼号'||i) FROM nums",
    )?;
    let mut search = Search::default();
    let initial = version(&db)?;
    assert_eq!(
        search.find(&db, 192, &initial, "楼号192", None, true)?,
        Some(191)
    );
    assert_eq!(search.blocks.iter().flatten().count(), 1);
    assert_eq!(
        search.find(&db, 192, &initial, "未找到", None, false)?,
        None
    );
    assert_eq!(search.blocks.iter().flatten().count(), 3);
    assert_eq!(version(&db)?, initial);
    db.execute(
        "INSERT INTO messages VALUES(600,json_object('content','终章'))",
        [],
    )?;
    assert_eq!(
        search.find(&db, 193, &version(&db)?, "终章", None, true)?,
        Some(192)
    );
    assert_eq!(search.blocks.iter().flatten().count(), 4);
    db.execute(
        "UPDATE messages SET id=200,body=json_object('content','插队') WHERE id=600",
        [],
    )?;
    assert_eq!(
        search.find(&db, 193, &version(&db)?, "插队", None, false)?,
        Some(66)
    );
    assert!(search.blocks[0].is_some() && search.blocks[2].is_none());
    // 声称未命中前须完整核对长查询，预筛选只看前 32 字。
    let prefix = "雪".repeat(40);
    db.execute(
        "UPDATE messages SET body=json_object('content',?1) WHERE id=200",
        [format!("{prefix}夜")],
    )?;
    assert_eq!(
        search.find(&db, 193, &version(&db)?, &prefix, None, true)?,
        Some(66)
    );
    assert_eq!(
        search.find(&db, 193, &version(&db)?, &format!("{prefix}晨"), None, true)?,
        None
    );
    Ok(())
}

#[test]
fn oldest_floors_are_searchable_beyond_the_bitmap_budget() -> Result<()> {
    let db = Connection::open_in_memory()?;
    prepare(&db)?;
    let total = MAX_BLOCKS * ROWS + 1;
    db.execute("WITH RECURSIVE nums(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM nums WHERE i<?1)
        INSERT INTO messages SELECT i,json_object('content',CASE WHEN i IN(1,64,65,?1) THEN '分界' ELSE '' END) FROM nums",[total as i64])?;
    let mut search = Search::default();
    let current = version(&db)?;
    for (from, backward, expected) in [
        (63, false, 64),
        (64, true, 63),
        (0, true, total - 1),
        (total - 1, false, 0),
    ] {
        assert_eq!(
            search.find(&db, total, &current, "分界", Some(from), backward)?,
            Some(expected)
        );
    }
    assert_eq!(
        search.find(&db, total, &current, "不存在", None, true)?,
        None
    );
    assert_eq!(search.bitmap_bytes(), MASK_BYTES);
    Ok(())
}

#[test]
fn ten_thousand_floors_compare_scan_and_index() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let db = Connection::open(dir.path().join("search.sqlite3"))?;
    prepare(&db)?;
    let total = 10000;
    {
        let tx = db.unchecked_transaction()?;
        let mut put = tx.prepare("INSERT INTO messages VALUES(?1,?2)")?;
        for i in 1..=total {
            let mut content = format!("T{i:05} ");
            if i == 123 {
                content.push_str("雪原密约 PAGE16-OK ");
            }
            let mut state = i as u32;
            for _ in 0..500 {
                state = state.wrapping_mul(1664525).wrapping_add(1013904223);
                content.push(char::from_u32(0x4e00 + (state >> 20)).unwrap());
            }
            let role = if i % 2 == 1 { "user" } else { "assistant" };
            put.execute(params![
                i as i64,
                json!({"id":i,"role":role,"content":content}).to_string()
            ])?;
        }
        drop(put);
        tx.commit()?;
    }
    let tx = db.unchecked_transaction()?;
    let current = version(&tx)?;
    let mut search = Search::default();
    let needle = "雪原密约";
    let start = Instant::now();
    assert_eq!(
        search.find(&tx, total, &current, needle, None, true)?,
        Some(122)
    );
    let cold = start.elapsed();
    let mut linear = vec![];
    let mut indexed = vec![];
    for _ in 0..9 {
        let start = Instant::now();
        assert_eq!(scan(&tx, total, 0..total, true, needle)?, Some(122));
        linear.push(start.elapsed());
        let start = Instant::now();
        assert_eq!(
            search.find(&tx, total, &current, needle, None, true)?,
            Some(122)
        );
        indexed.push(start.elapsed());
    }
    linear.sort_unstable();
    indexed.sort_unstable();
    let bytes = search.bitmap_bytes();
    assert_eq!(bytes, 156 * 8192 * 8);
    println!("search 10000x500 backward to 123: first {:?}, median of 9 scan {:?}, indexed {:?}, mask bytes {bytes}",cold,linear[4],indexed[4]);
    // 改换关键词命中位置不变，且不需要将查询文本保留在索引里。
    assert_eq!(
        search.find(&tx, total, &current, "page16-ok", None, true)?,
        Some(122)
    );
    Ok(())
}
