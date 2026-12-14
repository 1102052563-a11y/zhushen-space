use super::*;
mod agent_history;
mod branch;
mod checkpoints;
mod live_messages;
mod live_slots;
mod narrative;
mod recovery;
mod search;
mod story;
mod trim;
mod window;

fn run(db: &mut Database, request: Value) -> Result<Value> {
    let req = serde_json::from_value(request)?;
    Ok(serde_json::from_str(&db.run(req)?)?)
}

fn slot(id: &str) -> Value {
    json!({"id":id,"name":"第一幕","preview":{"turn":7},"data":{"stores":{"drpg-npc":"数据"},"images":{"player":"图片"}}})
}

fn seed(db: &mut Database) {
    run(db, json!({"op":"migrationBegin"})).unwrap();
    run(db, json!({"op":"migrationSlot","slot":slot("first")})).unwrap();
    run(db, json!({"op":"migrationCommit","slots":1,
        "messages":[{"id":10,"content":"正文","raw":"<state>","images":["图"]},{"id":2,"content":"行动"}],
        "archive":[{"seq":4,"content":"世界一"}],
        "states":{"drpg-misc":"压缩串🌌","zhushen-save-v1":"{}"}
    })).unwrap();
}

#[test]
fn old_data_and_marker_persist_together() {
    let dir = tempfile::tempdir().unwrap();
    let mut db = Database::open(dir.path()).unwrap();
    assert!(!db.migrated().unwrap());
    assert!(run(&mut db, json!({"op":"messages"})).is_err());
    seed(&mut db);
    assert!(Database::open(dir.path()).is_err());
    drop(db);
    let mut db = Database::open(dir.path()).unwrap();
    assert!(db.migrated().unwrap());
    assert!(run(&mut db, json!({"op":"migrationBegin"})).is_err());
    let info = run(&mut db, json!({"op":"info"})).unwrap();
    assert_eq!(info["states"], 2);
    assert_eq!(info["messages"], 2);
    assert_eq!(info["archive"], 1);
    assert_eq!(
        run(&mut db, json!({"op":"slotGet","id":"first"})).unwrap(),
        slot("first")
    );
    assert_eq!(
        run(&mut db, json!({"op":"states"})).unwrap()["drpg-misc"],
        "压缩串🌌"
    );
    assert!(run(&mut db, json!({"op":"slotMeta"})).unwrap()[0]
        .get("data")
        .is_none());
}

#[test]
fn interruption_or_invalid_record_rolls_back_and_can_retry() {
    let dir = tempfile::tempdir().unwrap();
    for crash in [true, false] {
        let mut db = Database::open(dir.path()).unwrap();
        assert_eq!(run(&mut db, json!({"op":"info"})).unwrap()["slots"], 0);
        run(&mut db, json!({"op":"migrationBegin"})).unwrap();
        run(&mut db, json!({"op":"migrationSlot","slot":slot("first")})).unwrap();
        if !crash {
            assert!(run(
                &mut db,
                json!({"op":"migrationCommit","slots":1,
                "messages":[{"id":1},{"id":1}],"archive":[],"states":{}})
            )
            .is_err());
            assert!(!db.migrated().unwrap());
            assert_eq!(run(&mut db, json!({"op":"info"})).unwrap()["slots"], 0);
        }
    }
    let mut db = Database::open(dir.path()).unwrap();
    seed(&mut db);
}

