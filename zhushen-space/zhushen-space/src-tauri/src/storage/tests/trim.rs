use super::*;

#[test]
fn successful_startup_forgets_old_page_indexes_and_agent_session() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[{"id":1,"role":"assistant","content":"开场"},
            {"id":2,"role":"user","content":"行动"}]}),
    )?;
    let version = history::version(&db.conn)?;
    let query = json!({"op":"messageWindow","limit":2,"query":"开场"});
    let tree = json!({"op":"branchWindow","limit":2,"expected":version});
    let open = json!({"op":"agentHistoryOpen","length":1,"anchorId":2,"lastId":1});
    let first = run(&mut db, query.clone())?;
    let branches = run(&mut db, tree.clone())?;
    let session = run(&mut db, open.clone())?;
    let page = json!({"op":"agentHistoryPage","session":session["session"],"start":0,"limit":1});
    let info = run(&mut db, json!({"op":"info"}))?;
    assert!(db.search.bitmap_bytes() > 0 && db.counts.is_some() && db.branch_index.is_some());
    assert_eq!(run(&mut db, page.clone())?[0]["id"], 1);

    let startup = json!({"op":"info","startup":true});
    // 模拟查询启动状态时出错，仍应可继续当前会话。
    db.conn
        .execute_batch("CREATE TEMP VIEW slots AS SELECT * FROM missing_slots")?;
    assert!(run(&mut db, startup.clone()).is_err());
    db.conn.execute_batch("DROP VIEW temp.slots")?;
    assert_eq!(run(&mut db, page.clone())?[0]["id"], 1);
    assert_eq!(run(&mut db, startup)?, info);
    assert!(db.agent_history.is_none() && db.counts.is_none() && db.branch_index.is_none());
    assert_eq!(db.search.bitmap_bytes(), 0);
    assert!(run(&mut db, page.clone()).is_err());
    assert_eq!(history::version(&db.conn)?, version);
    assert_eq!(run(&mut db, query)?, first);
    assert_eq!(run(&mut db, tree)?, branches);
    let reopened = run(&mut db, open)?;
    assert_eq!(reopened["digest"], session["digest"]);
    assert_ne!(reopened["session"], session["session"]);
    assert!(run(&mut db, page).is_err());
    Ok(())
}

#[test]
fn trim_releases_ten_thousand_floor_indexes_and_rebuilds_on_demand() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    db.conn.execute_batch(
        "DELETE FROM messages;
         WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<10000)
         INSERT INTO messages SELECT i,json_object('id',i,'role',
             CASE WHEN i%2=1 THEN 'user' ELSE 'assistant' END,'content','记录 '||i) FROM seq;",
    )?;
    let version = history::version(&db.conn)?;
    let query = json!({"op":"messageWindow","limit":2,"query":"记录 9999"});
    let tree = json!({"op":"branchWindow","limit":3,"expected":version});
    let first = run(&mut db, query.clone())?;
    let branches = run(&mut db, tree.clone())?;
    let bytes = db.search.bitmap_bytes();
    assert!(bytes > 0 && db.counts.is_some() && db.branch_index.is_some());
    assert_eq!(first["match"], 9998);
    assert_eq!(first["userCount"], 5000);
    for _ in 0..2 {
        assert_eq!(run(&mut db, json!({"op":"trimCaches"}))?, Value::Null);
        assert_eq!(db.search.bitmap_bytes(), 0);
        assert!(db.counts.is_none() && db.branch_index.is_none());
        assert_eq!(history::version(&db.conn)?, version);
    }
    assert_eq!(run(&mut db, tree)?, branches);
    assert_eq!(db.search.bitmap_bytes(), 0);
    assert_eq!(run(&mut db, query.clone())?, first);
    assert_eq!(db.search.bitmap_bytes(), bytes);
    println!("trim 10000 rows: search bitmap {bytes} bytes -> 0 -> {bytes}");
    run(&mut db, json!({"op":"trimCaches"}))?;
    run(
        &mut db,
        json!({"op":"messageEdit","expected":version,"id":9999,"content":"新结局"}),
    )?;
    assert!(run(&mut db, query)?["match"].is_null());
    Ok(())
}

#[test]
fn trim_preserves_cursors_history_image_handles_and_restore_tokens() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let mut messages: Vec<_> = (1..=129)
        .map(|i| json!({"id":i,"role":"user","content":"测试"}))
        .collect();
    messages[0]["inputImages"] = json!([DATA]);
    run(&mut db, json!({"op":"messagesReplace","messages":messages}))?;
    let version = history::version(&db.conn)?;
    run(
        &mut db,
        json!({"op":"slotPutLive","expected":version,"embedUndo":false,
        "slot":{"id":"sample","data":{"messages":[],"stores":{"drpg-misc":"测试存档"}}}}),
    )?;
    let restore = run(&mut db, json!({"op":"slotRestoreHead","id":"sample"}))?;
    let agent = run(
        &mut db,
        json!({"op":"agentHistoryOpen","length":128,"anchorId":129,"lastId":128}),
    )?;
    let page = run(&mut db, json!({"op":"messages","deferImages":true}))?;
    assert!(!page["next"].is_null());
    let token = &page["rows"][0]["inputImages"][0];
    let changes = db.conn.total_changes();
    run(&mut db, json!({"op":"trimCaches"}))?;
    assert_eq!(db.conn.total_changes(), changes);
    let next = run(&mut db, json!({"op":"messages","cursor":page["next"]}))?;
    assert_eq!(next["rows"], json!([messages[128]]));
    assert_eq!(
        run(&mut db, json!({"op":"storyImage","token":token}))?,
        DATA
    );
    let result = run(
        &mut db,
        json!({"op":"agentHistoryPage","session":agent["session"],"start":127,"limit":1}),
    )?;
    assert_eq!(result[0]["id"], 128);
    run(
        &mut db,
        json!({"op":"restoreSlot","id":"sample","token":restore["token"],
        "expected":version,"changes":restore["stores"]}),
    )?;
    assert_eq!(
        run(&mut db, json!({"op":"states"}))?["drpg-misc"],
        "测试存档"
    );
    Ok(())
}

#[test]
fn trim_skips_open_migration_without_finishing_it() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    run(&mut db, json!({"op":"migrationBegin"}))?;
    run(
        &mut db,
        json!({"op":"migrationSlot","slot":slot("pending")}),
    )?;
    run(&mut db, json!({"op":"trimCaches"}))?;
    assert!(!db.conn.is_autocommit());
    run(&mut db, json!({"op":"migrationRollback"}))?;
    assert_eq!(run(&mut db, json!({"op":"info"}))?["slots"], 0);
    Ok(())
}
