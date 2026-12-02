use futures_util::StreamExt;
use hyper::header::{CACHE_CONTROL, CONTENT_LENGTH, CONTENT_TYPE};
use hyper::{Body, Request, Response, StatusCode};
use reqwest::Client;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

pub const MAX_UPLOAD_SIZE_BYTES: u64 = 52_428_800; // 50 MB
pub const BACKEND_TARGET_URL: &str = "http://127.0.0.1:5055";

/// The error type of the size-limited request body stream.
type UploadStreamError = Box<dyn std::error::Error + Send + Sync>;

#[derive(Clone)]
pub struct ApiProxyService {
    client: Client,
    target_base: String,
    /// Ceiling for upload bodies. A field rather than a use of
    /// [`MAX_UPLOAD_SIZE_BYTES`] everywhere so tests can exercise the cutoff
    /// without pushing 50 MB through a socket.
    max_upload_bytes: u64,
}

impl ApiProxyService {
    pub fn new() -> Self {
        Self {
            client: Client::builder()
                .tcp_nodelay(true)
                .build()
                .unwrap_or_default(),
            target_base: BACKEND_TARGET_URL.to_string(),
            max_upload_bytes: MAX_UPLOAD_SIZE_BYTES,
        }
    }

    /// Reverse proxies incoming HTTP requests to the loopback FastAPI backend.
    pub async fn handle_request(&self, req: Request<Body>) -> Result<Response<Body>, hyper::Error> {
        let path_and_query = req
            .uri()
            .path_and_query()
            .map(|pq| pq.as_str())
            .unwrap_or("");
        let target_url = format!("{}{}", self.target_base, path_and_query);

        let (parts, body) = req.into_parts();
        let content_length = parts
            .headers
            .get(CONTENT_LENGTH)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<u64>().ok());
        let upload_limited =
            parts.uri.path() == "/api/sources/upload" || parts.method == hyper::Method::POST;
        if upload_limited && content_length.is_some_and(|length| length > self.max_upload_bytes) {
            return Ok(json_error(
                StatusCode::PAYLOAD_TOO_LARGE,
                upload_too_large(self.max_upload_bytes),
            ));
        }

        let mut builder = self.client.request(parts.method, &target_url);
        for (name, value) in &parts.headers {
            if name != hyper::header::HOST {
                builder = builder.header(name, value);
            }
        }
        // A declared length is a promise, not a fact: the stream is counted
        // regardless, so an undeclared or lying upload is cut off at the same
        // ceiling.
        let observed = Arc::new(AtomicU64::new(0));
        let body = if upload_limited {
            reqwest::Body::wrap_stream(upload_size_limited(
                body,
                self.max_upload_bytes,
                Arc::clone(&observed),
            ))
        } else {
            reqwest::Body::wrap_stream(body)
        };
        let builder = builder.body(body);

        match builder.send().await {
            Ok(upstream_res) => {
                let status = upstream_res.status();
                let mut res_builder = Response::builder().status(status);

                let is_sse = upstream_res
                    .headers()
                    .get(CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .map(|s| s.contains("text/event-stream"))
                    .unwrap_or(false);

                for (k, v) in upstream_res.headers().iter() {
                    res_builder = res_builder.header(k, v);
                }

                if is_sse {
                    // Force unbuffered headers for SSE streams
                    res_builder = res_builder
                        .header(CACHE_CONTROL, "no-cache")
                        .header("X-Accel-Buffering", "no");

                    let stream = upstream_res.bytes_stream().map(|chunk_res| {
                        chunk_res.map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))
                    });

                    let body = Body::wrap_stream(stream);
                    Ok(res_builder.body(body).unwrap())
                } else {
                    let bytes = upstream_res.bytes().await.unwrap_or_default();
                    Ok(res_builder.body(Body::from(bytes)).unwrap())
                }
            }
            Err(_) => {
                // A body that crossed the ceiling aborted the request in
                // flight; that is a client payload problem, not an upstream
                // failure.
                if observed.load(Ordering::Relaxed) > self.max_upload_bytes {
                    Ok(json_error(
                        StatusCode::PAYLOAD_TOO_LARGE,
                        upload_too_large(self.max_upload_bytes),
                    ))
                } else {
                    Ok(json_error(
                        StatusCode::BAD_GATEWAY,
                        serde_json::json!({"error": "UPSTREAM_CONNECTION_FAILED"}),
                    ))
                }
            }
        }
    }
}

