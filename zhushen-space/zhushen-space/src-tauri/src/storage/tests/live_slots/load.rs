use super::*;
use sha2::{Digest, Sha256};

fn read_head(db: &mut Database, id: &str) -> Result<Value> {
    run(db, json!({"op":"slotRestoreHead","id":id}))
}

fn action(db: &mut Database, id: &str) -> Result<Value> {
    Ok(
        json!({"op":"restoreSlot","id":id, "token":read_head(db,id)?["token"],
        "changes":{"drpg-misc":"已合并","drpg-old":null}, "expected":history::version(&db.conn)?}),
    )
}

fn load(db: &mut Database, id: &str) -> Result<()> {
    let req = action(db, id)?;
    assert_eq!(run(db, req)?, Value::Null);
    Ok(())
}

fn markers(db: &mut Database) -> Result<()> {
    db.conn
        .execute_batch("INSERT INTO narrative_checkpoint VALUES(1,x'00',x'00');")?;
    Ok(())
}

fn marker_count(db: &Database) -> Result<i32> {
    Ok(db
        .conn
        .query_row("SELECT count(*) FROM narrative_checkpoint", [], |row| {
            row.get(0)
        })?)
}

#[test]
fn manual_restores_packed_chat_images_archive_and_embedded_undo() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    markers(&mut db)?;
    run(
        &mut db,
        json!({"op":"images","action":"finish","payload":0}),
    )?;
    run(
        &mut db,
        json!({"op":"images","action":"edit","payload":{
            "put":[["player","旧头像"],["npc:42","旧图"],["outfit:1","衣柜"],["shop:a","全局"]],
            "remove":[]
        }}),
    )?;
    let messages = json!([{"id":7,"role":"user","inputImages":[DATA]},
                        {"id":10,"role":"assistant","images":[{"url":DATA}],"content":"剧情"}]);
    let embedded = json!({"stores":{"drpg-misc":"旧世界"},"messages":[messages[0]]});
    let source = json!({"id":"branch_1","name":"支线","preview":{"turn":31},"extra":42,"data":{
        "stores":{"drpg-misc":"新世界","drpg-portrait":DATA},
        "images":{"player":DATA,"shop:a":"错误全局值","item:5":"地图🌍"},
        "messages":messages,"undo":embedded,
        "narrativeArchive":[{"seq":90,"content":"第一章"},{"seq":2,"world":"第二章","image":DATA}]
    }});
    run(&mut db, json!({"op":"slotPut","slot":source}))?;
    let header = read_head(&mut db, "branch_1")?;
    assert_eq!(header["stores"], source["data"]["stores"]);
    assert_eq!(header.as_object().unwrap().len(), 2);
    let req = action(&mut db, "branch_1")?;
    run(
        &mut db,
        json!({"op":"statePatch","changes":{"drpg-old":"过期值","drpg-settings":"本机"}}),
    )?;
    run(&mut db, req)?;
    assert_eq!(marker_count(&db)?, 0);
    let states = run(&mut db, json!({"op":"states"}))?;
    assert_eq!(states["drpg-misc"], "已合并");
    assert_eq!(states["drpg-settings"], "本机");
    assert!(states.get("drpg-old").is_none());
    assert_eq!(run(&mut db, json!({"op":"messages"}))?["rows"], messages);
    let archive = run(&mut db, json!({"op":"archive"}))?;
    assert_eq!(
        archive["rows"],
        json!([{"seq":5,"content":"第一章"},{"seq":6,"world":"第二章","image":DATA}])
    );
    let undo = run(&mut db, json!({"op":"slotGet","id":UNDO}))?;
    assert_eq!(undo["name"], "↩ 回退点");
    assert_eq!(undo["data"], embedded);
    assert_eq!(undo["extra"], 42);
    assert_eq!(undo["preview"]["turn"], 31);
    assert_eq!(
        run(&mut db, json!({"op":"slotGet","id":"branch_1"}))?,
        source
    );
    let get =
        |db: &mut Database, k: &str| run(db, json!({"op":"images","action":"get","payload":k}));
    assert_eq!(get(&mut db, "player")?, DATA);
    assert_eq!(get(&mut db, "item:5")?, "地图🌍");
    assert_eq!(get(&mut db, "outfit:1")?, "衣柜");
    assert_eq!(get(&mut db, "shop:a")?, "全局");
    assert_eq!(get(&mut db, "npc:42")?, Value::Null);
    let sizes = run(&mut db, json!({"op":"images","action":"meta"}))?;
    assert!(sizes.as_array().unwrap().contains(&json!(["item:5", 4])));
    assert!(sizes
        .as_array()
        .unwrap()
        .contains(&json!(["player", DATA.len()])));
    for sql in [
        "SELECT body FROM messages WHERE id=7",
        "SELECT body FROM archive WHERE seq=6",
        "SELECT body FROM image_refs WHERE key='player'",
        "SELECT body FROM slots WHERE id='undo-point'",
    ] {
        let body: String = db.conn.query_row(sql, [], |r| r.get(0))?;
        assert!(images::has_refs(&body));
        assert!(!body.contains(DATA) && !body.contains("旧世界"));
    }
    let back = restore(&mut db)?;
    run(&mut db, back)?;
    assert_eq!(
        run(&mut db, json!({"op":"messages"}))?["rows"],
        embedded["messages"]
    );
    Ok(())
}

