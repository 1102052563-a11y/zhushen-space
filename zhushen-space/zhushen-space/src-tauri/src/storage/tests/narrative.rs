use super::*;

const KEY: &str = "bd48a4f7-4fb8-42d2-b65f-4de004131da9";
pub(super) fn input() -> Value {
    json!({"id":10,"role":"user","content":"行动","raw":"原始行动","inputImages":["first"]})
}

fn draft() -> Value {
    json!({"id":11,"role":"assistant","content":"private-draft","narrativeDraft":KEY})
}

pub(super) fn snapshot() -> Value {
    json!({
        "schema":1,"anchorId":10,"floorId":11,"turnCount":7,"presetName":"private-preset",
        "draftKey":KEY,"anchorHash":"02ce9821","userText":"private-input","stream":true,"prefilledOpenThink":false,
        "messages":[{"role":"system","content":"private-system"},{"role":"user","content":"继续"}]
    })
}

fn patch(db: &mut Database, put: Value) -> Result<Value> {
    run(db, json!({"op":"messagesPatch","put":[put],"remove":[]}))
}

fn setup(db: &mut Database) -> Result<()> {
    seed(db);
    patch(db, input())?;
    Ok(())
}

fn call(db: &mut Database, action: Value) -> Result<Value> {
    run(db, json!({"op":"narrative","action":action}))
}

fn start(db: &mut Database) -> Result<Value> {
    call(db, json!({"kind":"start","snapshot":snapshot()}))
}

fn peek(db: &mut Database) -> Result<Value> {
    call(db, json!({"kind":"peek"}))
}

fn ticket(db: &mut Database, kind: &str, meta: &Value) -> Result<Value> {
    call(
        db,
        json!({"kind":kind,"id":meta["id"],"revision":meta["revision"]}),
    )
}

fn rows(db: &mut Database) -> Result<Value> {
    Ok(run(db, json!({"op":"messages"}))?["rows"].take())
}

#[test]
fn narrative_planning_is_private_and_survives_restart() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    setup(&mut db)?;
    let mut data = snapshot();
    data["planning"] = json!({"stage":"旅途","scene":"雨夜","recall":"旧事","tabletop":"前进"});
    let mut invalid = data.clone();
    invalid["planning"]["headers"] = json!({});
    assert!(call(&mut db, json!({"kind":"start","snapshot":invalid})).is_err());
    let meta = call(&mut db, json!({"kind":"start","snapshot":data}))?;
    drop(db);
    let mut db = Database::open(dir.path())?;
    assert!(peek(&mut db)?.get("planning").is_none());
    let claim = ticket(&mut db, "claim", &meta)?;
    assert_eq!(claim["snapshot"]["planning"], data["planning"]);
    Ok(())
}

#[test]
fn settlement_selection_survives_restart_and_empty_selection_is_explicit() -> Result<()> {
    for selected in [json!([]), json!(["C1", "C20"])] {
        let dir = tempfile::tempdir()?;
        let mut db = Database::open(dir.path())?;
        setup(&mut db)?;
        let mut data = snapshot();
        data["settlementParty"] = json!(vec!["C1"; 25]);
        assert!(call(&mut db, json!({"kind":"start","snapshot":data})).is_err());
        data["settlementParty"] = selected.clone();
        let meta = call(&mut db, json!({"kind":"start","snapshot":data}))?;
        drop(db);
        let mut db = Database::open(dir.path())?;
        assert!(peek(&mut db)?.get("settlementParty").is_none());
        let claim = ticket(&mut db, "claim", &meta)?;
        assert_eq!(claim["snapshot"]["settlementParty"], selected);
    }
    Ok(())
}

#[test]
fn legacy_checkpoint_route_is_accepted_and_ignored() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    setup(&mut db)?;
    let mut data = snapshot();
    data["viaTavern"] = json!(true);
    data["stream"] = json!(false);
    call(&mut db, json!({"kind":"start","snapshot":data}))?;
    drop(db);
    let mut db = Database::open(dir.path())?;
    let meta = peek(&mut db)?;
    assert!(meta.get("viaTavern").is_none());
    let claim = ticket(&mut db, "claim", &meta)?;
    assert!(claim["meta"].get("viaTavern").is_none());
    data.as_object_mut().unwrap().remove("viaTavern");
    assert_eq!(claim["snapshot"], data);
    Ok(())
}

