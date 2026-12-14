use super::*;

#[test]
fn branch_edit_meta_preserves_packed_slot_and_undo() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let id = "branch_900";
    let mut original = slot(id);
    original["updatedAt"] = json!(123);
    original["branch"] = json!({"origin":"manual","parentMsgId":42,"note":"保留注释"});
    original["data"]["messages"] = json!([{"id":42,"images":[{"url":DATA}],"content":"原文"}]);
    original["data"]["undo"] =
        json!({"stores":{"drpg-player":"回退状态"},"messages":[{"id":50,"inputImages":[DATA]}]});
    run(&mut db, json!({"op":"slotPut","slot":original}))?;
    let packed = |db: &Database| -> rusqlite::Result<String> {
        db.conn.query_row(
            "SELECT json_extract(body,'$.data') FROM slots WHERE id=?1",
            [id],
            |r| r.get(0),
        )
    };
    let before = packed(&db)?;
    assert!(!before.contains(DATA) && !before.contains("回退状态"));
    let version = history::version(&db.conn)?;
    run(
        &mut db,
        json!({"op":"slotEditMeta","id":id,"name":"  新名字  ","pinned":true}),
    )?;
    let mut expected = original;
    expected["name"] = json!("新名字");
    expected["branch"]["pinned"] = json!(true);
    assert_eq!(run(&mut db, json!({"op":"slotGet","id":id}))?, expected);
    run(
        &mut db,
        json!({"op":"slotEditMeta","id":id,"name":"   ","updatedAt":456,"pinned":false}),
    )?;
    expected["updatedAt"] = json!(456);
    expected["branch"]["pinned"] = json!(false);
    assert_eq!(run(&mut db, json!({"op":"slotGet","id":id}))?, expected);
    assert_eq!(packed(&db)?, before);
    assert_eq!(history::version(&db.conn)?, version);
    expected.as_object_mut().unwrap().remove("data");
    let meta = run(&mut db, json!({"op":"slotMeta"}))?;
    assert_eq!(meta[0], expected);
    Ok(())
}

#[test]
fn branch_edit_meta_rejects_unknown_and_non_branch_targets() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    for edit in [
        json!({"op":"slotEditMeta","id":"missing","name":"缺失"}),
        json!({"op":"slotEditMeta","id":"first","pinned":true,"name":"禁止修改"}),
        json!({"op":"slotEditMeta","id":"first","name":"标题 lunhui-img:v1:00000000000000000000000000000000"}),
    ] {
        assert!(run(&mut db, edit).is_err());
    }
    assert_eq!(
        run(&mut db, json!({"op":"slotGet","id":"first"}))?,
        slot("first")
    );
    run(
        &mut db,
        json!({"op":"slotEditMeta","id":"first","updatedAt":567,"name":"新标题"}),
    )?;
    let meta = run(&mut db, json!({"op":"slotMeta"}))?;
    assert_eq!(meta[0]["name"], "新标题");
    assert_eq!(meta[0]["updatedAt"], 567);
    Ok(())
}

fn read(db: &mut Database, mut request: Value) -> Result<Value> {
    let version = history::version(&db.conn)?;
    request["op"] = json!("branchWindow");
    if request.get("expected").is_none() {
        request["expected"] = json!(version);
    }
    run(db, request)
}

#[test]
fn branch_turns_opening_boundaries_and_revisions() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    run(&mut db, json!({"op":"messagesReplace","messages":[]}))?;
    let empty = read(&mut db, json!({"limit":2,"parentId":1}))?;
    assert_eq!(empty["rows"], json!([]));
    for request in [
        json!({"limit":0}),
        json!({"limit":81}),
        json!({"limit":2,"end":1,"parentId":9}),
    ] {
        assert!(read(&mut db, request).is_err());
    }
    let hidden = format!("<THINK>{}</think><p>公开内容</p>", "不显示".repeat(1000));
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[
            {"id":3,"role":"system","content":"开场"},
            {"id":4,"role":"assistant","content":"开场二"},
            {"id":8,"role":"user","content":"> 引用\n行动【日志】","raw":"不显示"},
            {"id":13,"role":"assistant","content":"<击杀结算>不显示</击杀结算>"},
            {"id":18,"role":"assistant","content":hidden,"think":"不显示"},
            {"id":22,"role":"system","content":"不显示"},
            {"id":35,"role":"user","content":"未回复"},
            {"id":43,"role":"user","content":"新问题"},
            {"id":46,"role":"assistant","content":"<think>不显示"},
            {"id":50,"role":"user","content":"最后"}
        ]}),
    )?;
    let last = read(&mut db, json!({"limit":2}))?;
    assert_eq!(last["start"], 3);
    assert_eq!(last["total"], 5);
    assert_eq!(last["messageCount"], 10);
    assert_eq!(last["rows"][0]["text"], "");
    assert!(last["nextTipId"].is_null());
    let page = read(&mut db, json!({"limit":2,"parentId":34}))?;
    assert_eq!(page["start"], 1);
    assert_eq!(
        page["rows"][0],
        json!({
            "turn":1,"userMsgId":8,"tipMsgId":22,"userText":"行动","text":"公开内容"
        })
    );
    assert_eq!(page["rows"][1]["tipMsgId"], 35);
    assert_eq!(page["nextTipId"], 46);
    assert_eq!(page, read(&mut db, json!({"limit":2,"end":3}))?);
    let first = read(&mut db, json!({"limit":2,"parentId":-1}))?;
    assert_eq!(
        first["rows"],
        json!([{
            "turn":0,"userMsgId":-1,"tipMsgId":4,"userText":"","text":"开场"
        }])
    );
    assert_eq!(first["nextTipId"], 22);
    run(
        &mut db,
        json!({"op":"messagesPatch","put":[],"remove":[50]}),
    )?;
    assert!(read(&mut db, json!({"limit":2,"expected":last["version"]})).is_err());
    let updated = read(&mut db, json!({"limit":2}))?;
    assert_eq!(updated["total"], 4);
    assert_eq!(updated["rows"][1]["tipMsgId"], 46);
    Ok(())
}

#[test]
fn branch_window_ten_thousand_messages() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    db.conn.execute("DELETE FROM messages", [])?;
    db.conn.execute("WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<10000)
        INSERT INTO messages SELECT 3*i,json_object('id',3*i,'role',CASE WHEN i%2=1 THEN 'user' ELSE 'assistant' END,'content',?1) FROM seq",
        ["测试🌱".repeat(500)])?;
    let page = read(&mut db, json!({"limit":80}))?;
    assert_eq!(page["messageCount"], 10000);
    assert_eq!(page["total"], 5000);
    assert_eq!(page["start"], 4920);
    assert_eq!(page["rows"].as_array().unwrap().len(), 80);
    assert_eq!(page["rows"][0]["turn"], 4921);
    assert_eq!(page["rows"][79]["tipMsgId"], 30000);
    let bytes = page.to_string().len();
    eprintln!("branch IPC 10000 messages: 80 turns, {bytes} bytes");
    assert!(bytes < 50_000);
    let old = read(&mut db, json!({"limit":80,"parentId":6}))?;
    assert_eq!(old["rows"][0]["tipMsgId"], 6);
    assert_eq!(old["rows"].as_array().unwrap().len(), 40);
    assert_eq!(old["nextTipId"], 246);
    Ok(())
}
