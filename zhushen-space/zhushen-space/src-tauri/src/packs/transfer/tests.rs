use super::*;
use std::{
    fs,
    io::{BufRead, BufReader},
    net::TcpListener,
    sync::atomic::AtomicU64,
    thread,
};

fn pack(data: &[&[u8]]) -> Pack {
    let mut offset = 0u64;
    let files = data
        .iter()
        .enumerate()
        .map(|(i, part)| {
            let length = part.len() as u64;
            let hash = hex(&Sha256::digest(part));
            let entry = Entry {
                path: format!("{i}.txt"),
                offset,
                length,
                size: length,
                gzip: false,
                sha256: hash.clone(),
                stored_hash: hash,
            };
            offset += length;
            entry
        })
        .collect();
    let sha256 = hex(&Sha256::digest(data.concat()));
    Pack {
        id: "wiki".into(),
        version: sha256[..16].to_owned(),
        files,
        size: offset,
        sha256,
    }
}

struct Mock {
    source: Source,
    server: thread::JoinHandle<Vec<String>>,
}

// 每条响应都显式关连接，可以核对发出请求的次数、顺序和精确 Range。
fn mock(replies: Vec<&'static str>) -> Mock {
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let url = format!("http://{}/wiki.lhpack", listener.local_addr().unwrap());
    let source = Source::Remote(
        Client::builder()
            .no_proxy()
            .connect_timeout(Duration::from_secs(2))
            .read_timeout(Duration::from_secs(2))
            .build()
            .unwrap(),
        url,
    );
    let server = thread::spawn(move || {
        let mut ranges = vec![];
        listener.set_nonblocking(true).unwrap();
        for reply in replies {
            let start = Instant::now();
            let mut stream = loop {
                if let Ok((s, _)) = listener.accept() {
                    break s;
                }
                assert!(start.elapsed() < Duration::from_secs(5));
                thread::sleep(Duration::from_millis(2));
            };
            stream.set_nonblocking(false).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut range = String::new();
            for line in BufReader::new(&mut stream).lines() {
                let line = line.unwrap().to_ascii_lowercase();
                if line.is_empty() {
                    break;
                }
                if let Some(v) = line.strip_prefix("range: ") {
                    range = v.to_string();
                }
            }
            ranges.push(range);
            write!(stream, "HTTP/1.1 {reply}").unwrap();
        }
        ranges
    });
    Mock { source, server }
}

const FULL: &str = "200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\n0123456789";
const REST: &str = "206 Partial Content\r\nContent-Range: bytes 5-9/10\r\nContent-Length: 5\r\nConnection: close\r\n\r\n56789";

#[tokio::test]
async fn incrementally_combines_reordered_old_and_missing_runs() {
    let dir = tempfile::tempdir().unwrap();
    let old = dir.path().join("old");
    let part = dir.path().join("next.part");
    let prev = pack(&[b"89", b"34", b"01", b"67"]);
    fs::write(&old, b"89xx0167").unwrap(); // 34 在旧包中已经损坏，连续缺片只申请一次
    let next = pack(&[b"01", b"2", b"34", b"", b"5", b"67", b"89"]);
    let m = mock(vec!["206 Partial Content\r\nContent-Range: bytes 2-5/10\r\nContent-Length: 4\r\nConnection: close\r\n\r\n2345"]);
    let reused = AtomicU64::new(0);
    prepare(
        &next,
        &part,
        m.source,
        Some((&prev, &old)),
        &AtomicBool::new(false),
        |_, n| reused.store(n, Ordering::Relaxed),
    )
    .await
    .unwrap();
    assert_eq!(m.server.join().unwrap(), ["bytes=2-5"]);
    assert_eq!(reused.load(Ordering::Relaxed), 6);
    assert_eq!(fs::read(part).unwrap(), b"0123456789");
    assert_eq!(fs::read(old).unwrap(), b"89xx0167");
}