#[test]
fn narrative_survives_restart_and_rejects_stale_claims() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    assert!(start(&mut db).is_err());
    setup(&mut db)?;
    assert!(peek(&mut db)?.is_null());
    let meta = start(&mut db)?;
    assert_eq!(
        run(&mut db, json!({"op":"info","startup":true}))?["hasPendingTurn"],
        true
    );
    assert_eq!(meta["revision"], 1);
    assert!(meta["updatedAt"].as_u64().unwrap() > 0);
    assert_eq!(meta.as_object().unwrap().len(), 8);
    for k in ["anchorId", "floorId", "turnCount", "draftKey", "presetName"] {
        assert_eq!(meta[k], snapshot()[k]);
    }
    assert!(start(&mut db).is_err());
    let (header, payload): (Vec<u8>, Vec<u8>) =
        db.conn
            .query_row("SELECT header,payload FROM narrative_checkpoint", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })?;
    for bytes in [&header, &payload] {
        assert!(!bytes.windows(8).any(|w| w == b"private-"));
    }
    assert_eq!(
        serde_json::from_slice::<Value>(&protection::unprotect(&payload)?)?,
        snapshot()
    );
    patch(&mut db, draft())?;
    drop(db);
    let mut db = Database::open(dir.path())?;
    assert_eq!(peek(&mut db)?, meta);
    let next = ticket(&mut db, "claim", &meta)?;
    assert_eq!(next["snapshot"], snapshot());
    let latest = &next["meta"];
    assert_eq!(latest["revision"], 2);
    assert_eq!(latest["id"], meta["id"]);
    for action in ["claim", "finish", "discard"] {
        assert!(ticket(&mut db, action, &meta).is_err());
    }
    assert_eq!(rows(&mut db)?[2], draft());
    ticket(&mut db, "finish", latest)?;
    assert!(peek(&mut db)?.is_null());
    assert_eq!(rows(&mut db)?.as_array().unwrap().len(), 2);
    assert!(ticket(&mut db, "finish", latest).is_err());
    let fresh = start(&mut db)?;
    assert_ne!(fresh["id"], meta["id"]);
    assert!(ticket(&mut db, "finish", &meta).is_err());
    patch(&mut db, draft())?;
    ticket(&mut db, "discard", &fresh)?;
    assert_eq!(rows(&mut db)?.as_array().unwrap().len(), 2);
    Ok(())
}

#[test]
fn narrative_rejects_foreign_floors_and_changed_input() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    assert!(start(&mut db).is_err());
    patch(&mut db, input())?;
    let meta = start(&mut db)?;
    for (key, change) in [
        ("raw", json!("重写")),
        ("content", json!("修改")),
        ("inputImages", json!(["other"])),
        ("role", json!("assistant")),
    ] {
        let mut edited = input();
        edited[key] = change;
        patch(&mut db, edited)?;
        assert!(ticket(&mut db, "claim", &meta).is_err());
        assert!(ticket(&mut db, "finish", &meta).is_err());
    }
    patch(&mut db, input())?;
    patch(&mut db, draft())?;
    patch(&mut db, json!({"id":12,"role":"user","content":"下一回合"}))?;
    assert!(ticket(&mut db, "finish", &meta).is_err());
    run(
        &mut db,
        json!({"op":"messagesPatch","put":[],"remove":[12]}),
    )?;
    for foreign in [
        json!({"id":11,"role":"assistant","content":"定稿"}),
        json!({"id":11,"role":"user","narrativeDraft":KEY}),
        json!({"id":11,"role":"assistant","narrativeDraft":"other"}),
    ] {
        patch(&mut db, foreign)?;
        assert!(ticket(&mut db, "claim", &meta).is_err());
        assert!(ticket(&mut db, "finish", &meta).is_err());
    }
    ticket(&mut db, "discard", &meta)?;
    assert_eq!(rows(&mut db)?[2]["narrativeDraft"], "other");
    assert!(start(&mut db).is_err());
    Ok(())
}