#[test]
fn autosnap_never_infers_undo_from_time_or_another_branch() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let snap = |id: &str, n: i32| {
        json!({"id":id,"name":"snap","preview":{"turn":n},
        "data":{"stores":{"drpg-misc":n.to_string()},"messages":[{"id":n}]}})
    };
    let put = |db: &mut Database, slot: Value| run(db, json!({"op":"slotPut","slot":slot}));
    put(&mut db, snap("autosnap_10", 25))?;
    put(&mut db, snap("autosnap_30", 30))?;
    put(&mut db, snap(UNDO, 99))?;
    load(&mut db, "autosnap_30")?;
    assert_eq!(head(&mut db)?, Value::Null);
    let valid = action(&mut db, "autosnap_30")?;
    // 即便另一条支线恰好是第 29 回合，它也不属于这个快照。
    put(&mut db, snap("autosnap_20", 29))?;
    run(&mut db, valid)?;
    assert_eq!(head(&mut db)?, Value::Null);
    assert_eq!(
        run(&mut db, json!({"op":"messages"}))?["rows"],
        json!([{"id":30}])
    );
    assert_eq!(
        run(&mut db, json!({"op":"archive"}))?["rows"][0]["content"],
        "世界一"
    );
    let mut with_undo = snap("autosnap_40", 40);
    with_undo["data"]["undo"] = snap("", 39)["data"].clone();
    with_undo["data"]["messages"] = json!([{"id":39,"content":"发送前"},{"id":40,"role":"user"}]);
    put(&mut db, with_undo.clone())?;
    let stale = action(&mut db, "autosnap_40")?;
    with_undo["data"]["undo"]["messages"][0]["content"] = json!("发送前");
    put(&mut db, with_undo)?;
    assert!(run(&mut db, stale).is_err());
    load(&mut db, "autosnap_40")?;
    assert_eq!(head(&mut db)?["stores"]["drpg-misc"], "39");
    let mut empty = snap("autosnap_50", 50);
    empty["data"]["undo"] = json!({"stores":{},"messages":[]});
    put(&mut db, empty)?;
    load(&mut db, "autosnap_50")?;
    assert_eq!(head(&mut db)?, Value::Null);
    Ok(())
}

#[test]
fn legacy_embedded_undo_from_another_branch_or_multiple_turns_is_disabled() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let before = json!({"id":1,"role":"assistant","content":"原文"});
    for current in [
        json!([{"id":1,"role":"assistant","content":"同编号的另一分支"}]),
        json!([before,{"id":2,"role":"user"},{"id":3,"role":"assistant"},{"id":4,"role":"user"}]),
    ] {
        let slot = json!({"id":"manual","data":{"stores":{},"messages":current,
            "undo":{"stores":{},"messages":[before]}}});
        run(&mut db, json!({"op":"slotPut","slot":slot}))?;
        let existing = save(&mut db, UNDO, false)?;
        run(&mut db, existing)?;
        load(&mut db, "manual")?;
        assert_eq!(head(&mut db)?, Value::Null);
        assert_eq!(run(&mut db, json!({"op":"messages"}))?["rows"], current);
    }
    Ok(())
}

#[test]
fn live_undo_check_is_read_only_and_requires_exactly_one_new_turn() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let before = json!({"id":1,"role":"assistant","content":"原文"});
    let action = json!({"id":2,"role":"user","content":"继续"});
    let reply = json!({"id":3,"role":"assistant","content":"回应"});
    let check = json!({"op":"slotHasChat","id":UNDO,"checkHistory":true});
    assert_eq!(run(&mut db, check.clone())?, false);
    let source = json!({"id":UNDO,"data":{"stores":{},"messages":[before]}});
    run(&mut db, json!({"op":"slotPut","slot":source}))?;
    for (messages, valid) in [
        (json!([]), false),
        (json!([before]), false),
        (json!([before, reply]), false),
        (json!([before, action]), true),
        (json!([before, action, reply]), true),
        (json!([before,action,reply,{"id":4,"role":"user"}]), false),
        (
            json!([{"id":1,"role":"assistant","content":"另一支线"},action]),
            false,
        ),
    ] {
        run(&mut db, json!({"op":"messagesReplace","messages":messages}))?;
        assert_eq!(run(&mut db, check.clone())?, valid);
        assert_eq!(run(&mut db, json!({"op":"slotGet","id":UNDO}))?, source);
    }
    Ok(())
}

