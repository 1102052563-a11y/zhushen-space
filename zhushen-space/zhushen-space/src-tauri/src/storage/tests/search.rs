use super::*;

// 显示楼号由顺序决定。刻意跨过零，并在相邻主键间留出插入空间。
fn timeline(db: &mut Database) -> Result<Vec<Value>> {
    seed(db);
    let rows: Vec<_> = (0..2051)
        .map(|i| {
            let text = match i {
                0 | 95 | 96 | 127 | 128 | 1024 | 2050 => "晨雾·灯塔",
                513 => "İSTANBUL ΚΟΣ ÁbC 𐐀",
                1023 => "雨🌌雪 👩‍🚀 换行\n下一行",
                1545 => "引号\" *%_ [a-z] OR NOT - + ( )",
                2049 => "红橙黄 橙黄绿 黄绿蓝",
                _ => "旅行记录",
            };
            json!({"id": i * 17 - 13000, "role": "assistant", "content": format!("{i} {text}"),
                "raw": "未展示原文", "think": "隐藏思路"})
        })
        .collect();
    run(db, json!({"op":"messagesReplace", "messages":rows}))?;
    Ok(rows)
}

// 独立基准先找出全部匹配楼，再选择严格位于游标前/后的最近一楼，越界则绕回。
fn check(
    db: &mut Database,
    rows: &[Value],
    query: &str,
    from: Option<usize>,
    backward: bool,
) -> Result<Value> {
    let needle = query.trim().to_lowercase();
    let hits: Vec<_> = rows
        .iter()
        .enumerate()
        .filter(|(_, row)| {
            !needle.is_empty()
                && row["content"]
                    .as_str()
                    .unwrap()
                    .to_lowercase()
                    .contains(&needle)
        })
        .map(|(i, _)| i)
        .collect();
    let cursor = from.filter(|&i| i < rows.len());
    let found = if backward {
        hits.iter()
            .rev()
            .find(|&&i| cursor.is_none_or(|n| i < n))
            .or(hits.last())
    } else {
        hits.iter()
            .find(|&&i| cursor.is_none_or(|n| i > n))
            .or(hits.first())
    }
    .copied();
    let page = run(
        db,
        json!({"op":"messageWindow", "limit":3, "query":query,
            "from":from, "backward":backward, "countUsers":false}),
    )?;
    assert_eq!(
        page.get("match"),
        Some(&json!(found)),
        "query={query:?}, from={from:?}, backward={backward}"
    );
    assert_eq!(page["total"], rows.len());
    assert_eq!(page["start"], found.unwrap_or(0));
    let expected = found.map_or(&rows[..0], |i| &rows[i..(i + 3).min(rows.len())]);
    assert_eq!(page["rows"], json!(expected));
    Ok(page["version"].clone())
}

#[test]
fn search_matches_literal_reference_across_sparse_history() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    let rows = timeline(&mut db)?;
    for backward in [false, true] {
        for start in [
            None,
            Some(0),
            Some(95),
            Some(96),
            Some(127),
            Some(128),
            Some(1024),
            Some(2050),
            Some(2051),
        ] {
            check(&mut db, &rows, "灯塔", start, backward)?;
        }
        for query in [
            "晨",
            " 雾·灯 ",
            "🌌",
            "雨🌌雪",
            "👩‍🚀",
            "行\n下一",
            "i\u{307}stanbul",
            "ΚΟΣ",
            " áBC ",
            "𐐨",
            "引号\"",
            "*%_",
            "[a-z]",
            "OR NOT",
            "- + ( )",
            "红橙黄绿蓝",
            "红橙黄",
            "未展示原文",
            "隐藏思路",
            "assistant",
            "   ",
            "未知地点",
        ] {
            check(&mut db, &rows, query, Some(1023), backward)?;
        }
    }
    Ok(())
}

#[test]
fn search_follows_edits_inserts_deletes_and_same_key_replacement() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    let mut rows = timeline(&mut db)?;
    let mut version = check(&mut db, &rows, "未曾出现", None, false)?;
    let last = rows.len() - 1;
    for (i, text) in [(0, "改写开头"), (last, "改写结尾")] {
        run(
            &mut db,
            json!({"op":"messageEdit", "id":rows[i]["id"],
            "expected":version, "content":text}),
        )?;
        rows[i]["content"] = json!(text);
        rows[i].as_object_mut().unwrap().remove("raw");
        version = check(&mut db, &rows, text, None, false)?;
        check(&mut db, &rows, "晨雾", None, i == last)?;
    }
    let first = json!({"id":-20000, "role":"user", "content":"新序章"});
    let tail = json!({"id":30000, "role":"assistant", "content":"新尾声"});
    run(
        &mut db,
        json!({"op":"messagesPatch","put":[first,tail],"remove":[]}),
    )?;
    rows.insert(0, first);
    rows.push(tail);
    check(&mut db, &rows, "新序章", None, true)?;
    check(&mut db, &rows, "新尾声", None, false)?;
    check(&mut db, &rows, "雨🌌雪", None, false)?;
    run(
        &mut db,
        json!({"op":"messagesPatch","put":[],"remove":[-20000,30000]}),
    )?;
    rows.remove(0);
    rows.pop();
    check(&mut db, &rows, "新", None, false)?;
    check(&mut db, &rows, "雨🌌雪", None, true)?;
    // 同样的主键、数量和首尾，只有正文发生变化。
    rows[1023]["content"] = json!("另一条时间线");
    run(&mut db, json!({"op":"messagesReplace", "messages":rows}))?;
    check(&mut db, &rows, "雨🌌雪", None, false)?;
    check(&mut db, &rows, "另一条时间线", None, true)?;
    Ok(())
}

#[test]
fn search_distinguishes_rollback_from_external_commit() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    let mut rows = timeline(&mut db)?;
    let version = check(&mut db, &rows, "外部改写", None, true)?;
    let id = rows[513]["id"].as_i64().unwrap();
    {
        let tx = db.conn.transaction()?;
        tx.execute("DELETE FROM messages WHERE id=?1", [id])?;
        tx.rollback()?;
    }
    assert_eq!(check(&mut db, &rows, "Ábc", None, false)?, version);
    let other = Connection::open(&db.path)?;
    rows[513]["content"] = json!("外部改写");
    other.execute(
        "UPDATE messages SET body=?1 WHERE id=?2",
        params![rows[513].to_string(), id],
    )?;
    assert!(run(
        &mut db,
        json!({"op":"messageWindow","limit":1,"query":"Ábc","expected":version})
    )
    .is_err());
    assert_ne!(check(&mut db, &rows, "外部改写", None, true)?, version);
    check(&mut db, &rows, "Ábc", None, false)?;
    Ok(())
}