#[test]
fn narrative_rejects_malformed_snapshots_and_tampered_payloads() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    setup(&mut db)?;
    for (key, bad) in [
        ("schema", json!(2)),
        ("anchorId", json!(11)),
        ("floorId", json!(10)),
        ("turnCount", json!(9_007_199_254_740_992_u64)),
        ("draftKey", json!("invalid")),
        ("anchorHash", json!("")),
        ("apiKey", json!("secret")),
        ("images", json!(["x"])),
        ("messages", json!([])),
        ("messages", json!([{"role":"system","content":["x"]}])),
        (
            "messages",
            json!([{"role":"system","content":"x","authorization":"secret"}]),
        ),
        (
            "messages",
            json!([{"role":"system","content":"x"},{"role":"tool","content":"x"}]),
        ),
    ] {
        let mut invalid = snapshot();
        invalid[key] = bad;
        assert!(
            call(&mut db, json!({"kind":"start","snapshot":invalid})).is_err(),
            "{key}"
        );
    }
    let mut oversized = snapshot();
    oversized["userText"] = Value::String("x".repeat(32 << 20));
    let req: Request = serde_json::from_value(
        json!({"op":"narrative","action":{"kind":"start","snapshot":oversized}}),
    )?;
    assert!(db.run(req).is_err());
    let meta = start(&mut db)?;
    db.conn.execute(
        "UPDATE narrative_checkpoint SET payload=?1",
        [protection::protect(b"{}")?],
    )?;
    assert!(ticket(&mut db, "claim", &meta).is_err());
    assert_eq!(peek(&mut db)?, meta);
    ticket(&mut db, "discard", &meta)?;
    Ok(())
}

#[test]
fn narrative_clears_only_on_committed_restore() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    setup(&mut db)?;
    let meta = start(&mut db)?;
    let restore = json!({"op":"restore","changes":{},"messages":[input()],"keepUndo":false});
    let mut fail = restore.clone();
    fail["undo"] = json!({"id":"bad"});
    assert!(run(&mut db, fail).is_err());
    assert_eq!(peek(&mut db)?, meta);
    run(&mut db, restore)?;
    assert!(peek(&mut db)?.is_null());
    assert!(ticket(&mut db, "finish", &meta).is_err());
    let replace = json!({"op":"messagesReplace","messages":[input()]});
    let next = start(&mut db)?;
    run(&mut db, replace)?;
    assert!(ticket(&mut db, "claim", &next).is_err());
    Ok(())
}

#[test]
fn narrative_backup_strips_checkpoint_and_draft_but_keeps_live_run() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    setup(&mut db)?;
    db.conn
        .execute("INSERT INTO migrations(id) VALUES(40),(41)", [])?;
    let meta = start(&mut db)?;
    patch(&mut db, draft())?;
    let backup = run(&mut db, json!({"op":"fullBackup"}))?;
    assert_eq!(peek(&mut db)?, meta);
    assert_eq!(rows(&mut db)?[2], draft());
    let bytes = fs::read(
        dir.path()
            .join("backups")
            .join(backup["name"].as_str().unwrap()),
    )?;
    for needle in ["narrative_checkpoint", "private-draft"] {
        assert!(!bytes.windows(needle.len()).any(|w| w == needle.as_bytes()));
    }
    run(&mut db, json!({"op":"fullRestore","name":backup["name"]}))?;
    drop(db);
    let mut db = Database::open(dir.path())?;
    assert!(peek(&mut db)?.is_null());
    assert!(ticket(&mut db, "finish", &meta).is_err());
    assert_eq!(rows(&mut db)?.as_array().unwrap().last(), Some(&input()));
    Ok(())
}

#[test]
fn legacy_preview_migration_preserves_recoverable_narrative() -> Result<()> {
    for pending in [false, true] {
        let dir = tempfile::tempdir()?;
        let mut db = Database::open(dir.path())?;
        setup(&mut db)?;
        let meta = pending.then(|| start(&mut db)).transpose()?;
        db.conn.execute_batch(
            "CREATE TABLE agent_checkpoint(slot INTEGER PRIMARY KEY,header BLOB,payload BLOB);
             INSERT INTO game_state VALUES('drpg-agentrun','obsolete'),('drpg-agentskills','obsolete');",
        )?;
        if !pending {
            db.conn
                .execute("INSERT INTO agent_checkpoint VALUES(1,x'00',x'00')", [])?;
        }
        patch(
            &mut db,
            json!({"id":11,"role":"assistant","agentDraft":KEY,"content":"private-draft"}),
        )?;
        drop(db);
        let mut db = Database::open(dir.path())?;
        assert_eq!(
            run(&mut db, json!({"op":"info"}))?["hasPendingTurn"],
            pending
        );
        assert!(!db.conn.table_exists(None, "agent_checkpoint")?);
        let states = run(&mut db, json!({"op":"states"}))?;
        assert!(states.get("drpg-agentrun").is_none() && states.get("drpg-agentskills").is_none());
        assert_eq!(states["drpg-misc"], "压缩串🌌");
        if let Some(meta) = meta {
            assert_eq!(rows(&mut db)?[2], draft());
            let claimed = ticket(&mut db, "claim", &meta)?;
            ticket(&mut db, "finish", &claimed["meta"])?;
        }
        assert_eq!(rows(&mut db)?.as_array().unwrap().last(), Some(&input()));
    }
    Ok(())
}
