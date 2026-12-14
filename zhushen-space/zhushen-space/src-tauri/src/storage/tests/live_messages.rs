use super::*;

fn latest(db: &mut Database) -> Result<Value> {
    run(db, json!({"op":"messageWindow","limit":2}))
}

#[test]
fn tail_patch_chains_versions_and_keeps_unloaded_rows_and_image_receipts() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    db.conn.execute(
        "WITH RECURSIVE seq(i) AS (VALUES(11) UNION ALL SELECT i+1 FROM seq WHERE i<10008)
         INSERT INTO messages SELECT i, json_object('id', i, 'content', '历史') FROM seq",
        [],
    )?;
    let page = latest(&mut db)?;
    assert_eq!(page["total"], 10000);
    let req = json!({"op":"messagesPatchTail","expected":page["version"],"compactImages":true,
    "firstId":10007,"remove":[10008],"put":[
        {"id":10007,"content":"锚点更新"},
        {"id":10009,"role":"user","inputImages":[DATA]},
        {"id":10010,"role":"assistant","images":[{"url":DATA}]}
    ]});
    let reply = run(&mut db, req.clone())?;
    let token = &reply["receipts"][0][3];
    assert_eq!(
        reply["receipts"],
        json!([
            [10009, "inputImages", 0, token],
            [10010, "images", 0, token]
        ])
    );
    assert_eq!(
        run(&mut db, json!({"op":"storyImage","token":token}))?,
        DATA
    );
    assert_ne!(reply["version"], page["version"]);
    assert!(run(&mut db, req).is_err());
    let new = latest(&mut db)?;
    assert_eq!(new["version"], reply["version"]);
    assert_eq!(new["total"], 10001);
    assert_eq!(new["userCount"], 1);
    assert_eq!(new["rows"][0]["inputImages"][0], *token);
    let next = run(
        &mut db,
        json!({"op":"messagesPatchTail","expected":reply["version"],
        "firstId":10007,"remove":[],"put":[{"id":10011,"content":"下一回合"}]}),
    )?;
    assert!(next.get("receipts").is_none());
    let seek = run(
        &mut db,
        json!({"op":"messageWindow","expected":next["version"],"limit":3,"id":10006}),
    )?;
    assert_eq!(seek["rows"][0]["content"], "历史");
    assert_eq!(seek["rows"][1]["content"], "锚点更新");
    assert_eq!(seek["rows"][2]["id"], 10009);
    assert_eq!(
        db.conn
            .query_row("SELECT count(*) FROM messages WHERE id<10007", [], |r| r
                .get::<_, i64>(0))?,
        9998
    );
    Ok(())
}

#[test]
fn invalid_tail_patch_cannot_change_prefix_anchor_or_version() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    run(
        &mut db,
        json!({"op":"messagesPatch","put":[{"id":12}],"remove":[]}),
    )?;
    let page = latest(&mut db)?;
    let original = run(&mut db, json!({"op":"messages"}))?;
    for (first, remove, put) in [
        (9, json!([]), json!([{"id":12}])),
        (10, json!([2]), json!([])),
        (10, json!([10]), json!([{"id":10}])),
        (10, json!([12]), json!([{"id":2}])),
        (10, json!([12]), json!([{"id":9}])),
        (10, json!([12]), json!([{}])),
        (
            10,
            json!([12]),
            json!([{"id":10},{"id":15,"images":[{"url":"lunhui-img:v1:bad"}]}]),
        ),
    ] {
        assert!(run(&mut db,json!({"op":"messagesPatchTail","expected":page["version"],"firstId":first,"remove":remove,"put":put})).is_err());
        assert_eq!(latest(&mut db)?, page);
        assert_eq!(run(&mut db, json!({"op":"messages"}))?, original);
    }
    Ok(())
}

#[test]
fn edit_replaces_only_content_and_raw_with_exact_last_user_and_version() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let mut rows = json!([
        {"id":-21,"role":"user","raw":"隐","content":"旧","inputImages":[DATA]},
        {"id":9,"role":"assistant","raw":"隐","content":"旧","images":[{"url":DATA,"prompt":"保留"}],"nested":{"raw":"保留"}},
        {"id":34,"role":"user","content":"旧"},
        {"id":45,"role":"assistant","content":"旧"}
    ]);
    run(&mut db, json!({"op":"messagesReplace","messages":rows}))?;
    let mut version = latest(&mut db)?["version"].clone();
    for (i, id) in [-21, 9, 34, 45].into_iter().enumerate() {
        let content = format!("编辑 {id} \n {DATA} \u{0000} 🌌");
        let edit = json!({"op":"messageEdit","expected":version,"id":id,"content":content});
        let reply = run(&mut db, edit.clone())?;
        assert_eq!(reply["isLastUser"], id == 34);
        assert_ne!(version, reply["version"]);
        version = reply["version"].clone();
        assert!(run(&mut db, edit).is_err());
        rows[i].as_object_mut().unwrap().remove("raw");
        rows[i]["content"] = json!(content);
        assert_eq!(run(&mut db, json!({"op":"messages"}))?["rows"], rows);
        assert_eq!(latest(&mut db)?["version"], version);
    }
    for (id, content) in [
        (100, "缺失"),
        (9, "拼接 lunhui-img:v1:01234567890123456789012345678901"),
    ] {
        assert!(run(
            &mut db,
            json!({"op":"messageEdit","expected":version,"id":id,"content":content})
        )
        .is_err());
    }
    assert_eq!(latest(&mut db)?["version"], version);
    assert_eq!(run(&mut db, json!({"op":"messages"}))?["rows"], rows);
    Ok(())
}

#[test]
fn external_change_invalidates_both_live_writers() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let v = latest(&mut db)?["version"].clone();
    let other = Connection::open(&db.path)?;
    other.execute("DELETE FROM messages WHERE id=2", [])?;
    assert!(run(
        &mut db,
        json!({"op":"messageEdit","expected":v,"id":10,"content":"过时"})
    )
    .is_err());
    assert!(run(
        &mut db,
        json!({"op":"messagesPatchTail","expected":v,"firstId":10,"remove":[],"put":[{"id":10}]})
    )
    .is_err());
    let current = latest(&mut db)?;
    assert_eq!(current["total"], 1);
    assert_eq!(current["rows"][0]["content"], "正文");
    Ok(())
}
