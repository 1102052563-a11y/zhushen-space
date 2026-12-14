use super::*;

const PREFIX: &str = "lunhui-img:v1:";

fn timeline(db: &mut Database) -> Result<Value> {
    Ok(run(db, json!({"op":"messages","deferImages":true}))?["rows"].take())
}

fn photo(db: &mut Database, token: &Value) -> Result<Value> {
    run(db, json!({"op":"storyImage","token":token}))
}

fn photos(db: &mut Database, tokens: Value) -> Result<Value> {
    run(db, json!({"op":"storyImages","tokens":tokens}))
}

#[test]
fn batch_order_errors_and_page_scope_match_single_image_reads() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let raw = "data:image/svg+xml,<svg id=\"星空\">\n</svg>";
    let encoded = "data:image/svg+xml,%3Csvg%2F%3E";
    let urls = json!([DATA, raw, encoded, "data:image/png;base64,-w"]);
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[{"id":3,"inputImages":urls}]}),
    )?;
    let handles = timeline(&mut db)?;
    let t = &handles[0]["inputImages"];
    let forged = format!("{PREFIX}{}", "Z".repeat(32));
    let tokens = json!([
        t[2],
        forged,
        t[0],
        t[3],
        "../game.sqlite3",
        t[1],
        t[0],
        t[2]
    ]);
    let expected = |db: &mut Database| -> Value {
        Value::Array(
            tokens
                .as_array()
                .unwrap()
                .iter()
                .map(|token| match photo(db, token) {
                    Ok(url) => json!({"url":url}),
                    Err(error) => json!({"error":error.to_string()}),
                })
                .collect(),
        )
    };
    assert!(photos(&mut db, json!([])).is_err());
    assert!(photos(&mut db, json!(vec![&t[0]; 9])).is_err());
    let batch = photos(&mut db, tokens.clone())?;
    assert_eq!(batch, expected(&mut db));
    assert_eq!(batch[0]["url"], encoded);
    assert_eq!(batch[2]["url"], DATA);
    assert_eq!(batch[3]["url"], urls[3]);
    assert_eq!(batch[5]["url"], raw);
    assert!(batch[1]["error"].is_string() && batch[4]["error"].is_string());
    assert_eq!(db.story.handle_count(), 4);

    let path = fs::read_dir(dir.path().join("images"))?
        .next()
        .unwrap()?
        .path();
    fs::write(path, b"corrupted")?;
    let damaged = photos(&mut db, tokens.clone())?;
    assert_ne!(damaged, batch);
    assert_eq!(damaged, expected(&mut db));
    run(&mut db, json!({"op":"info","startup":true}))?;
    let stale = photos(&mut db, tokens)?;
    assert!(stale
        .as_array()
        .unwrap()
        .iter()
        .all(|item| item["error"].is_string()));
    assert_eq!(db.story.handle_count(), 0);
    Ok(())
}

#[test]
fn batch_byte_budget_counts_json_escaping_and_returns_oversized_first_alone() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    const LIMIT: usize = 1024 * 1024;
    let prefix = "data:image/svg+xml,";
    let overhead = json!([{"url":DATA},{"url":prefix}]).to_string().len();
    let exact = format!("{prefix}{}", "a".repeat(LIMIT - overhead));
    let escaped = format!("{prefix}{}", "\"".repeat(LIMIT / 2));
    let large = format!("data:image/png;base64,{}", "YQAA".repeat(LIMIT / 4));
    let urls = json!([DATA, exact, escaped, large]);
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[{"id":1,"inputImages":urls}]}),
    )?;
    let rows = timeline(&mut db)?;
    let t = &rows[0]["inputImages"];
    let page = photos(&mut db, json!([t[0], t[1], t[0]]))?;
    assert_eq!(page.to_string().len(), LIMIT);
    assert_eq!(page, json!([{"url":DATA},{"url":exact}]));
    for i in [2usize, 3] {
        let first = photos(&mut db, json!([t[0], t[i], t[0]]))?;
        assert_eq!(first, json!([{"url":DATA}]));
        let second = photos(&mut db, json!([t[i], t[0]]))?;
        assert!(second.to_string().len() > LIMIT);
        assert_eq!(second, json!([{"url":urls[i]}]));
        assert_eq!(photo(&mut db, &t[i])?, urls[i]);
    }
    Ok(())
}

