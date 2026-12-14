use super::*;

fn fixture(dir: &Path, count: i64) -> Result<Database> {
    let mut db = Database::open(dir)?;
    seed(&mut db);
    db.conn.execute("DELETE FROM messages", [])?;
    db.conn.execute(
        "WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<?1)
         INSERT INTO messages SELECT i*3,json_object('id',i*3,'role',CASE WHEN i%2=1 THEN 'user' ELSE 'assistant' END,
            'content','记录 '||i,'think','隐藏内容','images',json_array('attachment')) FROM seq",
        [count + 1],
    )?;
    Ok(db)
}

fn open(count: i64) -> Value {
    json!({"op":"agentHistoryOpen","anchorId":count*3+3,"length":count,"lastId":count*3})
}

fn page(s: &Value, start: usize, limit: usize) -> Value {
    json!({"op":"agentHistoryPage","session":s["session"],"start":start,"limit":limit})
}

#[test]
fn agent_reads_only_requested_text_across_ten_thousand_floors() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = fixture(dir.path(), 10000)?;
    db.conn.execute(
        "UPDATE messages SET body=json_set(body,'$.raw','正则前文本') WHERE id=369",
        [],
    )?;
    let info = run(&mut db, open(10000))?;
    assert_eq!(info["digest"].as_str().unwrap().len(), 64);
    let hit = run(&mut db, page(&info, 122, 1))?;
    assert_eq!(hit, json!([{"id":369,"role":"user","raw":"正则前文本"}]));
    assert!(run(&mut db, page(&info, 0, 97)).is_err());
    assert!(run(&mut db, page(&info, 10000, 1)).is_err());
    let mut seen = 0;
    let mut peak = 0;
    while seen < 10000 {
        let body = run(&mut db, page(&info, seen, 96))?;
        let text = body.to_string();
        assert!(!text.contains("attachment") && !text.contains("隐藏内容"));
        peak = peak.max(text.len());
        for row in body.as_array().unwrap() {
            seen += 1;
            assert_eq!(row["id"], seen * 3);
        }
    }
    assert_eq!(seen, 10000);
    assert_eq!(
        run(&mut db, page(&info, 9999, 96))?
            .as_array()
            .unwrap()
            .len(),
        1
    );
    eprintln!(
        "Agent index 10000 rows: open={} bytes, read one={} bytes, max page={} bytes",
        info.to_string().len(),
        hit.to_string().len(),
        peak
    );
    Ok(())
}

#[test]
fn agent_receipt_survives_preview_and_restart_but_rejects_edited_prefix() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = fixture(dir.path(), 20)?;
    let info = run(&mut db, open(20))?;
    let mut reconnect = open(20);
    reconnect["digest"] = info["digest"].clone();
    let first = run(&mut db, page(&info, 0, 10))?;
    run(
        &mut db,
        json!({"op":"messagesPatch","put":[{"id":66,"role":"assistant","content":"流式预览"}],"remove":[]}),
    )?;
    assert_eq!(run(&mut db, page(&info, 0, 10))?, first);
    let mut old = open(20);
    old["expected"] = json!("expired");
    assert!(run(&mut db, old).is_err());
    db.conn
        .execute_batch("BEGIN; DELETE FROM messages WHERE id=3; ROLLBACK;")?;
    assert_eq!(run(&mut db, page(&info, 0, 10))?, first);
    drop(db);
    let mut db = Database::open(dir.path())?;
    assert!(run(&mut db, page(&info, 0, 10)).is_err());
    let active = run(&mut db, reconnect.clone())?;
    assert_ne!(info["session"], active["session"]);
    assert_eq!(run(&mut db, page(&active, 0, 10))?, first);
    db.conn.execute(
        "UPDATE messages SET body=json_set(body,'$.content','改写') WHERE id=3",
        [],
    )?;
    assert!(run(&mut db, page(&active, 0, 10)).is_err());
    assert!(run(&mut db, reconnect).is_err());
    let new = run(&mut db, open(20))?;
    assert_ne!(info["digest"], new["digest"]);
    Connection::open(&db.path)?.execute("DELETE FROM messages WHERE id=6", [])?;
    assert!(run(&mut db, page(&new, 0, 5)).is_err());
    Ok(())
}

#[test]
fn agent_history_budget_never_truncates_a_single_large_floor() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = fixture(dir.path(), 4)?;
    let text = "章".repeat(360_000);
    db.conn.execute(
        "UPDATE messages SET body=json_set(body,'$.content',?1) WHERE id=6",
        [&text],
    )?;
    let info = run(&mut db, open(4))?;
    assert_eq!(
        run(&mut db, page(&info, 0, 4))?.as_array().unwrap().len(),
        1
    );
    let large = run(&mut db, page(&info, 1, 3))?;
    assert_eq!(large.as_array().unwrap().len(), 1);
    assert_eq!(large[0]["content"], text);
    assert_eq!(
        run(&mut db, page(&info, 2, 2))?.as_array().unwrap().len(),
        2
    );
    Ok(())
}