#[test]
fn batch_is_insert_only_and_deleted_slots_stay_deleted() {
    let dir = tempfile::tempdir().unwrap();
    let mut db = Database::open(dir.path()).unwrap();
    seed(&mut db);
    assert!(run(
        &mut db,
        json!({"op":"slotAddMany","slots":[slot("second"),slot("first")]})
    )
    .is_err());
    assert_eq!(
        run(&mut db, json!({"op":"slotKeys"})).unwrap(),
        json!(["first"])
    );
    let mut changed = slot("first");
    changed["name"] = json!("更新");
    assert_eq!(
        run(&mut db, json!({"op":"slotPut","slot":changed})).unwrap(),
        "first"
    );
    assert_eq!(
        run(&mut db, json!({"op":"slotMeta"})).unwrap()[0]["name"],
        "更新"
    );
    run(&mut db, json!({"op":"slotDelete","id":"first"})).unwrap();
    drop(db);
    let mut db = Database::open(dir.path()).unwrap();
    assert!(db.migrated().unwrap());
    assert_eq!(
        run(&mut db, json!({"op":"slotGet","id":"first"})).unwrap(),
        Value::Null
    );
}

#[test]
fn incremental_chat_and_state_keep_order_and_fields() {
    let dir = tempfile::tempdir().unwrap();
    let mut db = Database::open(dir.path()).unwrap();
    seed(&mut db);
    assert_eq!(
        run(&mut db, json!({"op":"messages"})).unwrap()["rows"][1]["images"][0],
        "图"
    );
    run(
        &mut db,
        json!({"op":"messagesPatch","put":[{"id":4},{"id":10,"content":"续写"}],"remove":[2]}),
    )
    .unwrap();
    assert_eq!(
        run(&mut db, json!({"op":"messages"})).unwrap()["rows"],
        json!([{"id":4},{"id":10,"content":"续写"}])
    );
    run(
        &mut db,
        json!({"op":"archiveAppend","entries":[{"seq":1,"content":"世界二"}]}),
    )
    .unwrap();
    assert_eq!(
        run(&mut db, json!({"op":"archive"})).unwrap()["rows"][1]["seq"],
        5
    );
    run(
        &mut db,
        json!({"op":"statePatch","changes":{"drpg-misc":null,"zhushen-save-v1":"角色"}}),
    )
    .unwrap();
    assert_eq!(
        run(&mut db, json!({"op":"states"})).unwrap(),
        json!({"zhushen-save-v1":"角色"})
    );
}

#[test]
fn failed_restore_cannot_mix_two_timelines() {
    let dir = tempfile::tempdir().unwrap();
    let mut db = Database::open(dir.path()).unwrap();
    seed(&mut db);
    let mut req = json!({"op":"restore","changes":{"drpg-misc":"新状态"},"messages":[{"id":3}],
        "archive":[],"undo":slot("wrong"),"keepUndo":false});
    assert!(run(&mut db, req.clone()).is_err());
    assert_eq!(
        run(&mut db, json!({"op":"archive"})).unwrap()["rows"][0]["content"],
        "世界一"
    );
    assert_eq!(
        run(&mut db, json!({"op":"messages"})).unwrap()["rows"][0]["id"],
        2
    );
    assert_eq!(
        run(&mut db, json!({"op":"states"})).unwrap()["drpg-misc"],
        "压缩串🌌"
    );
    req["undo"] = slot(UNDO);
    req.as_object_mut().unwrap().remove("archive");
    run(&mut db, req).unwrap();
    assert_eq!(
        run(&mut db, json!({"op":"slotGet","id":UNDO})).unwrap(),
        slot(UNDO)
    );
    assert_eq!(
        run(&mut db, json!({"op":"archive"})).unwrap()["rows"][0]["content"],
        "世界一"
    );
    assert_eq!(
        run(&mut db, json!({"op":"messages"})).unwrap()["rows"],
        json!([{"id":3}])
    );
}

#[test]
fn refuse_unknown_database_version_and_unsupported_commands() {
    let dir = tempfile::tempdir().unwrap();
    let mut db = Database::open(dir.path()).unwrap();
    assert!(run(&mut db, json!({"op":"sql","query":"select 1"})).is_err());
    db.conn.pragma_update(None, "user_version", 999).unwrap();
    drop(db);
    assert!(Database::open(dir.path()).is_err());
}

const DATA: &str = "data:image/png;base64,YWJj";