#[test]
fn repeated_swaps_and_restores_keep_only_the_current_pages_handles() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    for page in 0..8 {
        let mut handles = Vec::new();
        for i in 0..32 {
            let url = format!("data:image/svg+xml,<svg>{page}-{i}</svg>");
            let receipts = run(
                &mut db,
                json!({"op":"messagesPatch","remove":[],
                "compactImages":true,"put":[{"id":10,"role":"user","content":"换图",
                "images":[{"url":url}],"inputImages":[url]}]}),
            )?;
            let token = receipts[0][3].clone();
            assert_eq!(receipts[1][3], token);
            assert_eq!(timeline(&mut db)?[1]["inputImages"][0], token);
            if i < 2 {
                let rows = timeline(&mut db)?;
                run(
                    &mut db,
                    json!({"op":"slotPut","slot":{"id":i.to_string(),
                    "data":{"stores":{},"messages":rows}}}),
                )?;
            }
            handles.push((url, token));
        }
        for i in 0..16 {
            let id = (i % 2).to_string();
            let head = run(&mut db, json!({"op":"slotRestoreHead","id":id}))?;
            run(
                &mut db,
                json!({"op":"restoreSlot","id":id,"token":head["token"],
                "changes":head["stores"]}),
            )?;
            assert_eq!(timeline(&mut db)?[1]["images"][0]["url"], handles[i % 2].1);
            assert_eq!(db.story.handle_count(), 32);
        }
        // 同一页的回退、旧图预览和保存仍可能使用早先签发的令牌。
        run(&mut db, json!({"op":"trimCaches"}))?;
        let info = run(&mut db, json!({"op":"info"}))?;
        for (url, token) in &handles {
            assert_eq!(photo(&mut db, token)?, *url);
        }
        let changes = db.conn.total_changes();
        assert_eq!(run(&mut db, json!({"op":"info","startup":true}))?, info);
        assert_eq!(db.conn.total_changes(), changes);
        assert_eq!(db.story.handle_count(), 0);
        assert!(photo(&mut db, &handles[1].1).is_err());
        assert!(run(
            &mut db,
            json!({"op":"messagesPatch","remove":[2],
            "put":[{"id":10,"inputImages":[handles[1].1]}]})
        )
        .is_err());
        assert_eq!(
            run(&mut db, json!({"op":"messages"}))?["rows"][1]["inputImages"][0],
            handles[1].0
        );
    }
    let token = timeline(&mut db)?[1]["inputImages"][0].clone();
    assert_eq!(photo(&mut db, &token)?, "data:image/svg+xml,<svg>7-1</svg>");
    assert_eq!(db.story.handle_count(), 1);
    println!("8 page reloads, 256 swaps, 128 restores: 32 -> 0 handles per reload");
    Ok(())
}

#[test]
fn failed_deferred_read_drops_only_new_handles() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[{"id":1,"inputImages":[DATA]}]}),
    )?;
    let token = timeline(&mut db)?[0]["inputImages"][0].clone();
    let urls: Vec<_> = (0..128)
        .map(|i| format!("data:image/png;id={i};base64,YWJj"))
        .collect();
    run(
        &mut db,
        json!({"op":"messagesPatch","put":[{"id":2,"inputImages":urls}],"remove":[]}),
    )?;
    // 前两楼完成延迟引用后，最后一楼的内嵌图片解析失败。
    db.conn.execute(
        "INSERT INTO messages VALUES(3,?1)",
        [json!({"id":3,"content":"\u{1e}lunhui-images-v1:broken"}).to_string()],
    )?;
    for _ in 0..4 {
        assert!(timeline(&mut db)
            .unwrap_err()
            .to_string()
            .contains("图片引用格式损坏"));
        assert_eq!(db.story.handle_count(), 1);
        assert_eq!(photo(&mut db, &token)?, DATA);
    }
    db.conn.execute("DELETE FROM messages WHERE id=3", [])?;
    let rows = timeline(&mut db)?;
    assert_eq!(rows[0]["inputImages"][0], token);
    assert_eq!(db.story.handle_count(), 129);
    assert_eq!(photo(&mut db, &rows[1]["inputImages"][127])?, urls[127]);
    Ok(())
}

