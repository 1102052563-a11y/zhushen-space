use super::*;
use crate::storage::Database;
use serde_json::{json, Value};

fn db() -> Result<Connection> {
    let db = Connection::open_in_memory()?;
    db.execute_batch(include_str!("../../schema.sql"))?;
    schema(&db)?;
    Ok(db)
}

fn call(db: &mut Connection, body: Value) -> Result<Value> {
    let action = serde_json::from_value(body)?;
    Ok(serde_json::from_str(&request(db, action)?)?)
}

fn row(k: &str, model: &str, vec: &[f32]) -> Value {
    json!({ "k":k, "model":model, "vec":vec })
}

#[test]
fn legacy_batches_are_retryable_and_cannot_overwrite_live_or_cleared_records() -> Result<()> {
    let mut db = db()?;
    let single = json!({"count":1,"migrated":false});
    assert_eq!(
        call(&mut db, json!({"kind":"status"}))?,
        json!({"count":0,"migrated":false})
    );
    let legacy = json!({"kind":"put","legacy":true,"rows":[row("k","a",&[1.0,0.0])]});
    assert_eq!(call(&mut db, legacy.clone())?, single);
    assert_eq!(call(&mut db, legacy.clone())?, single);
    let update = json!({"kind":"put","rows":[row("k","b",&[-1.0])]});
    assert_eq!(call(&mut db, update.clone())?, single);
    assert_eq!(call(&mut db, legacy.clone())?, single);
    assert_eq!(
        call(&mut db, json!({"kind":"present","keys":["k"],"model":"b"}))?,
        json!(["k"])
    );
    let ready = json!({"count":1,"migrated":true});
    assert_eq!(call(&mut db, json!({"kind":"migrated"}))?, ready);
    assert_eq!(call(&mut db, json!({"kind":"migrated"}))?, ready);
    assert_eq!(
        call(
            &mut db,
            json!({"kind":"put","legacy":true,"rows":[row("late","a",&[1.0])]})
        )?,
        ready
    );
    let empty = json!({"count":0,"migrated":true});
    assert_eq!(call(&mut db, json!({"kind":"clear"}))?, empty);
    assert_eq!(call(&mut db, legacy)?, empty);
    assert_eq!(call(&mut db, update)?, ready);
    Ok(())
}

#[test]
fn current_pool_model_and_dimension_are_hard_filters_and_ties_follow_input() -> Result<()> {
    let mut db = db()?;
    let values = [
        row("top", "m", &[1.0, 0.0]),
        row("a", "m", &[0.6, 0.8]),
        row("b", "m", &[0.6, -0.8]),
        row("outside", "m", &[1.0, 0.0]),
        row("another", "other", &[1.0, 0.0]),
        row("short", "m", &[1.0]),
        row("low", "m", &[0.0, 1.0]),
    ];
    call(&mut db, json!({"kind":"put","rows":values}))?;
    let bytes: Vec<u8> =
        db.query_row("SELECT vec FROM fact_vectors WHERE k='b'", [], |r| r.get(0))?;
    assert_eq!(
        bytes,
        [0.6_f32.to_le_bytes(), (-0.8_f32).to_le_bytes()].concat()
    );
    let keys = ["short", "another", "absent", "low", "b", "b", "a", "top"];
    let mut present = json!({"kind":"present","model":"m","keys":keys,"dim":2});
    assert_eq!(
        call(&mut db, present.clone())?,
        json!(["low", "b", "a", "top"])
    );
    present["dim"] = json!(1);
    assert_eq!(call(&mut db, present)?, json!(["short"]));
    let mut q =
        json!({"kind":"search","model":"m","query":[1,0],"keys":keys,"threshold":0.5,"topK":2});
    let second = f64::from(0.6_f32);
    assert_eq!(
        call(&mut db, q.clone())?,
        json!([{"key":"top","score":1.0},{"key":"b","score":second}])
    );
    q["topK"] = json!(100);
    q["threshold"] = json!(second);
    assert_eq!(
        call(&mut db, q.clone())?,
        json!([{"key":"top","score":1.0},{"key":"b","score":second},{"key":"a","score":second}])
    );
    q["keys"] = json!([]);
    assert_eq!(call(&mut db, q)?, json!([]));
    Ok(())
}

#[test]
fn validation_rejects_corrupt_vectors_and_invalid_writes_are_atomic() -> Result<()> {
    let mut db = db()?;
    let good = row("kept", "m", &[1.0]);
    call(&mut db, json!({"kind":"put","rows":[good.clone()]}))?;
    for bad in [
        row("", "m", &[1.0]),
        row("k", "", &[1.0]),
        row("k", "m", &[0.0]),
        row("k", "m", &[]),
        row("k", "m", &vec![1.0; MAX_DIM + 1]),
        row(&"k".repeat(257), "m", &[1.0]),
        row("k", "m\n", &[1.0]),
        json!({"k":"k","model":"m","vec":[1e100]}),
        json!({"k":"k","model":"m","vec":[1.0],"apiKey":"unused"}),
    ] {
        let write = json!({"kind":"put","rows":[row("kept","changed",&[1.0]),bad]});
        assert!(call(&mut db, write).is_err());
    }
    assert!(call(
        &mut db,
        json!({"kind":"put","rows":vec![good; MAX_BATCH+1]})
    )
    .is_err());
    assert_eq!(
        call(
            &mut db,
            json!({"kind":"present","keys":["kept"],"model":"m"})
        )?,
        json!(["kept"])
    );
    let q = json!({"kind":"search","model":"m","query":[1],"keys":["kept"],"threshold":0,"topK":1});
    for (field, bad) in [
        ("query", json!([])),
        ("query", json!([0])),
        ("query", json!([1e90])),
        ("topK", json!(0)),
        ("topK", json!(10001)),
        ("model", json!(" ")),
        ("keys", json!(["bad\0key"])),
    ] {
        let mut invalid = q.clone();
        invalid[field] = bad;
        assert!(call(&mut db, invalid).is_err());
    }
    assert!(call(
        &mut db,
        json!({"kind":"present","model":"m","keys":["kept"],"dim":0})
    )
    .is_err());
    db.execute("UPDATE fact_vectors SET vec=?1", [f32::NAN.to_le_bytes()])?;
    assert!(call(&mut db, q).is_err());
    assert!(dot(&[0; 3], &[1.0]).is_err());
    Ok(())
}