#[test]
fn history_pages_bound_ipc_and_preserve_sparse_order() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let text = "元".repeat(8192);
    let tx = db.conn.transaction()?;
    tx.execute("DELETE FROM messages", [])?;
    for i in 0..1024 {
        let id = i * 7 - 3500;
        tx.execute(
            "INSERT INTO messages VALUES(?1,?2)",
            params![id, json!({"id":id,"content":text}).to_string()],
        )?;
    }
    tx.commit()?;
    let before: i64 = db.conn.query_row(
        "SELECT sum(length(CAST(body AS BLOB))) + count(*) + 1 FROM messages",
        [],
        |r| r.get(0),
    )?;
    let mut cursor = None;
    let (mut count, mut pages, mut max_bytes) = (0, 0, 0);
    loop {
        let raw = db.run(Request::Messages {
            cursor,
            defer_images: false,
        })?;
        max_bytes = max_bytes.max(raw.len());
        pages += 1;
        let page: Value = serde_json::from_str(&raw)?;
        let rows = page["rows"].as_array().unwrap();
        assert!(!rows.is_empty() && rows.len() <= 128);
        for row in rows {
            assert_eq!(row["id"], count * 7 - 3500);
            assert_eq!(row["content"], text);
            count += 1;
        }
        cursor = serde_json::from_value(page["next"].clone())?;
        if cursor.is_none() {
            break;
        }
    }
    eprintln!("history IPC bytes: all={before} rows={count} pages={pages} peak={max_bytes}");
    assert_eq!(count, 1024);
    assert_eq!(pages, 24);
    assert!(max_bytes <= 1024 * 1024 + text.len() + 256);
    Ok(())
}

#[test]
fn history_pages_keep_large_images_and_detect_interleaved_changes() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let image = format!("data:image/png;base64,{}", "YWJj".repeat(262_144));
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[
            {"id":i64::MIN,"images":[image]}, {"id":i64::MAX,"content":"末尾"}
        ]}),
    )?;
    let head = run(&mut db, json!({"op":"messages"}))?;
    assert_eq!(head["rows"].as_array().unwrap().len(), 1);
    assert_eq!(head["rows"][0]["images"][0], image);
    assert_eq!(head["next"]["start"], i64::MAX.to_string());
    let more = json!({"op":"messages","cursor":head["next"]});
    assert_eq!(
        run(&mut db, more.clone())?,
        json!({"rows":[{"id":i64::MAX,"content":"末尾"}],"next":null})
    );
    let other = Connection::open(&db.path)?;
    other.execute("DELETE FROM messages", [])?;
    assert!(run(&mut db, more).is_err());
    assert_eq!(
        run(&mut db, json!({"op":"messages"}))?,
        json!({"rows":[],"next":null})
    );
    Ok(())
}

#[test]
fn archive_pages_apply_row_limit_and_do_not_mix_timelines() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let entries: Vec<_> = (0..129)
        .map(|i| json!({"content":i.to_string(),"images":[DATA]}))
        .collect();
    run(&mut db, json!({"op":"archiveReplace","entries":entries}))?;
    let first = run(&mut db, json!({"op":"archive"}))?;
    assert_eq!(first["rows"].as_array().unwrap().len(), 128);
    let more = json!({"op":"archive","cursor":first["next"]});
    let last = run(&mut db, more.clone())?;
    assert_eq!(
        last["rows"][0]["seq"],
        first["rows"][127]["seq"].as_i64().unwrap() + 1
    );
    assert_eq!(last["rows"][0]["content"], "128");
    assert_eq!(last["rows"][0]["images"][0], DATA);
    assert!(last["next"].is_null());
    run(&mut db, json!({"op":"archiveReplace","entries":[]}))?;
    assert!(run(&mut db, more).is_err());
    Ok(())
}

