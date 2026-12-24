use super::*;
mod load;

fn save(db: &mut Database, id: &str, embed_undo: bool) -> Result<Value> {
    Ok(
        json!({"op":"slotPutLive", "expected":history::version(&db.conn)?,
        "embedUndo":embed_undo, "slot":{"id":id,"tipMsgId":999, "preview":{"turn":0},
            "data":{"stores":{"drpg-misc":"加密状态"},"messages":[]}}}),
    )
}

fn head(db: &mut Database) -> Result<Value> {
    run(db, json!({"op":"slotUndoHead"}))
}

fn restore(db: &mut Database) -> Result<Value> {
    Ok(
        json!({"op":"restoreUndo","expected":history::version(&db.conn)?,
        "changes":{"drpg-misc":"已回退"},"token":head(db)?["token"]}),
    )
}

#[test]
fn turn_point_round_trips_metadata_but_restore_applies_only_explicit_changes() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let rows = run(&mut db, json!({"op":"messages"}))?["rows"].clone();
    let marker = r#"{"before":1,"id":"branch-7","missing":["drpg-items","drpg-ledger"]}"#;
    // 前端 compressWithMark('{"state":{"npcs":{}},"version":0}') 的实际结果，含末尾空格。
    let compressed = concat!(
        "LZ\u{1be1}\u{853}\u{407c}\u{881}\u{551}\u{d9}\u{203d}",
        "\u{402e}\u{339}\u{4900}\u{c03}\u{4088}\u{2026}\u{75a0}",
        "\u{13b8}\u{14c}\u{3fb}\u{1460}\u{32e}\u{2020}\u{20}"
    );
    let stores = json!({
        "__turnPointV1": marker, "drpg-npc": compressed, "drpg-misc": "回退点原值"
    });
    let mut undo = save(&mut db, UNDO, false)?;
    undo["slot"]["data"]["stores"] = stores.clone();
    run(&mut db, undo)?;
    let header = head(&mut db)?;
    assert_eq!(header["stores"], stores);
    assert_eq!(header["hasChat"], true);
    assert!(header.get("messages").is_none());

    run(
        &mut db,
        json!({"op":"messagesPatch","put":[{"id":11,"role":"user"}],"remove":[]}),
    )?;
    run(
        &mut db,
        json!({"op":"statePatch","changes":{
            "drpg-items":"首次取得", "drpg-ledger":"未指定删除", "drpg-npc":"本轮更新"
        }}),
    )?;
    // missing 由前端解析。只显式删除物品，未列入 changes 的账本应保留。
    let request = json!({
        "op":"restoreUndo","expected":history::version(&db.conn)?,"token":header["token"],
        "changes":{"drpg-items":null,"drpg-npc":header["stores"]["drpg-npc"],"drpg-misc":"合并后"}
    });
    run(&mut db, request)?;
    let states = run(&mut db, json!({"op":"states"}))?;
    assert!(states.get("__turnPointV1").is_none());
    assert!(states.get("drpg-items").is_none());
    assert_eq!(states["drpg-ledger"], "未指定删除");
    assert_eq!(states["drpg-npc"], compressed);
    assert_eq!(states["drpg-misc"], "合并后");
    assert_eq!(run(&mut db, json!({"op":"messages"}))?["rows"], rows);
    assert_eq!(head(&mut db)?, header);
    Ok(())
}