#[test]
fn prune_handles_empty_and_large_pools_and_keeps_migration_marker() -> Result<()> {
    let mut db = db()?;
    call(
        &mut db,
        json!({"kind":"put","rows":[row("used","m",&[1.0]),row("unused","m",&[1.0])]}),
    )?;
    call(&mut db, json!({"kind":"migrated"}))?;
    assert!(call(&mut db, json!({"kind":"prune","keys":[""]})).is_err());
    let mut keys: Vec<String> = (0..33_000).map(|i| i.to_string()).collect();
    keys.push("used".into());
    assert_eq!(
        call(&mut db, json!({"kind":"prune","keys":keys}))?,
        json!({"count":1,"migrated":true,"removed":1})
    );
    assert_eq!(
        call(
            &mut db,
            json!({"kind":"present","model":"m","keys":["used","unused"]})
        )?,
        json!(["used"])
    );
    assert_eq!(
        call(&mut db, json!({"kind":"prune","keys":[]}))?,
        json!({"count":0,"migrated":true,"removed":1})
    );
    Ok(())
}

#[test]
fn dense_pool_exact_search_across_sixteen_batches() -> Result<()> {
    // 取 Hadamard 矩阵的前 1000 行，任意两行点积为 0，自身点积为 1。
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    db.conn
        .execute("INSERT INTO migrations(id) VALUES(1)", [])?;
    let vector = |row: usize| -> Vec<f32> {
        (0usize..1024)
            .map(|col| {
                if (row & col).count_ones() % 2 == 0 {
                    0.03125
                } else {
                    -0.03125
                }
            })
            .collect()
    };
    let keys: Vec<_> = (0..1000).map(|i| format!("k{i}")).collect();
    for (batch, page) in keys.chunks(64).enumerate() {
        let rows = page
            .iter()
            .enumerate()
            .map(|(i, k)| VectorRow {
                k: k.clone(),
                model: "dense".into(),
                vec: vector(64 * batch + i),
            })
            .collect();
        request(
            &mut db.conn,
            Action::Put {
                rows,
                legacy: false,
            },
        )?;
    }
    drop(db);
    let mut db = Database::open(dir.path())?;
    let mut times = Vec::new();
    for target in [975, 301, 642, 805, 214, 11, 506] {
        let bytes = serde_json::to_vec(&json!({"op":"factVectors","action":{
            "kind":"search","model":"dense","topK":3,"threshold":0,
            "keys":keys,"query":vector(target)
        }}))?;
        let now = std::time::Instant::now();
        let result = db.run(serde_json::from_slice(&bytes)?)?;
        times.push(now.elapsed());
        assert_eq!(
            serde_json::from_str::<Value>(&result)?,
            json!([
                {"key":keys[target],"score":1.0},
                {"key":"k0","score":0.0},
                {"key":"k1","score":0.0}
            ])
        );
    }
    times.sort_unstable();
    eprintln!(
        "fact_vectors 1000 x 1024, 7 native searches, median {:?}",
        times[3],
    );
    Ok(())
}

#[test]
#[cfg(windows)]
fn restart_and_full_backup_restore_preserve_vectors_and_completion_marker() -> Result<()> {
    use crate::storage::Request;
    let dir = tempfile::tempdir()?;
    let mut db = Database::open(dir.path())?;
    db.conn
        .execute("INSERT INTO migrations(id) VALUES(1),(40),(41)", [])?;
    let call_app = |db: &mut Database, action: Value| -> Result<Value> {
        let request: Request = serde_json::from_value(json!({"op":"factVectors","action":action}))?;
        Ok(serde_json::from_str(&db.run(request)?)?)
    };
    call_app(
        &mut db,
        json!({"kind":"put","rows":[row("story","m",&[1.0])]}),
    )?;
    call_app(&mut db, json!({"kind":"migrated"}))?;
    drop(db);
    let mut db = Database::open(dir.path())?;
    let ready = json!({"count":1,"migrated":true});
    assert_eq!(call_app(&mut db, json!({"kind":"status"}))?, ready);
    let backup: Value = serde_json::from_str(&db.run(Request::FullBackup)?)?;
    call_app(&mut db, json!({"kind":"clear"}))?;
    db.run(Request::FullRestore {
        name: backup["name"].as_str().unwrap().to_owned(),
    })?;
    drop(db);
    let mut db = Database::open(dir.path())?;
    assert_eq!(call_app(&mut db, json!({"kind":"status"}))?, ready);
    assert_eq!(
        call_app(
            &mut db,
            json!({"kind":"search","model":"m","query":[1],"keys":["story"],"threshold":1,"topK":1})
        )?,
        json!([{"key":"story","score":1.0}])
    );
    Ok(())
}
