use super::*;

pub(super) fn snapshot() -> Value {
    json!({
        "round":0,"toolCalls":0,"commits":0,"anchorId":10,"floorId":11,"presetName":"private-preset",
        "anchorHash":"abcd","turnCount":2,"draftKey":"private-draft","reads":{"plan/p":{"fullRead":true}},
        "files":{"output/main.md":"private-content","scratch/a/b":"草稿","plan/p":"计划",
            "summaries/a":"摘要","persist/a":"记忆"},
        "settings":{"maxRounds":2,"maxToolCalls":5,"toolToggles":{"apiKey":false}},
        "perSubUsed":{"token":1},"sampling":{"max_tokens":42},
        "messages":[{"role":"user","content":"玩家行动"}],"futureField":[12,{"a":true}]
    })
}

fn call(db: &mut Database, action: Value) -> Result<Value> {
    run(db, json!({"op":"agent","action":action}))
}

fn start(db: &mut Database) -> Result<Value> {
    call(db, json!({"kind":"start","snapshot":snapshot()}))
}

fn peek(db: &mut Database) -> Result<Value> {
    call(db, json!({"kind":"peek"}))
}

fn action(kind: &str, meta: &Value) -> Value {
    json!({"kind":kind,"id":meta["id"],"revision":meta["revision"]})
}

fn save(db: &mut Database, meta: &Value, snapshot: &Value) -> Result<Value> {
    let mut next = action("save", meta);
    next["snapshot"] = snapshot.clone();
    call(db, next)
}

#[test]
fn agent_checkpoint_survives_restart_and_rejects_late_writers() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    assert!(start(&mut db).is_err());
    seed(&mut db);
    assert!(peek(&mut db)?.is_null());
    assert_eq!(
        run(&mut db, json!({"op":"info","startup":true}))?["hasPendingTurn"],
        false
    );
    let first = start(&mut db)?;
    assert_eq!(
        run(&mut db, json!({"op":"info","startup":true}))?["hasPendingTurn"],
        true
    );
    assert_eq!(first["revision"], 1);
    assert_eq!(first.as_object().unwrap().len(), 10);
    assert_eq!(first["draftKey"], snapshot()["draftKey"]);
    assert!(first["updatedAt"].as_u64().unwrap() > 0);
    assert!(start(&mut db).is_err());
    let (header, payload): (Vec<u8>, Vec<u8>) =
        db.conn
            .query_row("SELECT header,payload FROM agent_checkpoint", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })?;
    assert!(!header.windows(8).any(|w| w == b"private-"));
    assert!(!payload.windows(8).any(|w| w == b"private-"));
    assert_eq!(
        serde_json::from_slice::<Value>(&protection::unprotect(&payload)?)?,
        snapshot()
    );
    for op in ["states", "slotAll", "messages", "archive", "info"] {
        assert!(!run(&mut db, json!({"op":op}))?
            .to_string()
            .contains("private-"));
    }
    drop(db);
    let mut db = Database::open(dir.path())?;
    assert_eq!(peek(&mut db)?, first);
    let claim = call(&mut db, action("claim", &first))?;
    let second = &claim["meta"];
    assert_eq!(second["revision"], 2);
    assert_eq!(claim["snapshot"], snapshot());
    let mut next = snapshot();
    next["round"] = json!(1);
    next["toolCalls"] = json!(3);
    next["commits"] = json!(1);
    next["files"]["output/main.md"] = json!("已修改");
    assert!(save(&mut db, &first, &next).is_err());
    for kind in ["finish", "discard", "claim"] {
        assert!(call(&mut db, action(kind, &first)).is_err());
    }
    let third = save(&mut db, second, &next)?;
    assert_eq!(third["id"], first["id"]);
    assert_eq!(third["revision"], 3);
    assert_eq!(third["commits"], 1);
    let claimed = call(&mut db, action("claim", &third))?;
    assert_eq!(claimed["snapshot"], next);
    let done = action("finish", &claimed["meta"]);
    assert!(call(&mut db, done.clone())?.is_null());
    assert!(call(&mut db, done).is_err());
    assert!(peek(&mut db)?.is_null());
    let fresh = start(&mut db)?;
    assert_ne!(fresh["id"], first["id"]);
    assert!(call(&mut db, action("claim", &first)).is_err());
    let discard = action("discard", &fresh);
    assert!(call(&mut db, discard.clone())?.is_null());
    assert!(call(&mut db, discard).is_err());
    Ok(())
}

