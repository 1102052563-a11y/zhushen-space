use super::*;

#[test]
fn edit_meta_preserves_packed_slot_and_undo() -> Result<()> {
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
        json!({"op":"slotEditMeta","id":id,"name":"  新名字  "}),
    )?;
    let mut expected = original;
    expected["name"] = json!("新名字");
    assert_eq!(run(&mut db, json!({"op":"slotGet","id":id}))?, expected);
    run(
        &mut db,
        json!({"op":"slotEditMeta","id":id,"name":"   ","updatedAt":456}),
    )?;
    expected["updatedAt"] = json!(456);
    assert_eq!(run(&mut db, json!({"op":"slotGet","id":id}))?, expected);
    assert_eq!(packed(&db)?, before);
    assert_eq!(history::version(&db.conn)?, version);
    expected.as_object_mut().unwrap().remove("data");
    let meta = run(&mut db, json!({"op":"slotMeta"}))?;
    assert_eq!(meta[0], expected);
    Ok(())
}

#[test]
fn edit_meta_rejects_missing_slots_and_embedded_images() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    for edit in [
        json!({"op":"slotEditMeta","id":"missing","name":"缺失"}),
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