#[tokio::test]
async fn resumes_inside_last_piece_after_disconnect() {
    let dir = tempfile::tempdir().unwrap();
    let part = dir.path().join("pack.part");
    let p = pack(&[b"012", b"3456789"]);
    let m = mock(vec![
        "200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\n01234",
    ]);
    let cancel = AtomicBool::new(false);
    assert!(prepare(&p, &part, m.source, None, &cancel, |_, _| {})
        .await
        .is_err());
    assert_eq!(m.server.join().unwrap(), [""]);
    assert_eq!(fs::read(&part).unwrap(), b"01234");
    let m = mock(vec![REST]);
    let reused = AtomicU64::new(0);
    prepare(&p, &part, m.source, None, &cancel, |_, n| {
        reused.store(n, Ordering::Relaxed)
    })
    .await
    .unwrap();
    assert_eq!(m.server.join().unwrap(), ["bytes=5-9"]);
    assert_eq!(reused.load(Ordering::Relaxed), 5);
    assert_eq!(fs::read(part).unwrap(), b"0123456789");
}

#[tokio::test]
async fn invalid_prefix_is_repaired_at_piece_boundary() {
    let dir = tempfile::tempdir().unwrap();
    let part = dir.path().join("pack.part");
    fs::write(&part, b"012xx").unwrap();
    let m = mock(vec![REST,"206 Partial Content\r\nContent-Range: bytes 3-7/10\r\nContent-Length: 5\r\nConnection: close\r\n\r\n34567"]);
    let reused = AtomicU64::new(0);
    prepare(
        &pack(&[b"012", b"34567", b"89"]),
        &part,
        m.source,
        None,
        &AtomicBool::new(false),
        |_, n| reused.store(n, Ordering::Relaxed),
    )
    .await
    .unwrap();
    assert_eq!(m.server.join().unwrap(), ["bytes=5-9", "bytes=3-7"]);
    assert_eq!(reused.load(Ordering::Relaxed), 3);
    assert_eq!(fs::read(part).unwrap(), b"0123456789");
}

#[tokio::test]
async fn handles_ignored_or_refused_range_without_appending_whole_file() {
    for reject in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("pack.part");
        fs::write(&part, b"01234").unwrap();
        let replies = if reject {
            vec![
                "416 Not satisfiable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                FULL,
            ]
        } else {
            vec![FULL]
        };
        let m = mock(replies);
        prepare(
            &pack(&[b"0123456789"]),
            &part,
            m.source,
            None,
            &AtomicBool::new(false),
            |_, _| {},
        )
        .await
        .unwrap();
        let ranges = m.server.join().unwrap();
        assert_eq!(
            ranges,
            if reject {
                vec!["bytes=5-9", ""]
            } else {
                vec!["bytes=5-9"]
            }
        );
        assert_eq!(fs::read(part).unwrap(), b"0123456789");
    }
}

#[tokio::test]
async fn rejects_bad_ranges_status_and_length_before_writing() {
    let dir = tempfile::tempdir().unwrap();
    let part = dir.path().join("pack.part");
    fs::write(&part, b"01234").unwrap();
    for reply in [
        "206 Partial Content\r\nContent-Range: bytes 5-9/11\r\nContent-Length: 5\r\nConnection: close\r\n\r\n56789",
        "206 Partial Content\r\nContent-Range: bytes 4-8/10\r\nContent-Length: 5\r\nConnection: close\r\n\r\n56789",
        "206 Partial Content\r\nContent-Range: bytes 5-9/10\r\nContent-Length: 6\r\nConnection: close\r\n\r\n567890",
        "200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\n56789",
        "403 Forbidden\r\nContent-Length: 10\r\nConnection: close\r\n\r\n0123456789",
    ] {
        let m = mock(vec![reply]);
        assert!(prepare(&pack(&[b"0123456789"]), &part, m.source, None, &AtomicBool::new(false), |_, _| {}).await.is_err());
        assert_eq!(m.server.join().unwrap(), ["bytes=5-9"]);
        assert_eq!(fs::read(&part).unwrap(), b"01234");
    }
}

