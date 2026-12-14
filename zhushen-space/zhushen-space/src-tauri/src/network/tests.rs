use super::*;
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    sync::mpsc,
    thread,
};

fn input(url: &str) -> ModelRequest {
    ModelRequest {
        url: url.into(),
        method: "POST".into(),
        headers: HashMap::from([
            ("authorization".into(), "Bearer test-key".into()),
            ("content-type".into(), "application/json".into()),
        ]),
        body: Some("{}".into()),
        kind: Kind::Background,
        min_gap_ms: 0,
    }
}

// 真实的本机 HTTP 服务。只用临时端口和虚构的请求内容。
fn server(reply: impl FnOnce(TcpStream) + Send + 'static) -> (String, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/chat", listener.local_addr().unwrap());
    let handle = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut reader = BufReader::new(&mut stream);
        let mut headers = String::new();
        while !headers.ends_with("\r\n\r\n") {
            assert_ne!(reader.read_line(&mut headers).unwrap(), 0);
        }
        assert!(headers.starts_with("POST /chat HTTP/1.1"));
        assert!(headers
            .to_lowercase()
            .contains("authorization: bearer test-key\r\n"));
        let mut body = [0u8; 2];
        reader.read_exact(&mut body).unwrap();
        assert_eq!(&body, b"{}");
        reply(stream);
    });
    (url, handle)
}

fn events() -> (
    Channel,
    tokio::sync::mpsc::UnboundedReceiver<InvokeResponseBody>,
) {
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    (
        Channel::new(move |event| {
            tx.send(event).unwrap();
            Ok(())
        }),
        rx,
    )
}

fn json_event(event: InvokeResponseBody) -> serde_json::Value {
    let InvokeResponseBody::Json(s) = event else {
        panic!("expected JSON")
    };
    serde_json::from_str(&s).unwrap()
}

#[tokio::test]
async fn streams_before_completion_without_decoding_split_utf8() {
    let (tx, rx) = mpsc::channel();
    let payload = "data: 轮回\n\n".as_bytes();
    let (url, handle) = server(move |mut stream| {
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\n\r\n",
            payload.len()
        )
        .unwrap();
        stream.write_all(&payload[..7]).unwrap();
        rx.recv_timeout(Duration::from_secs(5)).unwrap();
        stream.write_all(&payload[7..]).unwrap();
    });
    let net = Network::new().unwrap();
    let (channel, mut received) = events();
    let request = net.prepare(input(&url)).unwrap();
    let cancel = net.register(channel.id(), Kind::Background, 2).unwrap();
    let read = async {
        let head = json_event(received.recv().await.unwrap());
        assert_eq!(head["headers"]["content-type"], "text/event-stream");
        let mut raw = vec![];
        while let Some(event) = received.recv().await {
            match event {
                InvokeResponseBody::Raw(bytes) => {
                    raw.extend(bytes);
                    if raw.len() == 7 {
                        tx.send(()).unwrap();
                    }
                }
                _ => {
                    assert_eq!(json_event(event), json!({"done":true}));
                    break;
                }
            }
        }
        assert_eq!(raw, payload);
    };
    tokio::join!(
        net.run(&channel, cancel, net.transfer(request, &channel)),
        read
    );
    assert!(net.active.lock().unwrap().requests.is_empty());
    handle.join().unwrap();
}

#[tokio::test]
async fn preserves_error_status_and_body_but_no_cookies() {
    let (url, handle) = server(|mut stream| {
        stream.write_all(b"HTTP/1.1 429 Too Many Requests\r\nContent-Length: 2\r\nRetry-After: 3\r\nSet-Cookie: hidden\r\n\r\n{}").unwrap();
    });
    let net = Network::new().unwrap();
    let (channel, mut received) = events();
    net.transfer(net.prepare(input(&url)).unwrap(), &channel)
        .await
        .unwrap();
    let head = json_event(received.try_recv().unwrap());
    assert_eq!(head["status"], 429);
    assert_eq!(head["headers"], json!({"retry-after":"3"}));
    let mut body = Vec::new();
    while let Ok(InvokeResponseBody::Raw(chunk)) = received.try_recv() {
        body.extend(chunk);
    }
    assert_eq!(body, b"{}");
    handle.join().unwrap();
}

#[tokio::test]
async fn abort_drops_incomplete_http_response() {
    let (url, handle) = server(|mut stream| {
        stream
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 500\r\n\r\nstart")
            .unwrap();
        match stream.read(&mut [0u8; 1]) {
            Ok(0) => (),
            Err(e) if e.kind() == std::io::ErrorKind::ConnectionReset => (),
            result => panic!("connection was not closed: {result:?}"),
        }
    });
    let net = Network::new().unwrap();
    let (channel, mut received) = events();
    let request = net.prepare(input(&url)).unwrap();
    let cancel = net.register(channel.id(), Kind::Background, 2).unwrap();
    tokio::join!(
        net.run(&channel, cancel, net.transfer(request, &channel)),
        async {
            assert_eq!(json_event(received.recv().await.unwrap())["status"], 200);
            net.cancel(channel.id());
        }
    );
    assert!(net.active.lock().unwrap().requests.is_empty());
    tokio::task::spawn_blocking(|| handle.join().unwrap())
        .await
        .unwrap();
}