fn upload_too_large(max_bytes: u64) -> serde_json::Value {
    serde_json::json!({
        "error": format!("Payload Too Large: File size exceeds maximum limit of {max_bytes} bytes")
    })
}

/// Wraps a request body so a stream that crosses `max_bytes` aborts instead of
/// forwarding an oversized payload.
///
/// The running total is published through `observed` so a failed dispatch can
/// tell "the client streamed too much" from "the upstream was unreachable".
fn upload_size_limited(
    body: Body,
    max_bytes: u64,
    observed: Arc<AtomicU64>,
) -> impl futures_util::Stream<Item = Result<hyper::body::Bytes, UploadStreamError>> {
    body.map(move |chunk| {
        let bytes = chunk?;
        let total = observed.fetch_add(bytes.len() as u64, Ordering::Relaxed) + bytes.len() as u64;
        if total > max_bytes {
            return Err(UploadStreamError::from("upload exceeds the maximum size"));
        }
        Ok(bytes)
    })
}

fn json_error(status: StatusCode, error: serde_json::Value) -> Response<Body> {
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(error.to_string()))
        .expect("valid proxy error response")
}

#[cfg(test)]
mod diagnostic_tests {
    use super::*;
    use hyper::service::{make_service_fn, service_fn};
    use std::convert::Infallible;
    use std::net::TcpListener;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    const REQUEST_PATH: &str = "/api/search?query=SYNTHETIC_RECORD&token=SYNTHETIC_TOKEN";

    async fn request_through_proxy(target: std::net::SocketAddr) -> (StatusCode, String) {
        request_through_proxy_with_limit(target, MAX_UPLOAD_SIZE_BYTES).await
    }

    async fn request_through_proxy_with_limit(
        target: std::net::SocketAddr,
        max_upload_bytes: u64,
    ) -> (StatusCode, String) {
        let proxy = ApiProxyService {
            client: Client::builder().no_proxy().timeout(std::time::Duration::from_secs(5)).build().unwrap(),
            target_base: format!("http://{}", target),
            max_upload_bytes,
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = listener.local_addr().unwrap();
        let server = hyper::Server::from_tcp(listener).unwrap().serve(make_service_fn(move |_| {
            let proxy = proxy.clone();
            async move {
                Ok::<_, Infallible>(service_fn(move |request| {
                    let proxy = proxy.clone();
                    async move { proxy.handle_request(request).await }
                }))
            }
        }));
        let task = tokio::spawn(server);
        let response = Client::builder().no_proxy().timeout(std::time::Duration::from_secs(5)).build().unwrap()
            .get(format!("http://{}{}", address, REQUEST_PATH))
            .send().await.unwrap();
        let status = response.status();
        let body = response.text().await.unwrap();
        task.abort();
        (status, body)
    }

    fn assert_safe_failure(status: StatusCode, body: &str) {
        assert_eq!(status, StatusCode::BAD_GATEWAY);
        assert!(!body.contains("SYNTHETIC"), "Request data escaped into a host-generated error");
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(body).unwrap(),
            serde_json::json!({"error": "UPSTREAM_CONNECTION_FAILED"})
        );
    }