#[test]
fn agent_exit_only_removes_its_own_draft_and_rolls_back_on_failure() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let draft = json!({"id":11, "role":"assistant", "agentDraft":"private-draft"});
    for kind in ["finish", "discard"] {
        for row in [
            draft.clone(),
            json!({"id":11,"role":"assistant","content":"成品"}),
            json!({"id":11,"role":"assistant","agentDraft":"other"}),
            json!({"id":11,"role":"user","agentDraft":"private-draft"}),
            json!({"id":12,"role":"assistant","agentDraft":"private-draft"}),
        ] {
            run(&mut db, json!({"op":"messagesReplace","messages":[row]}))?;
            let meta = start(&mut db)?;
            let done = action(kind, &meta);
            if row == draft {
                db.conn.execute_batch(
                    "CREATE TEMP TRIGGER fail_clear BEFORE DELETE ON agent_checkpoint
                    BEGIN SELECT RAISE(ABORT,'test failure'); END;",
                )?;
                assert!(call(&mut db, done.clone()).is_err());
                db.conn.execute_batch("DROP TRIGGER fail_clear")?;
                assert_eq!(peek(&mut db)?, meta);
                assert_eq!(
                    run(&mut db, json!({"op":"messages"}))?["rows"],
                    json!([row])
                );
            }
            call(&mut db, done)?;
            let expected = if row == draft {
                json!([])
            } else {
                json!([row])
            };
            assert_eq!(run(&mut db, json!({"op":"messages"}))?["rows"], expected);
        }
    }
    run(&mut db, json!({"op":"messagesReplace","messages":[draft]}))?;
    let mut legacy = snapshot();
    legacy.as_object_mut().unwrap().remove("draftKey");
    let old = call(&mut db, json!({"kind":"start","snapshot":legacy}))?;
    assert!(old.get("draftKey").is_none());
    let claim = call(&mut db, action("claim", &old))?;
    assert_eq!(claim["snapshot"], legacy);
    assert!(claim["meta"].get("draftKey").is_none());
    call(&mut db, action("finish", &claim["meta"]))?;
    assert_eq!(
        run(&mut db, json!({"op":"messages"}))?["rows"],
        json!([draft])
    );
    Ok(())
}