#[tokio::test]
async fn local_repair_keeps_valid_part_and_checks_total_and_individual_hashes() {
    let dir = tempfile::tempdir().unwrap();
    let part = dir.path().join("pack.part");
    let source = dir.path().join("offline.lhpack");
    let p = pack(&[b"abc", b"def", b"ghi"]);
    fs::write(&part, b"abc___ghi").unwrap();
    fs::write(&source, b"abc___ghi").unwrap();
    let cancel = AtomicBool::new(false);
    let src = || Source::Local(source.clone());
    assert_eq!(
        prepare(&p, &part, src(), None, &cancel, |_, _| {})
            .await
            .unwrap_err(),
        BAD_HASH
    );
    // 离线源只需要提供缺失的片段，最终结果必须逐片及整包校验。
    fs::write(&source, b"___def___").unwrap();
    let reused = AtomicU64::new(0);
    prepare(&p, &part, src(), None, &cancel, |_, n| {
        reused.store(n, Ordering::Relaxed)
    })
    .await
    .unwrap();
    assert_eq!(reused.load(Ordering::Relaxed), 6);
    assert_eq!(fs::read(&part).unwrap(), b"abcdefghi");
    let mut corrupt = p.clone();
    corrupt.sha256 = "0".repeat(64);
    assert_eq!(
        prepare(&corrupt, &part, src(), None, &cancel, |_, _| {})
            .await
            .unwrap_err(),
        BAD_HASH
    );
    fs::remove_file(&source).unwrap();
    prepare(&p, &part, src(), None, &cancel, |_, _| {})
        .await
        .unwrap();
}

#[tokio::test]
async fn cancel_preserves_part_and_links_are_rejected() {
    let dir = tempfile::tempdir().unwrap();
    let part = dir.path().join("pack.part");
    let source = dir.path().join("offline.lhpack");
    fs::write(&source, b"0123456789").unwrap();
    fs::write(&part, b"01234").unwrap();
    let cancel = AtomicBool::new(true);
    let p = pack(&[b"0123456789"]);
    let local = || Source::Local(source.clone());
    assert_eq!(
        prepare(&p, &part, local(), None, &cancel, |_, _| {})
            .await
            .unwrap_err(),
        CANCELLED
    );
    assert_eq!(fs::read(&part).unwrap(), b"01234");
    cancel.store(false, Ordering::Release);
    let link = dir.path().join("linked");
    fs::hard_link(&part, &link).unwrap();
    assert!(prepare(&p, &part, local(), None, &cancel, |_, _| {})
        .await
        .is_err());
    assert_eq!(fs::read(&link).unwrap(), b"01234");
}

#[tokio::test]
async fn pause_interrupts_pending_network_read() {
    let dir = tempfile::tempdir().unwrap();
    let part = dir.path().join("pack.part");
    fs::write(&part, b"01234").unwrap();
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let url = format!("http://{}/wiki.lhpack", listener.local_addr().unwrap());
    let source = Source::Remote(Client::builder().no_proxy().build().unwrap(), url);
    let cancel = AtomicBool::new(false);
    let (ready, headers) = tokio::sync::oneshot::channel();
    let (finish, wait) = std::sync::mpsc::channel();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        for line in BufReader::new(&mut stream).lines() {
            if line.unwrap().is_empty() {
                break;
            }
        }
        stream.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 5-9/10\r\nContent-Length: 5\r\nConnection: close\r\n\r\n").unwrap();
        ready.send(()).unwrap();
        wait.recv_timeout(Duration::from_secs(4)).unwrap();
    });
    let p = pack(&[b"0123456789"]);
    let (result, _) = tokio::join!(
        prepare(&p, &part, source, None, &cancel, |_, _| {}),
        async {
            headers.await.unwrap();
            tokio::time::sleep(Duration::from_millis(50)).await;
            cancel.store(true, Ordering::Release);
        }
    );
    finish.send(()).unwrap();
    server.join().unwrap();
    assert_eq!(result.unwrap_err(), CANCELLED);
    assert_eq!(fs::read(&part).unwrap(), b"01234");
}

#[test]
fn thousands_of_tiny_gaps_are_bounded() {
    let mut plan = Plan::default();
    for i in 0..10000 {
        plan.push(
            i..i + 1,
            if i % 2 == 0 {
                Origin::Fetch
            } else {
                Origin::Part
            },
        );
    }
    plan.coalesce();
    assert_eq!(
        plan.jobs
            .iter()
            .filter(|j| matches!(j.origin, Origin::Fetch))
            .count(),
        32
    );
    assert_eq!(
        plan.jobs
            .iter()
            .map(|j| j.span.end - j.span.start)
            .sum::<u64>(),
        10000
    );
}