#[test]
fn failed_commit_discards_unreturned_receipts_for_both_patch_modes() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    run(
        &mut db,
        json!({"op":"messagesReplace","messages":[{"id":1,"inputImages":[DATA]}]}),
    )?;
    let before = timeline(&mut db)?;
    let version = history::version(&db.conn)?;
    // 延迟外键约束在生成回执之后、提交时才会失败。
    db.conn.execute_batch(
        "PRAGMA foreign_keys=ON;
         CREATE TEMP TABLE allowed(id INTEGER PRIMARY KEY);
         CREATE TEMP TABLE writes(id INTEGER REFERENCES allowed(id) DEFERRABLE INITIALLY DEFERRED);
         CREATE TEMP TRIGGER fail_commit AFTER INSERT ON main.messages
            BEGIN INSERT INTO writes VALUES(NEW.id); END;",
    )?;
    let put = json!([{"id":2,"inputImages":[DATA,"data:image/png;base64,ZGVm"]}]);
    for op in ["messagesPatch", "messagesPatchTail"] {
        let err = run(
            &mut db,
            json!({"op":op,"expected":version,"firstId":1,
            "put":put,"remove":[],"compactImages":true}),
        )
        .unwrap_err();
        assert!(err.to_string().contains("FOREIGN KEY"), "{err}");
        assert!(db.conn.is_autocommit());
        assert_eq!(db.story.handle_count(), 1);
        assert_eq!(history::version(&db.conn)?, version);
        assert_eq!(timeline(&mut db)?, before);
    }
    db.conn.execute_batch("DROP TRIGGER fail_commit")?;
    let receipts = run(
        &mut db,
        json!({"op":"messagesPatch","put":put,"remove":[],"compactImages":true}),
    )?;
    assert_eq!(receipts[0][3], before[0]["inputImages"][0]);
    assert_eq!(photo(&mut db, &receipts[1][3])?, put[0]["inputImages"][1]);
    assert_eq!(db.story.handle_count(), 2);
    Ok(())
}

#[test]
fn patch_receipts_only_return_persisted_session_tokens() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let message = json!({
        "id": 7,
        "content":"lunhui-img:v1: 是临时图片引用的前缀",
        "images":[
            {"url":"https://example.org/picture"},
            {"url":DATA, "prompt":"lunhui-img:v1:... 示例"},
            {"url":format!("{DATA} extra")}, {"url":"C:/local/private.png"}
        ],
        "inputImages":["https://example.org/input", DATA]
    });
    let legacy = json!({"op":"messagesPatch","put":[message],"remove":[2,10]});
    assert!(run(&mut db, legacy)?.is_null());
    let result = run(
        &mut db,
        json!({"op":"messagesPatch","compactImages":true,
        "put":[{"id":7,"images":[{"url":DATA}]},message,{"id":8,"content":"纯文字"}],"remove":[]}),
    )?;
    let token = result[0][3].clone();
    assert!(token.as_str().unwrap().starts_with(PREFIX));
    assert_eq!(
        result,
        json!([[7, "images", 1, token], [7, "inputImages", 1, token]])
    );
    assert_eq!(photo(&mut db, &token)?, DATA);
    assert_eq!(run(&mut db, json!({"op":"messages"}))?["rows"][0], message);
    assert_eq!(timeline(&mut db)?[0]["images"][1]["url"], token);
    let compact = timeline(&mut db)?;
    assert_eq!(
        run(
            &mut db,
            json!({"op":"messagesPatch","compactImages":true,"put":compact,"remove":[]})
        )?,
        result
    );
    assert_eq!(
        run(
            &mut db,
            json!({"op":"messagesPatch","compactImages":true,"put":[],"remove":[8]})
        )?,
        json!([])
    );
    assert!(run(
        &mut db,
        json!({"op":"messagesPatch","compactImages":true,
        "put":[{"id":8,"inputImages":["lunhui-img:v1:fake"]}],"remove":[7]})
    )
    .is_err());
    assert_eq!(
        run(&mut db, json!({"op":"messages"}))?["rows"],
        json!([message])
    );
    Ok(())
}

