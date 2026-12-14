//! 子进程持有 SQLite 连接直接退出，跳过 Rust Drop、SQLite close 和正常的窗口关停流程。
use super::*;
use std::process::{self, Command};

const CHILD: &str = "LUNHUI_TEST_STORAGE_INTERRUPTION";
const INTERRUPTED: i32 = 73;

fn interrupt(root: &Path, point: &str) -> Result<()> {
    // 工作目录和场景标志均由父测试指定，绝不接受应用数据路径。
    fs::write(root.join(".interruption"), point)?;
    let mut child = Command::new(std::env::current_exe()?);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        child.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let output = child
        .current_dir(root)
        .env(CHILD, point)
        .args([
            "--exact",
            "storage::tests::recovery::interrupted_migration_can_retry",
            "--nocapture",
        ])
        .output()?;
    assert_eq!(
        output.status.code(),
        Some(INTERRUPTED),
        "{point} 子进程未到达预期退出点\n{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    Ok(())
}

fn action(op: &str, kind: &str, meta: &Value) -> Value {
    json!({"op":op,"action":{"kind":kind,"id":meta["id"],"revision":meta["revision"]}})
}

fn exit_during(point: &str) -> Result<()> {
    let root = std::env::current_dir()?;
    assert_eq!(fs::read_to_string(root.join(".interruption"))?, point);
    let mut db = Database::open(&root)?;
    match point {
        "migration" => {
            run(&mut db, json!({"op":"migrationBegin"}))?;
            run(
                &mut db,
                json!({"op":"migrationSlot", "slot":slot("uncommitted")}),
            )?;
        }
        "agent" | "narrative" => {
            seed(&mut db);
            run(
                &mut db,
                json!({"op":"messagesPatch","remove":[],"put":[narrative::input()]}),
            )?;
            let snapshot = if point == "agent" {
                checkpoints::snapshot()
            } else {
                narrative::snapshot()
            };
            run(
                &mut db,
                json!({"op":point,"action":{"kind":"start","snapshot":snapshot}}),
            )?;
            run(
                &mut db,
                json!({"op":"messagesPatch","remove":[],"put":[{
                    "id":11,"role":"assistant","agentDraft":snapshot["draftKey"],"content":"未完成"
                }]}),
            )?;
            // 模拟切档时状态、归档、对话和检查点都已替换，事务尚未提交。
            db.conn.execute_batch("BEGIN IMMEDIATE")?;
            let writer = db.story.writer(&root);
            write_states(
                &db.conn,
                Changes::from([("drpg-misc".into(), Some("新进度".into()))]),
            )?;
            replace_messages(&db.conn, writer, vec![json!({"id":99})])?;
            replace_archive(&db.conn, writer, vec![json!({"content":"新世界"})])?;
        }
        "finish-agent" | "finish-narrative" => {
            let op = &point["finish-".len()..];
            let meta = run(&mut db, json!({"op":op,"action":{"kind":"peek"}}))?;
            run(&mut db, action(op, "finish", &meta))?;
            // 票据已消费，前端尚未来得及补写任何内容。
            process::exit(INTERRUPTED);
        }
        "backup" => {
            let backup = run(&mut db, json!({"op":"fullList"}))?;
            run(
                &mut db,
                json!({"op":"fullRestore","name":backup[0]["name"]}),
            )?;
            assert!(db.retired);
            process::exit(INTERRUPTED);
        }
        _ => panic!("未知中断位置"),
    }
    assert!(!db.conn.is_autocommit());
    db.conn.cache_flush()?; // 把未提交的脏页推到 WAL，不能仅测试丢失内存中的修改。
    assert!(fs::metadata(root.join("game.sqlite3-wal"))?.len() > 32);
    process::exit(INTERRUPTED)
}

// 子进程只运行这一条测试。所有正常测试均由父进程持有临时目录直至验收结束。
#[test]
fn interrupted_migration_can_retry() -> Result<()> {
    if let Ok(point) = std::env::var(CHILD) {
        return exit_during(&point);
    }
    let dir = tempfile::tempdir()?;
    interrupt(dir.path(), "migration")?;
    let mut db = Database::open(dir.path())?;
    assert!(!db.migrated()?);
    assert_eq!(run(&mut db, json!({"op":"info"}))?["slots"], 0);
    seed(&mut db);
    assert_eq!(run(&mut db, json!({"op":"slotKeys"}))?, json!(["first"]));
    Ok(())
}

#[test]
fn interrupted_restore_keeps_pending_turn_and_finish_is_consumed_once() -> Result<()> {
    for op in ["agent", "narrative"] {
        let dir = tempfile::tempdir()?;
        interrupt(dir.path(), op)?;
        let mut db = Database::open(dir.path())?;
        assert_eq!(
            run(&mut db, json!({"op":"info","startup":true}))?["hasPendingTurn"],
            true
        );
        assert_eq!(
            run(&mut db, json!({"op":"states"}))?["drpg-misc"],
            "压缩串🌌"
        );
        assert_eq!(
            run(&mut db, json!({"op":"archive"}))?["rows"][0]["content"],
            "世界一"
        );
        assert_eq!(
            run(&mut db, json!({"op":"messages"}))?["rows"][2]["content"],
            "未完成"
        );
        let original = run(&mut db, json!({"op":op,"action":{"kind":"peek"}}))?;
        let claimed = run(&mut db, action(op, "claim", &original))?;
        assert_eq!(claimed["meta"]["revision"], 2);
        assert_eq!(claimed["snapshot"]["draftKey"], original["draftKey"]);
        assert!(run(&mut db, action(op, "finish", &original)).is_err());
        drop(db);
        interrupt(dir.path(), &format!("finish-{op}"))?;
        let mut db = Database::open(dir.path())?;
        assert_eq!(
            run(&mut db, json!({"op":"info","startup":true}))?["hasPendingTurn"],
            false
        );
        assert_eq!(
            run(&mut db, json!({"op":"messages"}))?["rows"]
                .as_array()
                .unwrap()
                .last(),
            Some(&narrative::input())
        );
        for kind in ["finish", "discard", "claim"] {
            assert!(run(&mut db, action(op, kind, &claimed["meta"])).is_err());
        }
    }
    Ok(())
}

#[test]
fn checkpoint_exit_checks_and_returns_the_paged_version() -> Result<()> {
    for op in ["agent", "narrative"] {
        let dir = tempfile::tempdir()?;
        let mut db = Database::open(dir.path())?;
        seed(&mut db);
        let snapshot = if op == "agent" {
            checkpoints::snapshot()
        } else {
            narrative::snapshot()
        };
        for kind in ["finish", "discard"] {
            run(
                &mut db,
                json!({"op":"messagesReplace","messages":[narrative::input()]}),
            )?;
            let meta = run(
                &mut db,
                json!({"op":op,"action":{"kind":"start","snapshot":snapshot}}),
            )?;
            let mut stop = action(op, kind, &meta);
            let before = history::version(&db.conn)?;
            stop["expected"] = json!(before);
            run(
                &mut db,
                json!({"op":"messagesPatch","remove":[],"put":[{
                    "id":11,"role":"assistant","content":"预览","agentDraft":meta["draftKey"]
                }]}),
            )?;
            assert!(run(&mut db, stop.clone()).is_err());
            assert_eq!(
                run(&mut db, json!({"op":op,"action":{"kind":"peek"}}))?,
                meta
            );
            assert_eq!(
                run(&mut db, json!({"op":"messages"}))?["rows"][1]["content"],
                "预览"
            );
            let latest = history::version(&db.conn)?;
            let mut wrong = action(op, "claim", &meta);
            wrong["expected"] = json!(latest);
            assert!(run(&mut db, wrong).is_err());
            stop["expected"] = json!(latest);
            let result = run(&mut db, stop.clone())?;
            assert_ne!(result["version"], latest);
            assert_eq!(result["version"], history::version(&db.conn)?);
            assert!(run(&mut db, stop).is_err());
            run(
                &mut db,
                json!({"op":"messagesPatchTail","firstId":10,"expected":result["version"],
                "put":[{"id":11,"role":"assistant","content":"正式正文"}],"remove":[]}),
            )?;
            assert_eq!(
                run(&mut db, json!({"op":"messages"}))?["rows"][1]["content"],
                "正式正文"
            );
        }
        run(
            &mut db,
            json!({"op":"messagesReplace","messages":[narrative::input()]}),
        )?;
        let meta = run(
            &mut db,
            json!({"op":op,"action":{"kind":"start","snapshot":snapshot}}),
        )?;
        let mut stop = action(op, "finish", &meta);
        let expected = history::version(&db.conn)?;
        stop["expected"] = json!(expected);
        assert_eq!(run(&mut db, stop)?, json!({"version":expected}));
    }
    Ok(())
}

#[test]
fn interrupted_after_backup_switch_reopens_the_restored_profile() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    seed(&mut db);
    run(
        &mut db,
        json!({"op":"library","action":"initialize","payload":{
            "worldBooks":[],"textWorldBooks":[],"textPresets":[]
        }}),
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
    run(&mut db, json!({"op":"fullBackup"}))?;
    run(
        &mut db,
        json!({"op":"statePatch","changes":{"drpg-misc":"另一局"}}),
    )?;
    drop(db);
    interrupt(dir.path(), "backup")?;
    let mut restored = Database::open(dir.path())?;
    assert_ne!(restored.path, dir.path().join("game.sqlite3"));
    assert!(dir.path().join("game.sqlite3").is_file());
    assert_eq!(
        run(&mut restored, json!({"op":"states"}))?["drpg-misc"],
        "压缩串🌌"
    );
    assert_eq!(
        run(
            &mut restored,
            json!({"op":"images","action":"get","payload":"player"})
        )?,
        DATA
    );
    Ok(())
}