fn old_profile(root: &Path, invalid: bool) -> Result<Value> {
    let conn = Connection::open(root.join("game.sqlite3"))?;
    conn.execute_batch(include_str!("../schema.sql"))?;
    conn.pragma_update(None, "application_id", APPLICATION_ID)?;
    conn.pragma_update(None, "user_version", 1)?;
    conn.execute_batch(
        "INSERT INTO migrations(id) VALUES(1);
        INSERT INTO game_state(key,value) VALUES('drpg-settings','test-key-v1')",
    )?;
    let mut old = slot("first");
    old["data"]["images"]["player"] = json!(DATA);
    old["data"]["stores"]["drpg-settings"] = json!("test-key-v1");
    conn.execute(
        "INSERT INTO slots VALUES('first', '{}', ?1)",
        [old.to_string()],
    )?;
    conn.execute(
        "INSERT INTO messages VALUES(33,?1)",
        [json!({"id":33,"images":[DATA]}).to_string()],
    )?;
    conn.execute(
        "INSERT INTO archive VALUES(17,?1)",
        [if invalid {
            "!!".to_owned()
        } else {
            json!({"images":[DATA]}).to_string()
        }],
    )?;
    Ok(old)
}

#[test]
fn upgrade_encrypts_v1_and_preserves_sequence_and_shared_images() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let old = old_profile(dir.path(), false)?;
    let mut db = Database::open(dir.path())?;
    assert_eq!(run(&mut db, json!({"op":"slotGet","id":"first"}))?, old);
    assert_eq!(
        run(&mut db, json!({"op":"archive"}))?["rows"],
        json!([{"seq":17,"images":[DATA]}])
    );
    assert_eq!(
        run(&mut db, json!({"op":"messages"}))?["rows"],
        json!([{"id":33,"images":[DATA]}])
    );
    assert_eq!(
        run(&mut db, json!({"op":"states"}))?["drpg-settings"],
        "test-key-v1"
    );
    assert_eq!(fs::read_dir(dir.path().join("images"))?.count(), 1);
    let raw = db.conn.query_row(
        "SELECT value || meta || body FROM game_state, slots",
        [],
        |r| r.get::<_, String>(0),
    )?;
    assert!(!raw.contains("test-key-v1") && !raw.contains(DATA) && raw.contains("dpapi:v1:"));
    drop(db);
    let mut db = Database::open(dir.path())?;
    assert_eq!(run(&mut db, json!({"op":"slotAll"}))?, json!([old]));
    Ok(())
}

#[test]
fn invalid_v1_record_rolls_back_the_entire_upgrade() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let old = old_profile(dir.path(), true)?;
    assert!(Database::open(dir.path()).is_err());
    let conn = Connection::open(dir.path().join("game.sqlite3"))?;
    assert_eq!(
        conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))?,
        1
    );
    assert_eq!(
        conn.query_row("SELECT value FROM game_state", [], |r| r
            .get::<_, String>(0))?,
        "test-key-v1"
    );
    assert_eq!(
        conn.query_row("SELECT body FROM slots", [], |r| r.get::<_, String>(0))?,
        old.to_string()
    );
    // 仅修复旧库中注入的坏行。上一轮留下的外置图片仍可复用，不重复导入。
    conn.execute(
        "UPDATE archive SET body=?1 WHERE seq=17",
        [json!({"images":[DATA]}).to_string()],
    )?;
    drop(conn);
    let mut db = Database::open(dir.path())?;
    assert_eq!(run(&mut db, json!({"op":"slotGet","id":"first"}))?, old);
    assert_eq!(
        run(&mut db, json!({"op":"archive"}))?["rows"],
        json!([{"seq":17,"images":[DATA]}])
    );
    assert_eq!(fs::read_dir(dir.path().join("images"))?.count(), 1);
    Ok(())
}