#[test]
fn handles_distinguish_encodings_and_leave_other_fields_intact() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let svg = "data:image/svg+xml,%3Csvg%3E%3C%2Fsvg%3E";
    let same_bytes = "data:image/jpeg;base64,YWJj";
    let original = json!([{
        "id":1, "content":format!("图 {DATA}。"), "extra":DATA,
        "images":[{"url":DATA,"prompt":"原文"}, {"url":"https://example.org/i"},
            {"url":format!("{DATA} 再见")}, DATA],
        "inputImages":[DATA,svg,same_bytes,"https://example.org/i"]
    }]);
    run(&mut db, json!({"op":"messagesReplace","messages":original}))?;
    let mut light = timeline(&mut db)?;
    assert_eq!(light, timeline(&mut db)?);
    let token = light[0]["images"][0]["url"].clone();
    let suffix = token.as_str().unwrap().strip_prefix(PREFIX).unwrap();
    assert_eq!(suffix.len(), 32);
    assert!(suffix
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')));
    assert_eq!(token, light[0]["inputImages"][0]);
    assert_ne!(token, light[0]["inputImages"][2]);
    assert_eq!(fs::read_dir(dir.path().join("images"))?.count(), 2);
    assert_eq!(photo(&mut db, &token)?, DATA);
    light[0]["images"][0]["url"] = json!(DATA);
    for i in 0..3 {
        light[0]["inputImages"][i] = photo(&mut db, &light[0]["inputImages"][i])?;
    }
    assert_eq!(light, original);
    assert_eq!(run(&mut db, json!({"op":"messages"}))?["rows"], original);
    Ok(())
}

#[test]
fn all_local_writes_keep_durable_references_and_exports_are_standalone() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let messages = json!([{"id":7,"inputImages":[DATA],"images":[{"url":DATA}]}]);
    run(&mut db, json!({"op":"messagesReplace","messages":messages}))?;
    let light = timeline(&mut db)?;
    let token = light[0]["inputImages"][0].clone();
    run(
        &mut db,
        json!({"op":"messagesPatch","put":light,"remove":[]}),
    )?;
    run(&mut db, json!({"op":"messagesReplace","messages":light}))?;
    run(&mut db, json!({"op":"archiveAppend","entries":light}))?;
    assert_eq!(
        run(&mut db, json!({"op":"archive"}))?["rows"][1]["images"][0]["url"],
        DATA
    );
    let mut save = slot("first");
    save["data"]["messages"] = light.clone();
    save["data"]["undo"] = json!({"stores":{},"messages":light});
    run(&mut db, json!({"op":"slotPut","slot":save}))?;
    assert_eq!(
        run(
            &mut db,
            json!({"op":"slotGet","id":"first","deferImages":true})
        )?,
        save
    );
    let mut undo = save.clone();
    undo["id"] = json!(UNDO);
    run(
        &mut db,
        json!({"op":"restore","messages":light,"changes":{},"keepUndo":false,"undo":undo,"images":{"player":token}}),
    )?;
    save["id"] = json!("third");
    run(&mut db, json!({"op":"slotAddMany","slots":[save]}))?;
    assert_eq!(fs::read_dir(dir.path().join("images"))?.count(), 1);
    for table in ["slots", "messages", "archive", "image_refs"] {
        let leaked: bool = db.conn.query_row(
            &format!("SELECT EXISTS(SELECT 1 FROM {table} WHERE instr(body,?1)>0)"),
            [PREFIX],
            |r| r.get(0),
        )?;
        assert!(!leaked, "{table}");
    }
    drop(db);
    let mut db = Database::open(dir.path())?;
    assert!(photo(&mut db, &token).is_err());
    assert!(run(&mut db, json!({"op":"messagesReplace","messages":light})).is_err());
    let slots = run(&mut db, json!({"op":"slotAll"}))?;
    assert_eq!(slots.as_array().unwrap().len(), 3);
    for s in slots.as_array().unwrap() {
        assert_eq!(s["data"]["messages"], messages);
        assert_eq!(s["data"]["undo"]["messages"], messages);
        assert_eq!(run(&mut db, json!({"op":"slotGet","id":s["id"]}))?, *s);
    }
    assert_eq!(run(&mut db, json!({"op":"messages"}))?["rows"], messages);
    let fresh = timeline(&mut db)?;
    assert_ne!(fresh, light);
    assert_eq!(photo(&mut db, &fresh[0]["inputImages"][0])?, DATA);
    Ok(())
}