#[test]
fn agent_rejects_unsafe_files_secrets_and_out_of_budget_progress() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    for path in [
        "/output/x",
        "scratch/../x",
        "plan/./x",
        "output\\x",
        "output//x",
        "output/",
        "other/x",
        "persist/C:x",
        "summaries/\0x",
    ] {
        let mut bad = snapshot();
        bad["files"][path] = json!("x");
        assert!(
            call(&mut db, json!({"kind":"start","snapshot":bad})).is_err(),
            "{path}"
        );
    }
    for (pointer, bad) in [
        ("/round", json!(1)),
        ("/anchorId", json!(-1)),
        ("/floorId", json!(0)),
        ("/floorId", json!(10)),
        ("/floorId", json!(9_007_199_254_740_992_u64)),
        ("/settings/maxRounds", json!(81)),
        ("/settings/maxToolCalls", json!(10_001)),
        ("/settings/maxToolCalls", json!(1.5)),
        ("/files", json!({"scratch/note":1})),
        ("/reads", json!({"plan/unknown":{}})),
        ("/futureField", json!([{"Api_KEY":"private-key"}])),
        ("/futureField", json!([{"password":1234}])),
        (
            "/futureField",
            json!({"extra":{"proxy-Authorization":"private-key"}}),
        ),
    ] {
        let mut invalid = snapshot();
        *invalid.pointer_mut(pointer).unwrap() = bad;
        let err = call(&mut db, json!({"kind":"start","snapshot":invalid})).unwrap_err();
        assert!(!err.to_string().contains("private-key"));
    }
    let mut large = snapshot();
    large["files"]["scratch/big"] = Value::String("x".repeat(32 << 20));
    assert!(db
        .run(Request::Agent {
            expected: None,
            action: agent::Action::Start { snapshot: large }
        })
        .is_err());
    assert!(peek(&mut db)?.is_null());
    let first = start(&mut db)?;
    let mut one = snapshot();
    one["round"] = json!(1);
    one["toolCalls"] = json!(3);
    one["commits"] = json!(1);
    let second = save(&mut db, &first, &one)?;
    let mut two = one;
    two["round"] = json!(2);
    for (key, val) in [
        ("anchorId", json!(0)),
        ("anchorHash", json!("changed")),
        ("draftKey", json!("forged")),
        ("turnCount", json!(3)),
        ("floorId", json!(12)),
        ("presetName", json!("另一份")),
        ("round", json!(1)),
        ("round", json!(3)),
        ("commits", json!(0)),
        ("commits", json!(2)),
        ("toolCalls", json!(6)),
        ("toolCalls", json!(2)),
        ("settings", json!({"maxRounds":3,"maxToolCalls":5})),
        ("api", json!({"access_token":"private-key"})),
    ] {
        let mut invalid = two.clone();
        invalid[key] = val;
        assert!(save(&mut db, &second, &invalid).is_err(), "{key}");
    }
    assert_eq!(peek(&mut db)?, second);
    let last = save(&mut db, &second, &two)?;
    db.conn
        .execute("UPDATE agent_checkpoint SET payload=x'00'", [])?;
    assert!(call(&mut db, action("claim", &last)).is_err());
    assert_eq!(peek(&mut db)?, last);
    call(&mut db, action("discard", &last))?;
    Ok(())
}

#[test]
fn agent_plan_is_ordered_read_only_and_checks_saved_usage() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let plan = |meta: &Value, round: u64| {
        json!({
            "kind":"plan","id":meta["id"],"revision":meta["revision"],"round":round,
            "tools":["agent_delegate","agent_delegate","workspace_read_file","workspace_read_file","workspace_commit","workspace_finish"]
        })
    };
    let serial = start(&mut db)?;
    assert_eq!(call(&mut db, plan(&serial, 1))?["parallelism"], 1);
    call(&mut db, action("discard", &serial))?;
    let mut state = snapshot();
    state["settings"]["parallelDelegates"] = json!(true);
    state["settings"]["maxCallsPerTool"] = json!({"agent_delegate":1,"workspace_read_file":0});
    state["perToolUsed"] = json!({});
    let first = call(&mut db, json!({"kind":"start","snapshot":state}))?;
    let expected =
        json!({"decisions":["allow","tool","allow","allow","allow","allow"],"parallelism":2});
    assert_eq!(call(&mut db, plan(&first, 1))?, expected);
    assert_eq!(call(&mut db, plan(&first, 1))?, expected);
    assert_eq!(peek(&mut db)?, first);
    assert!(call(&mut db, plan(&first, 0)).is_err());
    assert!(call(&mut db, plan(&first, 2)).is_err());
    let mut invalid = plan(&first, 1);
    invalid["tools"] = json!([""]);
    assert!(call(&mut db, invalid).is_err());
    state["round"] = json!(1);
    state["toolCalls"] = json!(3);
    for counts in [
        json!({"agent_delegate":2,"other":1}),
        json!({"agent_delegate":1}),
        json!({"other":-1}),
    ] {
        state["perToolUsed"] = counts;
        assert!(save(&mut db, &first, &state).is_err());
    }
    state["perToolUsed"] = json!({"agent_delegate":1,"workspace_read_file":2});
    let second = save(&mut db, &first, &state)?;
    assert!(call(&mut db, plan(&first, 1)).is_err());
    drop(db);
    let mut db = Database::open(dir.path())?;
    assert_eq!(
        call(&mut db, plan(&second, 2))?,
        json!({"decisions":["tool","tool","allow","allow","total","total"],"parallelism":2})
    );
    state["round"] = json!(2);
    state["toolCalls"] = json!(5);
    state["perToolUsed"] = json!({"workspace_read_file":5});
    assert!(save(&mut db, &second, &state).is_err());
    state["perToolUsed"] = json!({"agent_delegate":1,"workspace_read_file":4});
    state["settings"]["parallelDelegates"] = json!(false);
    assert!(save(&mut db, &second, &state).is_err());
    state["settings"]["parallelDelegates"] = json!(true);
    let last = save(&mut db, &second, &state)?;
    assert!(call(&mut db, plan(&last, 3)).is_err());
    Ok(())
}