#[test]
fn full_backup_rejects_corruption_and_switches_only_after_verification() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    assert!(run(&mut db, json!({"op":"fullBackup"})).is_err());
    let books = json!({"worldBooks":[{"id":"x", "name":"世界", "entries":[]}],
        "textWorldBooks":[{"id":"y","name":"正文","entries":[]}],
        "textPresets":[{"id":"z","name":"作者","entries":[]} ]});
    run(
        &mut db,
        json!({"op":"library","action":"initialize","payload":books}),
    )?;
    run(&mut db, json!({"op":"images","action":"begin"}))?;
    run(
        &mut db,
        json!({"op":"images","action":"stage","payload":["player",DATA]}),
    )?;
    run(
        &mut db,
        json!({"op":"images","action":"finish","payload":1}),
    )?;
    let mut first = slot("first");
    first["data"]["images"]["player"] = json!(DATA);
    let mut second = first.clone();
    second["id"] = json!("second");
    run(&mut db, json!({"op":"slotPut","slot":first}))?;
    run(&mut db, json!({"op":"slotPut","slot":second}))?;
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[{"id":1,"images":[DATA],"inputImages":[DATA]}]}),
    )?;
    let old_token = run(&mut db, json!({"op":"messages","deferImages":true}))?["rows"][0]
        ["inputImages"][0]
        .clone();
    let resolve = json!({"op":"storyImage","token":old_token});
    assert_eq!(run(&mut db, resolve.clone())?, DATA);
    assert_eq!(fs::read_dir(dir.path().join("images"))?.count(), 1);
    let backup = run(&mut db, json!({"op":"fullBackup"}))?;
    assert_eq!(run(&mut db, json!({"op":"fullList"}))?, json!([backup]));
    let name = backup["name"].as_str().unwrap();
    let file = dir.path().join("backups").join(name);
    let original = fs::read(&file)?;
    let mut changed = original.clone();
    let byte = changed
        .windows(15)
        .position(|s| s == b"SQLite format 3")
        .unwrap();
    changed[byte] ^= 1;
    fs::write(&file, &changed)?;
    run(
        &mut db,
        json!({"op":"statePatch","changes":{"drpg-misc":"新进度"}}),
    )?;
    run(&mut db, json!({"op":"slotDelete","id":"second"}))?;
    let restore = json!({"op":"fullRestore","name":name});
    assert!(run(&mut db, restore.clone()).is_err());
    assert!(!dir.path().join("active-profile").exists());
    assert_eq!(run(&mut db, json!({"op":"states"}))?["drpg-misc"], "新进度");
    fs::write(&file, &original)?;
    run(&mut db, restore.clone())?;
    assert!(run(
        &mut db,
        json!({"op":"statePatch","changes":{"drpg-misc":"迟到的写入"}})
    )
    .is_err());
    drop(db);
    let mut db = Database::open(dir.path())?;
    let new = db.path.clone();
    assert!(run(&mut db, resolve).is_err());
    assert_eq!(
        run(&mut db, json!({"op":"messages"}))?["rows"][0]["inputImages"][0],
        DATA
    );
    assert_ne!(new, dir.path().join("game.sqlite3"));
    assert_eq!(
        run(&mut db, json!({"op":"slotAll"}))?,
        json!([first, second])
    );
    assert_eq!(
        run(&mut db, json!({"op":"states"}))?["drpg-misc"],
        "压缩串🌌"
    );
    assert_eq!(
        run(
            &mut db,
            json!({"op":"images","action":"get","payload":"player"})
        )?,
        DATA
    );
    assert_eq!(
        run(&mut db, json!({"op":"messages"}))?["rows"][0]["images"][0],
        DATA
    );
    let restored = run(&mut db, json!({"op":"library","action":"load"}))?;
    assert_eq!(restored["data"], books);
    assert_eq!(restored["issues"], json!([]));
    run(&mut db, restore)?;
    drop(db);
    assert!(new.is_file() && dir.path().join("game.sqlite3").is_file());
    assert_ne!(Database::open(dir.path())?.path, new);
    Ok(())
}