#[test]
fn paged_auto_slots_restore_the_actual_pre_send_messages() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let before = json!([{"id":41,"role":"assistant","content":"主线第29回合"}]);
    run(&mut db, json!({"op":"messagesReplace","messages":before}))?;
    let capture = save(&mut db, UNDO, false)?;
    run(&mut db, capture)?;
    run(
        &mut db,
        json!({"op":"messagesPatch","put":[{"id":42,"role":"user"},
               {"id":43,"role":"assistant","content":"主线第30回合"}],"remove":[]}),
    )?;
    for id in ["autosave", "autosnap_30"] {
        let req = save(&mut db, id, true)?;
        run(&mut db, req)?;
    }
    for id in ["autosave", "autosnap_30"] {
        let other = json!({"id":UNDO,"data":{"stores":{},"messages":[{"id":900}]}});
        run(&mut db, json!({"op":"slotPut","slot":other}))?;
        load(&mut db, id)?;
        let action = restore(&mut db)?;
        run(&mut db, action)?;
        assert_eq!(run(&mut db, json!({"op":"messages"}))?["rows"], before);
    }
    Ok(())
}

#[test]
fn rejects_missing_changed_and_damaged_sources_without_mixing_tables() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    markers(&mut db)?;
    assert!(read_head(&mut db, "missing")?.is_null());
    assert!(read_head(&mut db, UNDO).is_err());
    let mut target = slot("target");
    target["data"]["messages"] = json!([{"id":999}]);
    target["data"]["narrativeArchive"] = json!([]);
    target["data"]["undo"] = json!({"stores":{},"messages":[{"id":1}]});
    let put = |db: &mut Database, slot: &Value| run(db, json!({"op":"slotPut","slot":slot}));
    put(&mut db, &target)?;
    let stale = action(&mut db, "target")?;
    run(&mut db, json!({"op":"slotDelete","id":"target"}))?;
    assert!(run(&mut db, stale.clone()).is_err());
    target["name"] = json!("新目标");
    put(&mut db, &target)?;
    assert!(run(&mut db, stale).is_err());
    let stale = action(&mut db, "target")?;
    run(
        &mut db,
        json!({"op":"messagesPatch","remove":[],"put":[{"id":99}]}),
    )?;
    assert!(run(&mut db, stale).is_err());
    let version = history::version(&db.conn)?;
    for (field, wrong) in [
        ("images", json!({"player":7})),
        ("messages", json!([{"id":99},{"id":99}])),
        ("narrativeArchive", json!([{"content":"ok"},false])),
    ] {
        let mut damaged = target.clone();
        damaged["data"][field] = wrong;
        put(&mut db, &damaged)?;
        assert!(load(&mut db, "target").is_err());
    }
    put(&mut db, &target)?;
    db.conn.execute(
        "UPDATE slots SET body=json_set(body,'$.data.undo.stores','bad') WHERE id='target'",
        [],
    )?;
    assert!(load(&mut db, "target").is_err());
    assert_eq!(history::version(&db.conn)?, version);
    assert_eq!(marker_count(&db)?, 1);
    assert_eq!(run(&mut db, json!({"op":"info"}))?["messages"], 3);
    assert_eq!(
        run(&mut db, json!({"op":"states"}))?["drpg-misc"],
        "压缩串🌌"
    );
    assert_eq!(
        run(&mut db, json!({"op":"archive"}))?["rows"][0]["content"],
        "世界一"
    );
    assert_eq!(
        db.conn
            .query_row("SELECT count(*) FROM image_refs", [], |r| r
                .get::<_, i64>(0))?,
        0
    );
    let mut legacy = action(&mut db, "first")?;
    legacy.as_object_mut().unwrap().remove("expected");
    run(&mut db, legacy)?;
    assert_eq!(run(&mut db, json!({"op":"info"}))?["messages"], 0);
    Ok(())
}

#[test]
fn full_history_restore_token_rejects_intervening_chat_writes_even_without_expected() -> Result<()>
{
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let mut stale = action(&mut db, "first")?;
    stale.as_object_mut().unwrap().remove("expected");
    run(
        &mut db,
        json!({"op":"messagesPatch","put":[{"id":12,"content":"新行动"}],"remove":[]}),
    )?;
    assert_ne!(read_head(&mut db, "first")?["token"], stale["token"]);
    assert!(run(&mut db, stale)
        .unwrap_err()
        .to_string()
        .contains("已更新"));
    assert_eq!(
        run(&mut db, json!({"op":"messages"}))?["rows"][2]["content"],
        "新行动"
    );
    assert_eq!(
        run(&mut db, json!({"op":"states"}))?["drpg-misc"],
        "压缩串🌌"
    );
    Ok(())
}