#[test]
fn agent_reset_is_atomic_and_full_backup_excludes_live_checkpoint() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let old = start(&mut db)?;
    assert!(run(
        &mut db,
        json!({"op":"messagesReplace","messages":[{"id":1},{"id":1}]})
    )
    .is_err());
    assert_eq!(peek(&mut db)?, old);
    let mut restore =
        json!({"op":"restore","changes":{},"messages":[],"keepUndo":false,"undo":{"id":"bad"}});
    assert!(run(&mut db, restore.clone()).is_err());
    assert_eq!(peek(&mut db)?, old);
    restore["undo"] = Value::Null;
    run(&mut db, restore)?;
    assert!(peek(&mut db)?.is_null());
    assert!(call(&mut db, action("claim", &old)).is_err());
    start(&mut db)?;
    run(&mut db, json!({"op":"messagesReplace","messages":[]}))?;
    assert!(peek(&mut db)?.is_null());
    // 本用例的临时库中图片和资源均为空，标记两项迁移就绪。
    db.conn
        .execute("INSERT INTO migrations(id) VALUES(40),(41)", [])?;
    let live = start(&mut db)?;
    run(
        &mut db,
        json!({"op":"messagesPatch","remove":[],"put":[
            {"id":8,"role":"assistant","agentDraft":""},
            {"id":9,"role":"assistant","extra":{"agentDraft":"nested"}},
            {"id":10,"role":"user","agentDraft":"keep-user"},
            {"id":11,"role":"assistant","agentDraft":"private-draft","content":"private-draft-body"}
        ]}),
    )?;
    let backup = run(&mut db, json!({"op":"fullBackup"}))?;
    let file = dir
        .path()
        .join("backups")
        .join(backup["name"].as_str().unwrap());
    let bytes = fs::read(file)?;
    assert!(!bytes
        .windows(b"agent_checkpoint".len())
        .any(|w| w == b"agent_checkpoint"));
    assert_eq!(peek(&mut db)?, live);
    assert_eq!(
        run(&mut db, json!({"op":"messages"}))?["rows"][3]["content"],
        "private-draft-body"
    );
    assert!(!bytes
        .windows(b"private-draft-body".len())
        .any(|w| w == b"private-draft-body"));
    run(&mut db, json!({"op":"fullRestore","name":backup["name"]}))?;
    assert!(peek(&mut db).is_err());
    drop(db);
    let mut db = Database::open(dir.path())?;
    assert!(peek(&mut db)?.is_null());
    assert!(call(&mut db, action("claim", &live)).is_err());
    let rows = run(&mut db, json!({"op":"messages"}))?;
    assert_eq!(rows["rows"].as_array().unwrap().len(), 3);
    assert_eq!(rows["rows"][2]["id"], 10);
    assert_ne!(start(&mut db)?["id"], live["id"]);
    Ok(())
}