#[test]
fn packing_and_embedding_preserve_images_and_skip_pending_drafts() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    assert!(head(&mut db)?.is_null());
    let first = json!({"id":5,"role":"user","inputImages":[DATA],"content":"原文\n第二行"});
    let last = json!({"id":8,"role":"assistant","images":[{"url":DATA}],"content":"配图"});
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[last,first,
        {"id":10,"role":"assistant","narrativeDraft":"pending","content":"未结算"}]}),
    )?;
    let undo = save(&mut db, UNDO, false)?;
    assert_eq!(run(&mut db, undo)?, UNDO);
    let header = head(&mut db)?;
    assert_eq!(header["stores"]["drpg-misc"], "加密状态");
    assert_eq!(header["legacy"], false);
    assert_eq!(header["hasChat"], true);
    assert!(header.get("messages").is_none());
    run(
        &mut db,
        json!({"op":"messagesPatch","put":[{"id":11,"role":"user"}],"remove":[]}),
    )?;
    let id = "含\"引号";
    let mut manual = save(&mut db, id, true)?;
    manual["slot"]["preview"]["turn"] = json!(31);
    manual["slot"]["data"]["images"] = json!({"player":DATA});
    manual["slot"]["data"]["narrativeArchive"] = json!([{"text":"归档"}]);
    manual["slot"]["data"]["\"字段"] = json!({"\":":"换行\n测试"});
    assert_eq!(run(&mut db, manual.clone())?, id);
    let raw: String = db
        .conn
        .query_row("SELECT body FROM slots WHERE id=?1", [id], |r| r.get(0))?;
    for unprotected in [DATA, "加密状态", "未结算", "lunhui-img:"] {
        assert!(!raw.contains(unprotected));
    }
    let backup = run(&mut db, json!({"op":"slotGet","id":id}))?;
    let back = run(&mut db, json!({"op":"slotGet","id":UNDO}))?;
    assert_eq!(back["tipMsgId"], 8);
    assert_eq!(back["preview"]["turn"], 1);
    assert_eq!(back["data"]["messages"], json!([first, last]));
    manual["slot"]["data"]["undo"] = back["data"].clone();
    manual["slot"]["data"]["messages"] = json!([first,last,{"id":11,"role":"user"}]);
    manual["slot"]["tipMsgId"] = json!(11);
    assert_eq!(backup, manual["slot"]);
    let action = restore(&mut db)?;
    run(&mut db, action)?;
    assert_eq!(
        run(&mut db, json!({"op":"messages"}))?["rows"],
        json!([first, last])
    );
    assert_eq!(head(&mut db)?, header);
    assert_eq!(run(&mut db, json!({"op":"states"}))?["drpg-misc"], "已回退");
    Ok(())
}

#[test]
fn refuses_stale_writes_partial_payloads_empty_or_legacy_rollbacks() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let stale = save(&mut db, UNDO, false)?;
    run(&mut db, json!({"op":"messagesReplace","messages":[]}))?;
    assert!(run(&mut db, stale).is_err());
    let mut live = save(&mut db, UNDO, false)?;
    live["slot"]["data"]["undo"] = json!({"stores":{}});
    assert!(run(&mut db, live).is_err());
    let mut live = save(&mut db, UNDO, false)?;
    live["slot"]["data"]["messages"] = json!([{"id":1}]);
    assert!(run(&mut db, live).is_err());
    let live = save(&mut db, UNDO, true)?;
    assert!(run(&mut db, live).is_err());
    assert!(head(&mut db)?.is_null());
    let live = save(&mut db, UNDO, false)?;
    run(&mut db, live)?;
    assert_eq!(head(&mut db)?["hasChat"], false);
    let live = save(&mut db, "test", true)?;
    run(&mut db, live)?;
    let stored = run(&mut db, json!({"op":"slotGet","id":"test"}))?;
    assert!(stored["data"].get("undo").is_none());
    assert!(stored.get("tipMsgId").is_none());
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[{"id":2}]}),
    )?;
    let action = restore(&mut db)?;
    assert!(run(&mut db, action).is_err());
    let mut old = slot(UNDO);
    old["data"]["messages"] = json!([{"id":1}]);
    run(&mut db, json!({"op":"slotPut","slot":old}))?;
    assert_eq!(head(&mut db)?["legacy"], true);
    let action = restore(&mut db)?;
    assert!(run(&mut db, action).is_err());
    assert_eq!(
        run(&mut db, json!({"op":"messages"}))?["rows"],
        json!([{"id":2}])
    );
    Ok(())
}