#[test]
fn missing_inline_images_abort_restore_but_standalone_photos_stay_lazy() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let data = json!({"stores":{},"messages":[{"id":22,"content":"测试"}]});
    for id in ["portrait", "inline", "archive", "lazy"] {
        let mut source = data.clone();
        match id {
            "portrait" => source["images"] = json!({"player":DATA}),
            "inline" => source["messages"][0]["content"] = json!(format!("文字 {DATA}")),
            "archive" => source["narrativeArchive"] = json!([{"content":DATA}]),
            _ => source["messages"][0]["inputImages"] = json!([DATA]),
        };
        run(
            &mut db,
            json!({"op":"slotPut","slot":{"id":id,"data":source}}),
        )?;
    }
    // 制造仅存在于这些测试槽中的缺图引用。
    let digest = crate::updates::hex(&Sha256::digest(b"abc"));
    assert_eq!(
        db.conn.execute(
            "UPDATE slots SET body=replace(body,?1,?2) WHERE instr(body,?1)>0",
            params![digest, "0".repeat(64)]
        )?,
        4
    );
    let version = history::version(&db.conn)?;
    for id in ["portrait", "inline", "archive"] {
        assert!(load(&mut db, id)
            .unwrap_err()
            .to_string()
            .contains("图片文件缺失"));
        assert_eq!(history::version(&db.conn)?, version);
    }
    load(&mut db, "lazy")?;
    let messages = run(&mut db, json!({"op":"messages","deferImages":true}))?;
    let token = &messages["rows"][0]["inputImages"][0];
    assert!(token.as_str().unwrap().starts_with("lunhui-img:"));
    assert!(run(&mut db, json!({"op":"storyImage","token":token})).is_err());
    Ok(())
}

#[test]
fn ten_thousand_rows_restore_slot_ipc_bytes() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    db.conn.execute("DELETE FROM messages", [])?;
    db.conn.execute("WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<10000)
        INSERT INTO messages SELECT i*3,json_object('id',i*3,'role',CASE WHEN i%2=0 THEN 'user' ELSE 'assistant' END,'content',?1) FROM seq",
        ["旅行记录。".repeat(100)])?;
    for (id, embed) in [(UNDO, false), ("branch_100", true)] {
        let store = save(&mut db, id, embed)?;
        run(&mut db, store)?;
    }
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[{"id":42}]}),
    )?;
    let bytes: i64 = db.conn.query_row(
        "SELECT length(CAST(body AS BLOB)) FROM slots WHERE id='branch_100'",
        [],
        |r| r.get(0),
    )?;
    let request = json!({"op":"slotRestoreHead","id":"branch_100"});
    let header = run(&mut db, request.clone())?;
    let restore = json!({"op":"restoreSlot","id":"branch_100","token":header["token"],
        "expected":history::version(&db.conn)?,"changes":header["stores"]});
    let reply = run(&mut db, restore.clone())?;
    let ipc: usize = [request, header, restore, reply]
        .iter()
        .map(|v| v.to_string().len())
        .sum();
    eprintln!(
        "10000 rows branch with undo={bytes} bytes; slotRestoreHead + restoreSlot IPC={ipc} bytes"
    );
    assert!(bytes > 30_000_000);
    assert!(ipc < 1024);
    let ids: (i64, i64, i64) =
        db.conn
            .query_row("SELECT count(*),min(id),max(id) FROM messages", [], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })?;
    assert_eq!(ids, (10000, 3, 30000));
    let stale = json!({"op":"slotHasChat","id":UNDO,"checkHistory":true,
        "expected":history::version(&db.conn)?});
    assert_eq!(run(&mut db, stale.clone())?, false);
    run(
        &mut db,
        json!({"op":"messagesPatch","put":[{"id":30001,"role":"user"}],"remove":[]}),
    )?;
    assert_eq!(run(&mut db, stale)?, false);
    let check = json!({"op":"slotHasChat","id":UNDO,"checkHistory":true,
        "expected":history::version(&db.conn)?});
    assert!(check.to_string().len() < 256);
    assert_eq!(run(&mut db, check)?, true);
    assert_eq!(
        db.conn.query_row(
            "SELECT json_array_length(body,'$.data.messages') FROM slots WHERE id=?1",
            [UNDO],
            |r| r.get::<_, i64>(0)
        )?,
        10000
    );
    Ok(())
}