    #[tokio::test]
    async fn connection_failure_does_not_echo_request_url() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        drop(listener);
        let (status, body) = request_through_proxy(address).await;
        assert_safe_failure(status, &body);
    }

    #[tokio::test]
    async fn malformed_upstream_does_not_echo_request_or_protocol_errors() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let upstream = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = [0; 4096];
            let _ = stream.read(&mut request).await.unwrap();
            stream.write_all(b"SYNTHETIC_EXCEPTION invalid HTTP response\r\n\r\n").await.unwrap();
        });
        let (status, body) = request_through_proxy(address).await;
        upstream.await.unwrap();
        assert_safe_failure(status, &body);
    }

    #[tokio::test]
    async fn successful_backend_content_is_preserved() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = listener.local_addr().unwrap();
        let server = hyper::Server::from_tcp(listener).unwrap().serve(make_service_fn(|_| async {
            Ok::<_, Infallible>(service_fn(|request: Request<Body>| async move {
                assert_eq!(request.uri().path_and_query().unwrap().as_str(), REQUEST_PATH);
                Ok::<_, Infallible>(Response::builder()
                    .header(CONTENT_TYPE, "application/json")
                    .body(Body::from(r#"{"result":"SYNTHETIC_RECORD"}"#)).unwrap())
            }))
        }));
        let upstream = tokio::spawn(server);
        let (status, body) = request_through_proxy(address).await;
        upstream.abort();
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, r#"{"result":"SYNTHETIC_RECORD"}"#);
    }

    async fn start_proxy(
        target: std::net::SocketAddr,
        max_upload_bytes: u64,
    ) -> (std::net::SocketAddr, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = listener.local_addr().unwrap();
        let server = hyper::Server::from_tcp(listener).unwrap().serve(make_service_fn(move |_| {
            let proxy = ApiProxyService {
                client: Client::builder().no_proxy().timeout(std::time::Duration::from_secs(5)).build().unwrap(),
                target_base: format!("http://{}", target),
                max_upload_bytes,
            };
            async move {
                Ok::<_, Infallible>(service_fn(move |request| {
                    let proxy = proxy.clone();
                    async move { proxy.handle_request(request).await }
                }))
            }
        }));
        let task = tokio::spawn(async move {
            let _ = server.await;
        });
        (address, task)
    }

    /// A live upstream that swallows the request body and never answers,
    /// forcing the proxy to fail by its own body-size cutoff rather than by
    /// connection state.
    async fn silent_upstream() -> (std::net::SocketAddr, tokio::task::JoinHandle<()>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let task = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut sink = [0u8; 4096];
            // Read until the proxy tears the connection down mid-body.
            loop {
                match stream.read(&mut sink).await {
                    Ok(0) | Err(_) => break,
                    Ok(_) => continue,
                }
            }
        });
        (address, task)
    }

    fn assert_payload_too_large(status: StatusCode, body: &str) {
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
        let parsed: serde_json::Value = serde_json::from_str(body).unwrap();
        assert!(
            parsed["error"].as_str().unwrap().starts_with("Payload Too Large:"),
            "unexpected 413 body: {body}"
        );
    }

    #[tokio::test]
    async fn upload_over_declared_limit_is_rejected() {
        let (upstream, upstream_task) = silent_upstream().await;
        let (address, task) = start_proxy(upstream, 16).await;
        let response = Client::builder().no_proxy().timeout(std::time::Duration::from_secs(5)).build().unwrap()
            .post(format!("http://{address}/api/sources/upload"))
            .body("x".repeat(64))
            .send().await.unwrap();
        let status = response.status();
        let body = response.text().await.unwrap();
        task.abort();
        upstream_task.abort();
        assert_payload_too_large(status, &body);
    }

    #[tokio::test]
    async fn upload_over_streamed_limit_without_declared_length_is_rejected() {
        // No Content-Length is declared: the body is sent chunked, so counting
        // the streamed bytes is the only defense.
        let (upstream, upstream_task) = silent_upstream().await;
        let (address, task) = start_proxy(upstream, 16).await;
        let chunks = futures_util::stream::iter(vec![
            Ok::<&'static str, std::io::Error>("8-bytes-"),
            Ok("8-bytes-"),
            Ok("8-bytes-that-cross"),
        ]);
        let response = Client::builder().no_proxy().timeout(std::time::Duration::from_secs(5)).build().unwrap()
            .post(format!("http://{address}/api/sources/upload"))
            .body(reqwest::Body::wrap_stream(chunks))
            .send().await.unwrap();
        let status = response.status();
        let body = response.text().await.unwrap();
        task.abort();
        upstream_task.abort();
        assert_payload_too_large(status, &body);
    }
}
