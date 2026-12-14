use super::*;

fn read(db: &mut Database, mut args: Value) -> Result<Value> {
    args["op"] = json!("messageWindow");
    if args.get("limit").is_none() {
        args["limit"] = json!(2);
    }
    run(db, args)
}

#[test]
fn window_ranges_use_ordinals_and_both_directions() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    assert!(read(&mut db, json!({})).is_err());
    seed(&mut db);
    db.run(Request::MessagesReplace { messages: vec![] })?;
    for req in [
        json!({}),
        json!({"start":0}),
        json!({"end":3}),
        json!({"query":"文字"}),
    ] {
        let empty = read(&mut db, req)?;
        assert_eq!(empty["rows"], json!([]));
        assert_eq!(empty["start"], 0);
        assert_eq!(empty["total"], 0);
        assert_eq!(empty["userCount"], 0);
    }
    for req in [
        json!({"limit":0}),
        json!({"limit":129}),
        json!({"start":-1}),
        json!({"end":-1}),
        json!({"end":5,"start":2}),
        json!({"query":"A","id":2}),
    ] {
        assert!(read(&mut db, req).is_err());
    }
    let rows = json!([
        {"id":i64::MIN,"role":"system","content":"第一楼"},
        {"id":-42,"role":"user","content":"第二楼"},
        {"id":0,"role":"assistant","content":"第三楼"},
        {"id":1024,"role":"user","content":"第四楼"},
        {"id":i64::MAX,"role":"assistant","content":"第五楼"}
    ]);
    run(&mut db, json!({"op":"messagesReplace","messages":rows}))?;
    let latest = read(&mut db, json!({}))?;
    assert_eq!(latest["total"], 5);
    assert_eq!(latest["userCount"], 2);
    assert_eq!(latest["start"], 3);
    assert_eq!(latest["rows"], json!([rows[3], rows[4]]));
    let v = &latest["version"];
    let first = read(&mut db, json!({"end":3,"expected":v}))?;
    assert_eq!(first["start"], 1);
    assert_eq!(first["rows"], json!([rows[1], rows[2]]));
    assert!(first.get("userCount").is_none());
    assert_eq!(
        read(&mut db, json!({"start":3,"expected":v}))?["rows"],
        latest["rows"]
    );
    assert_eq!(read(&mut db, json!({"end":1}))?["rows"], json!([rows[0]]));
    assert_eq!(read(&mut db, json!({"end":0}))?["rows"], json!([]));
    assert_eq!(read(&mut db, json!({"start":77}))?["start"], 5);
    assert_eq!(read(&mut db, json!({"start":5}))?["rows"], json!([]));
    assert_eq!(read(&mut db, json!({"id":0}))?["match"], 2);
    assert_eq!(
        read(&mut db, json!({"id":i64::MAX}))?["rows"],
        json!([rows[4]])
    );
    let miss = read(&mut db, json!({"id":-41}))?;
    assert_eq!(miss.get("match"), Some(&Value::Null));
    assert_eq!(miss["rows"], json!([]));
    Ok(())
}

#[test]
fn window_search_wraps_both_directions_and_excludes_private_fields() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[
            {"id":-20,"content":"早安 Ábc"},
            {"id":9,"content":"回程","raw":"唯一词","think":"隐藏"},
            {"id":13,"content":"早安 ábC"},
            {"id":24,"content":"%_尾声"}
        ]}),
    )?;
    for (q, from, backward, expected) in [
        ("早安", None, false, Some(0)),
        ("早安", None, true, Some(2)),
        (" ÁBC ", Some(0), false, Some(2)),
        ("ÁbC", Some(0), true, Some(2)),
        ("áBc", Some(3), false, Some(0)),
        ("áBC", Some(2), true, Some(0)),
        ("回程", Some(1), true, Some(1)),
        ("%_", Some(3), false, Some(3)),
        ("唯一词", None, false, None),
        ("隐藏", Some(2), true, None),
        (" ", None, true, None),
    ] {
        let page = read(&mut db, json!({"query":q,"from":from,"backward":backward}))?;
        assert_eq!(page.get("match"), Some(&json!(expected)));
        if let Some(i) = expected {
            assert_eq!(page["start"], i);
            assert!(page["rows"][0]["content"]
                .as_str()
                .unwrap()
                .to_lowercase()
                .contains(&q.trim().to_lowercase()));
        } else {
            assert_eq!(page["rows"], json!([]));
        }
    }
    Ok(())
}