#[test]
fn restore_checks_slot_and_timeline_and_rolls_back_all_tables_on_bad_row() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let live = save(&mut db, UNDO, false)?;
    run(&mut db, live)?;
    let stale = restore(&mut db)?;
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[{"id":42}]}),
    )?;
    assert!(run(&mut db, stale).is_err());
    let stale = restore(&mut db)?;
    run(
        &mut db,
        json!({"op":"slotPut","slot":{"id":UNDO,
        "data":{"stores":{},"messages":[{"id":1},{"id":1}]}}}),
    )?;
    let mut check = restore(&mut db)?;
    assert_ne!(check["token"], stale["token"]);
    db.conn
        .execute_batch("INSERT INTO narrative_checkpoint VALUES(1,x'00',x'00');")?;
    let checkpoint_count = |db: &Database| -> rusqlite::Result<i32> {
        db.conn
            .query_row("SELECT count(*) FROM narrative_checkpoint", [], |r| {
                r.get(0)
            })
    };
    assert!(run(&mut db, stale)
        .unwrap_err()
        .to_string()
        .contains("已更新"));
    assert!(run(&mut db, check.clone()).is_err());
    assert_eq!(checkpoint_count(&db)?, 1);
    assert_eq!(history::version(&db.conn)?, check["expected"]);
    assert_eq!(
        run(&mut db, json!({"op":"messages"}))?["rows"],
        json!([{"id":42}])
    );
    assert_eq!(
        run(&mut db, json!({"op":"states"}))?["drpg-misc"],
        "压缩串🌌"
    );
    run(
        &mut db,
        json!({"op":"slotPut","slot":{"id":UNDO,
        "data":{"stores":{},"messages":[{"id":1}]}}}),
    )?;
    check["token"] = head(&mut db)?["token"].clone();
    run(&mut db, check)?;
    assert_eq!(checkpoint_count(&db)?, 0);
    Ok(())
}

#[test]
fn damaged_undo_cannot_poison_a_previous_save() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let live = save(&mut db, UNDO, false)?;
    run(&mut db, live)?;
    db.conn.execute(
        "UPDATE slots SET body=json_set(body,'$.data.stores','dpapi:v1:AAAA') WHERE id=?1",
        [UNDO],
    )?;
    assert!(head(&mut db).is_err());
    let manual = save(&mut db, "first", true)?;
    assert!(run(&mut db, manual).is_err());
    assert_eq!(
        run(&mut db, json!({"op":"slotGet","id":"first"}))?,
        slot("first")
    );
    Ok(())
}

#[test]
fn ten_thousand_rows_stay_native_for_save_and_restore() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    db.conn.execute("DELETE FROM messages", [])?;
    db.conn.execute("WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<10000)
        INSERT INTO messages SELECT i,json_object('id',i,'role',CASE WHEN i%2=0 THEN 'user' ELSE 'assistant' END,'content',?1) FROM seq",
        ["旅行记录。".repeat(100)])?;
    let live = save(&mut db, UNDO, false)?;
    let save_bytes = live.to_string().len();
    let start = std::time::Instant::now();
    let saved = run(&mut db, live)?;
    let elapsed = start.elapsed();
    let (body_bytes, turn): (i64, i64) = db.conn.query_row(
        "SELECT length(CAST(body AS BLOB)),json_extract(meta,'$.preview.turn') FROM slots WHERE id=?1",
        [UNDO],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    assert_eq!(turn, 5000);
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[{"id":13}]}),
    )?;
    let start = std::time::Instant::now();
    let request = json!({"op":"slotUndoHead"});
    let response = run(&mut db, request.clone())?;
    let action = json!({"op":"restoreUndo","expected":history::version(&db.conn)?,
        "changes":{"drpg-misc":"已回退"},"token":response["token"]});
    let mut bytes = save_bytes
        + saved.to_string().len()
        + request.to_string().len()
        + response.to_string().len()
        + action.to_string().len();
    bytes += run(&mut db, action)?.to_string().len();
    eprintln!("10000 rows slot body={body_bytes} bytes; save + undo round trips={bytes} bytes; native save={elapsed:?}, undo={:?}",start.elapsed());
    assert!(body_bytes > 15_000_000);
    assert!(bytes < 1024);
    let (count, first, last): (i64, i64, i64) =
        db.conn
            .query_row("SELECT count(*),min(id),max(id) FROM messages", [], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })?;
    assert_eq!((count, first, last), (10000, 1, 10000));
    Ok(())
}