#[tokio::test]
async fn refuses_cross_origin_redirect() {
    let (url, handle) = server(|mut stream| {
        stream.write_all(b"HTTP/1.1 307 Temporary Redirect\r\nLocation: http://127.0.0.1:1/other\r\nContent-Length: 0\r\n\r\n").unwrap();
    });
    let net = Network::new().unwrap();
    let (channel, _) = events();
    let err = net
        .transfer(net.prepare(input(&url)).unwrap(), &channel)
        .await
        .unwrap_err();
    assert!(err.contains("重定向"));
    handle.join().unwrap();
}

#[test]
fn validates_request_before_connecting() {
    let net = Network::new().unwrap();
    for url in ["file:///C:/test", "https://key@host/", "not a url"] {
        assert!(net.prepare(input(url)).is_err());
    }
    let mut request = input("https://example.com/");
    request.headers.insert("cookie".into(), "sensitive".into());
    assert!(net.prepare(request).is_err());
}

#[tokio::test]
async fn reload_cancels_waiters_without_removing_reused_ids() {
    let net = Network::new().unwrap();
    let (channel, mut received) = events();
    let id = channel.id();
    let previous = net.register(id, Kind::Background, 51).unwrap();
    assert!(net.register(id, Kind::Narrative, 1).is_err());
    net.cancel_all();
    let new = net.register(id, Kind::Narrative, 1024).unwrap();
    net.run(&channel, previous, async { panic!("stale job ran") })
        .await;
    assert!(received.try_recv().is_err());
    assert_eq!(net.active.lock().unwrap().body_bytes, 1024);
    drop(new);
    assert_eq!(net.active.lock().unwrap().body_bytes, 0);
}

#[tokio::test]
async fn cancelled_gap_never_opens_a_connection() {
    let net = Network::new().unwrap();
    let (channel, mut received) = events();
    let id = channel.id();
    let registration = net.register(id, Kind::Background, 55).unwrap();
    let _previous = net.scheduler.acquire(Kind::Background, 0).await;
    let (tx, rx) = oneshot::channel();
    let task = async {
        tx.send(()).unwrap();
        let _permit = net.scheduler.acquire(Kind::Background, 60_000).await;
        panic!("cancelled job reached transfer")
    };
    tokio::join!(net.run(&channel, registration, task), async {
        rx.await.unwrap();
        net.cancel(id);
    });
    assert_eq!(net.active.lock().unwrap().body_bytes, 0);
    assert!(received.try_recv().is_err());
}

#[test]
fn reserve_capacity_for_foreground_and_bound_pending_payloads() {
    let net = Network::new().unwrap();
    let bytes = net.register(0, Kind::Auxiliary, MAX_BYTES).unwrap();
    assert!(net.register(1, Kind::Background, 1).is_err());
    assert!(net.register(1, Kind::Narrative, 1).is_ok());
    drop(bytes);
    let jobs: Vec<_> = (0..60)
        .map(|id| net.register(id, Kind::Background, 1).unwrap())
        .collect();
    assert!(net.register(60, Kind::Background, 1).is_err());
    assert!(net.register(61, Kind::Narrative, 1).is_ok());
    drop(jobs);
    assert_eq!(net.active.lock().unwrap().body_bytes, 0);
}

#[tokio::test]
async fn small_chunks_are_coalesced_without_changing_bytes() {
    let payload = "data: 轮回🌌\n\n".repeat(128);
    let mut wire =
        b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n"
            .to_vec();
    for byte in payload.bytes() {
        wire.extend_from_slice(b"1\r\n");
        wire.push(byte);
        wire.extend_from_slice(b"\r\n");
    }
    wire.extend_from_slice(b"0\r\n\r\n");
    let (url, handle) = server(move |mut stream| stream.write_all(&wire).unwrap());
    let net = Network::new().unwrap();
    let (channel, mut received) = events();
    net.transfer(net.prepare(input(&url)).unwrap(), &channel)
        .await
        .unwrap();
    assert_eq!(json_event(received.try_recv().unwrap())["status"], 200);
    let mut got = Vec::new();
    let mut chunks = 0;
    while let Ok(InvokeResponseBody::Raw(part)) = received.try_recv() {
        got.extend(part);
        chunks += 1;
    }
    handle.join().unwrap();
    assert_eq!(got, payload.as_bytes());
    eprintln!("stream HTTP chunks={} IPC chunks={chunks}", payload.len());
    assert!(chunks < payload.len() / 2);
}