#[test]
fn window_version_tracks_message_commits_and_external_writes() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let v = read(&mut db, json!({}))?["version"].clone();
    let next = json!({"start":1,"expected":v});
    run(
        &mut db,
        json!({"op":"statePatch","changes":{"drpg-misc":"更新"}}),
    )?;
    run(
        &mut db,
        json!({"op":"archiveAppend","entries":[{"content":"新档"}]}),
    )?;
    run(&mut db, json!({"op":"slotPut","slot":slot("second")}))?;
    assert!(run(
        &mut db,
        json!({"op":"messagesPatch","remove":[2],"put":[{}]})
    )
    .is_err());
    assert_eq!(read(&mut db, next.clone())?["version"], v);
    run(
        &mut db,
        json!({"op":"messagesPatch","remove":[],"put":[{"id":10,"content":"新文"}]}),
    )?;
    assert!(read(&mut db, next).is_err());
    for stmt in [
        "DELETE FROM messages WHERE id=2",
        "INSERT INTO messages VALUES(22,'{}')",
    ] {
        let prev = read(&mut db, json!({}))?;
        db.conn.execute(stmt, [])?;
        assert!(read(&mut db, json!({"expected":prev["version"]})).is_err());
    }
    let prev = read(&mut db, json!({}))?;
    let other = Connection::open(&db.path)?;
    other.execute("UPDATE messages SET body='{}' WHERE id=10", [])?;
    assert!(read(&mut db, json!({"expected":prev["version"]})).is_err());
    let prev = read(&mut db, json!({}))?;
    drop(db);
    let mut db = Database::open(dir.path())?;
    assert!(read(&mut db, json!({"expected":prev["version"]})).is_err());
    Ok(())
}

#[test]
fn window_retains_oversized_rows_and_uses_deferred_images() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let huge = "春".repeat(400_000);
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[
            {"id":1,"images":[{"url":DATA}],"inputImages":[DATA]},
            {"id":2,"content":huge},
            {"id":3,"content":"末尾"}
        ]}),
    )?;
    let first = read(&mut db, json!({"start":0}))?;
    assert_eq!(first["rows"].as_array().unwrap().len(), 1);
    let token = &first["rows"][0]["inputImages"][0];
    assert_eq!(first["rows"][0]["images"][0]["url"], *token);
    assert!(token.as_str().unwrap().starts_with("lunhui-img:v1:"));
    assert_eq!(
        run(&mut db, json!({"op":"storyImage","token":token}))?,
        DATA
    );
    let tail = read(&mut db, json!({}))?;
    assert_eq!(tail["start"], 2);
    for args in [json!({"start":1}), json!({"end":2}), json!({"query":"春"})] {
        let mid = read(&mut db, args)?;
        assert_eq!(mid["start"], 1);
        assert_eq!(mid["rows"].as_array().unwrap().len(), 1);
        assert_eq!(mid["rows"][0]["content"], huge);
    }
    Ok(())
}

#[test]
fn window_ten_thousand_ipc_bytes() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let tx = db.conn.transaction()?;
    tx.execute("DELETE FROM messages", [])?;
    let content = "旅行记录。".repeat(100);
    {
        let mut insert = tx.prepare("INSERT INTO messages VALUES(?1,?2)")?;
        for i in 0..10_000 {
            let id = i * 3 + 1;
            let role = if i % 2 == 0 { "user" } else { "assistant" };
            insert.execute(params![
                id,
                json!({"id":id,"role":role,"content":content}).to_string()
            ])?;
        }
    }
    tx.commit()?;
    let mut cursor = None;
    let mut bytes = 0;
    let mut pages = 0;
    loop {
        let raw = db.run(Request::Messages {
            cursor,
            defer_images: true,
        })?;
        bytes += raw.len();
        pages += 1;
        let page: Value = serde_json::from_str(&raw)?;
        cursor = serde_json::from_value(page["next"].clone())?;
        if cursor.is_none() {
            break;
        }
    }
    for (size, users) in [(96, true), (96, false), (128, true)] {
        db.counts = None;
        let t = std::time::Instant::now();
        let raw = db.run(serde_json::from_value(
            json!({"op":"messageWindow","limit":size,"countUsers":users}),
        )?)?;
        let elapsed = t.elapsed();
        let latest: Value = serde_json::from_str(&raw)?;
        eprintln!("window IPC 10000 messages: full pages={pages} bytes={bytes}, tail rows={size} countUsers={users} bytes={} elapsed={elapsed:?}",raw.len());
        assert_eq!(latest["total"], 10000);
        assert_eq!(latest["start"], 10_000 - size);
        assert_eq!(latest["rows"][size - 1]["id"], 29998);
        if users {
            assert_eq!(latest["userCount"], 5000);
        } else {
            assert!(latest.get("userCount").is_none());
        }
        assert!(raw.len() * 70 < bytes);
    }
    Ok(())
}