#[test]
fn missing_image_does_not_block_text_or_slot_presence_checks() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let messages = json!([{"id":7,"content":"正文可读","images":[{"url":DATA}]}]);
    let mut save = slot("first");
    assert_eq!(
        run(&mut db, json!({"op":"slotHasChat","id":"missing"}))?,
        false
    );
    assert_eq!(
        run(&mut db, json!({"op":"slotHasChat","id":"first"}))?,
        false
    );
    save["data"]["messages"] = messages.clone();
    run(&mut db, json!({"op":"slotPut","slot":save}))?;
    run(&mut db, json!({"op":"messagesReplace","messages":messages}))?;
    let path = fs::read_dir(dir.path().join("images"))?
        .next()
        .unwrap()?
        .path();
    fs::rename(&path, dir.path().join("offline"))?;
    assert_eq!(
        run(&mut db, json!({"op":"slotHasChat","id":"first"}))?,
        true
    );
    let light = timeline(&mut db)?;
    let token = &light[0]["images"][0]["url"];
    assert_eq!(light[0]["content"], "正文可读");
    assert!(photo(&mut db, token).is_err());
    let deferred = run(
        &mut db,
        json!({"op":"slotGet","id":"first","deferImages":true}),
    )?;
    assert_eq!(deferred["data"]["messages"], light);
    run(
        &mut db,
        json!({"op":"messagesPatch","put":light,"remove":[]}),
    )?;
    run(&mut db, json!({"op":"slotPut","slot":deferred}))?;
    assert!(run(&mut db, json!({"op":"slotGet","id":"first"})).is_err());
    fs::write(&path, b"corrupt")?;
    assert!(photo(&mut db, token).is_err());
    fs::write(&path, b"abc")?;
    assert_eq!(photo(&mut db, token)?, DATA);
    Ok(())
}

#[test]
fn fake_handles_cannot_read_files_or_replace_existing_progress() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let forged = format!("{PREFIX}{}", "X".repeat(32));
    let messages = json!([{"id":7,"images":[{"url":forged}]}]);
    let mut bad = slot(UNDO);
    bad["data"]["undo"] = json!({"stores":{},"messages":messages});
    let mut keyed = json!({"id":10,"meta":{}});
    keyed["meta"][&forged] = json!("临时键");
    assert!(run(
        &mut db,
        json!({"op":"messagesPatch","put":[keyed],"remove":[]})
    )
    .is_err());
    for name in [
        forged.as_str(),
        "../game.sqlite3",
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    ] {
        assert!(photo(&mut db, &json!(name)).is_err());
    }
    assert!(run(
        &mut db,
        json!({"op":"messagesPatch","put":messages,"remove":[2]})
    )
    .is_err());
    assert!(run(&mut db,json!({"op":"restore","messages":[],"changes":{"drpg-misc":"错误"},"undo":bad,"keepUndo":false})).is_err());
    assert!(run(&mut db, json!({"op":"slotPut","slot":bad})).is_err());
    assert!(run(
        &mut db,
        json!({"op":"slotAddMany","slots":[slot("new"),bad]})
    )
    .is_err());
    assert!(run(
        &mut db,
        json!({"op":"statePatch","changes":{"drpg-misc":format!("内嵌 {forged}")}})
    )
    .is_err());
    assert_eq!(run(&mut db, json!({"op":"slotKeys"}))?, json!(["first"]));
    assert_eq!(
        run(&mut db, json!({"op":"states"}))?["drpg-misc"],
        "压缩串🌌"
    );
    assert_eq!(run(&mut db, json!({"op":"messages"}))?["rows"][0]["id"], 2);
    Ok(())
}

#[test]
fn deferred_story_ipc_bytes() -> Result<()> {
    fn measure(db: &mut Database, defer_images: bool) -> Result<(usize, usize)> {
        let (mut pages, mut bytes, mut count, mut cursor) = (0, 0, 0, None);
        loop {
            let raw = db.run(Request::Messages {
                cursor,
                defer_images,
            })?;
            pages += 1;
            bytes += raw.len();
            let page: Value = serde_json::from_str(&raw)?;
            count += page["rows"].as_array().unwrap().len();
            cursor = serde_json::from_value(page["next"].clone())?;
            if cursor.is_none() {
                break;
            }
        }
        assert_eq!(count, 32);
        Ok((pages, bytes))
    }
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    let data = format!("data:image/png;base64,{}", "YWJj".repeat(131072));
    let messages = (0..32)
        .map(|id| json!({"id":id,"content":"楼层正文","images":[{"url":data}]}))
        .collect();
    db.run(Request::MessagesReplace { messages })?;
    let before = measure(&mut db, false)?;
    let after = measure(&mut db, true)?;
    eprintln!("story IPC (pages, total bytes) 32 rows: eager={before:?} deferred={after:?}");
    assert_eq!(after.0, 1);
    assert!(after.1 * 1000 < before.1);
    Ok(())
}
