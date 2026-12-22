use std::fs::OpenOptions;
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use reqwest::header::{CONTENT_RANGE, RANGE, RETRY_AFTER};
use reqwest::{Client, StatusCode};

use crate::error::{RiftError, RiftResult};

pub const DOWNLOAD_CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
pub const DOWNLOAD_IDLE_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_CONSECUTIVE_FAILURES: usize = 5;
const MAX_TOTAL_ATTEMPTS: usize = 15;
const RETRY_DELAYS_SECS: [u64; 5] = [2, 4, 8, 15, 20];
const PROGRESS_BYTES_FOR_RESET: u64 = 64 * 1024;
const MAX_VEC_PREALLOC: u64 = 32 * 1024 * 1024;
const MAX_RETRY_AFTER_SECS: u64 = 30;
const CANCEL_POLL_INTERVAL: Duration = Duration::from_millis(200);

pub fn is_retryable_status(status: StatusCode) -> bool {
    status.is_server_error()
        || status == StatusCode::REQUEST_TIMEOUT
        || status == StatusCode::TOO_MANY_REQUESTS
}

pub fn parse_content_range_total(header_value: &str) -> Option<u64> {
    let (_, total_part) = header_value.rsplit_once('/')?;
    let trimmed = total_part.trim();
    if trimmed == "*" {
        return None;
    }
    trimmed.parse::<u64>().ok()
}

fn parse_retry_after(resp: &reqwest::Response) -> Option<Duration> {
    let raw = resp.headers().get(RETRY_AFTER)?.to_str().ok()?.trim();
    let secs = raw.parse::<u64>().ok()?;
    Some(Duration::from_secs(secs.clamp(1, MAX_RETRY_AFTER_SECS)))
}

fn is_cancelled(cancel: Option<&Arc<AtomicBool>>) -> bool {
    cancel.is_some_and(|flag| flag.load(Ordering::Relaxed))
}

pub async fn sleep_with_cancel(duration: Duration, cancel: Option<&Arc<AtomicBool>>) -> RiftResult<()> {
    if is_cancelled(cancel) {
        return Err(RiftError::Cancelled);
    }
    let deadline = Instant::now() + duration;
    loop {
        if is_cancelled(cancel) {
            return Err(RiftError::Cancelled);
        }
        let now = Instant::now();
        if now >= deadline {
            return Ok(());
        }
        let step = (deadline - now).min(CANCEL_POLL_INTERVAL);
        tokio::time::sleep(step).await;
    }
}

fn retry_delay(consecutive_failures: usize, retry_after: Option<Duration>) -> Duration {
    if let Some(ra) = retry_after {
        return ra;
    }
    let idx = consecutive_failures
        .saturating_sub(1)
        .min(RETRY_DELAYS_SECS.len() - 1);
    Duration::from_secs(RETRY_DELAYS_SECS[idx])
}

#[derive(Debug, Clone, Copy)]
pub struct DownloadProgress {
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub reset: bool,
}

fn net_err(err: reqwest::Error, redact_url: bool) -> RiftError {
    if redact_url {
        RiftError::Network(err.without_url())
    } else {
        RiftError::Network(err)
    }
}

/// Downloads `url` into memory with idle timeouts, exponential backoff retries,
/// `Retry-After` handling, and HTTP `Range` resumption when supported by the server.
pub async fn download_bytes_resumable(
    client: &Client,
    url: &str,
    expected_size: Option<u64>,
    cancel: Option<&Arc<AtomicBool>>,
    label: &str,
    redact_url: bool,
    on_progress: Option<&(dyn Fn(DownloadProgress) + Send + Sync)>,
) -> RiftResult<Vec<u8>> {
    if is_cancelled(cancel) {
        return Err(RiftError::Cancelled);
    }

    let mut bytes: Vec<u8> = Vec::new();
    let mut downloaded: u64 = 0;
    let mut total_bytes: Option<u64> = expected_size.filter(|&s| s > 0);
    let mut consecutive_failures: usize = 0;
    let mut total_attempts: usize = 0;
    let mut last_err: Option<RiftError> = None;

    while total_attempts < MAX_TOTAL_ATTEMPTS {
        if is_cancelled(cancel) {
            return Err(RiftError::Cancelled);
        }
        total_attempts += 1;

        let mut req = client.get(url);
        let requesting_resume = downloaded > 0;
        if requesting_resume {
            req = req.header(RANGE, format!("bytes={downloaded}-"));
        }

        let mut resp = match tokio::time::timeout(DOWNLOAD_IDLE_TIMEOUT, req.send()).await {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => {
                last_err = Some(net_err(e, redact_url));
                consecutive_failures += 1;
                if consecutive_failures >= MAX_CONSECUTIVE_FAILURES
                    || total_attempts >= MAX_TOTAL_ATTEMPTS
                {
                    break;
                }
                sleep_with_cancel(retry_delay(consecutive_failures, None), cancel).await?;
                continue;
            }
            Err(_) => {
                last_err = Some(RiftError::Validation(format!(
                    "download timed out for '{label}'"
                )));
                consecutive_failures += 1;
                if consecutive_failures >= MAX_CONSECUTIVE_FAILURES
                    || total_attempts >= MAX_TOTAL_ATTEMPTS
                {
                    break;
                }
                sleep_with_cancel(retry_delay(consecutive_failures, None), cancel).await?;
                continue;
            }
        };

        let status = resp.status();
        if requesting_resume && status == StatusCode::RANGE_NOT_SATISFIABLE {
            if total_bytes == Some(downloaded) {
                return Ok(bytes);
            }
            bytes.clear();
            downloaded = 0;
            total_bytes = expected_size.filter(|&s| s > 0);
            if let Some(cb) = on_progress {
                cb(DownloadProgress {
                    downloaded_bytes: 0,
                    total_bytes,
                    reset: true,
                });
            }
            consecutive_failures += 1;
            if consecutive_failures >= MAX_CONSECUTIVE_FAILURES
                || total_attempts >= MAX_TOTAL_ATTEMPTS
            {
                last_err = Some(RiftError::Validation(format!(
                    "download failed for '{label}' (HTTP 416)"
                )));
                break;
            }
            continue;
        }

        if !status.is_success() {
            let err = RiftError::Validation(format!(
                "failed to download '{label}' (HTTP {status})"
            ));
            if is_retryable_status(status)
                && consecutive_failures + 1 < MAX_CONSECUTIVE_FAILURES
                && total_attempts < MAX_TOTAL_ATTEMPTS
            {
                let ra = parse_retry_after(&resp);
                last_err = Some(err);
                consecutive_failures += 1;
                sleep_with_cancel(retry_delay(consecutive_failures, ra), cancel).await?;
                continue;
            }
            return Err(err);
        }

        if requesting_resume && status == StatusCode::PARTIAL_CONTENT {
            let expected_prefix = format!("bytes {downloaded}-");
            let content_range = resp
                .headers()
                .get(CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .map(|s| s.trim().to_string());

            let parsed_total = content_range.as_deref().and_then(parse_content_range_total);
            let range_ok = content_range
                .as_deref()
                .is_some_and(|cr| cr.starts_with(&expected_prefix))
                && match (total_bytes, parsed_total) {
                    (Some(prev), Some(next)) => prev == next,
                    _ => true,
                };

            if !range_ok {
                bytes.clear();
                downloaded = 0;
                total_bytes = expected_size.filter(|&s| s > 0);
                if let Some(cb) = on_progress {
                    cb(DownloadProgress {
                        downloaded_bytes: 0,
                        total_bytes,
                        reset: true,
                    });
                }
                consecutive_failures += 1;
                if consecutive_failures >= MAX_CONSECUTIVE_FAILURES
                    || total_attempts >= MAX_TOTAL_ATTEMPTS
                {
                    last_err = Some(RiftError::Validation(format!(
                        "server returned invalid Content-Range for '{label}'"
                    )));
                    break;
                }
                continue;
            }

            if let Some(next_total) = parsed_total {
                total_bytes = Some(next_total);
            }
        } else {
            let was_reset = downloaded > 0;
            if was_reset {
                bytes.clear();
                downloaded = 0;
            }
            total_bytes = resp
                .content_length()
                .filter(|&s| s > 0)
                .or_else(|| expected_size.filter(|&s| s > 0));
            if let Some(expected) = total_bytes {
                let cap = expected.min(MAX_VEC_PREALLOC) as usize;
                if bytes.capacity() < cap {
                    bytes.reserve(cap - bytes.capacity());
                }
            }
            if was_reset {
                if let Some(cb) = on_progress {
                    cb(DownloadProgress {
                        downloaded_bytes: 0,
                        total_bytes,
                        reset: true,
                    });
                }
            }
        }

        let mut attempt_bytes: u64 = 0;
        let mut stream_err: Option<RiftError> = None;

        loop {
            if is_cancelled(cancel) {
                return Err(RiftError::Cancelled);
            }
            match tokio::time::timeout(DOWNLOAD_IDLE_TIMEOUT, resp.chunk()).await {
                Ok(Ok(Some(chunk))) => {
                    bytes.extend_from_slice(&chunk);
                    let len = chunk.len() as u64;
                    downloaded += len;
                    attempt_bytes += len;
                    if let Some(cb) = on_progress {
                        cb(DownloadProgress {
                            downloaded_bytes: downloaded,
                            total_bytes,
                            reset: false,
                        });
                    }
                }
                Ok(Ok(None)) => break,
                Ok(Err(e)) => {
                    stream_err = Some(net_err(e, redact_url));
                    break;
                }
                Err(_) => {
                    stream_err = Some(RiftError::Validation(format!(
                        "download stream timed out for '{label}'"
                    )));
                    break;
                }
            }
        }

        if stream_err.is_none() {
            if let Some(expected) = total_bytes {
                if downloaded < expected {
                    stream_err = Some(RiftError::Validation(format!(
                        "incomplete download for '{label}' ({downloaded}/{expected} bytes)"
                    )));
                } else if downloaded > expected {
                    bytes.clear();
                    downloaded = 0;
                    total_bytes = expected_size.filter(|&s| s > 0);
                    stream_err = Some(RiftError::Validation(format!(
                        "download size changed for '{label}'"
                    )));
                } else {
                    return Ok(bytes);
                }
            } else {
                return Ok(bytes);
            }
        }

        last_err = stream_err;
        if attempt_bytes >= PROGRESS_BYTES_FOR_RESET {
            consecutive_failures = 0;
        } else {
            consecutive_failures += 1;
        }

        if consecutive_failures >= MAX_CONSECUTIVE_FAILURES || total_attempts >= MAX_TOTAL_ATTEMPTS
        {
            break;
        }

        sleep_with_cancel(retry_delay(consecutive_failures, None), cancel).await?;
    }

    Err(last_err.unwrap_or_else(|| {
        RiftError::Validation(format!("failed to download '{label}' after multiple attempts"))
    }))
}

/// Streams `url` directly into `dest_path` with idle timeouts, exponential backoff retries,
/// `Retry-After` handling, optional size cap, and HTTP `Range` resumption.
/// Returns the final number of bytes written.
#[allow(clippy::too_many_arguments)]
pub async fn download_to_file_resumable(
    client: &Client,
    url: &str,
    dest_path: &Path,
    expected_size: Option<u64>,
    max_bytes: Option<u64>,
    cancel: Option<&Arc<AtomicBool>>,
    label: &str,
    redact_url: bool,
    on_progress: Option<&(dyn Fn(DownloadProgress) + Send + Sync)>,
) -> RiftResult<u64> {
    if is_cancelled(cancel) {
        return Err(RiftError::Cancelled);
    }

    let mut downloaded: u64 = 0;
    let mut total_bytes: Option<u64> = expected_size.filter(|&s| s > 0);
    let mut consecutive_failures: usize = 0;
    let mut total_attempts: usize = 0;
    let mut last_err: Option<RiftError> = None;

    // Ensure the file starts clean for this invocation.
    std::fs::File::create(dest_path)?;

    while total_attempts < MAX_TOTAL_ATTEMPTS {
        if is_cancelled(cancel) {
            return Err(RiftError::Cancelled);
        }
        total_attempts += 1;

        let mut req = client.get(url);
        let requesting_resume = downloaded > 0;
        if requesting_resume {
            req = req.header(RANGE, format!("bytes={downloaded}-"));
        }

        let mut resp = match tokio::time::timeout(DOWNLOAD_IDLE_TIMEOUT, req.send()).await {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => {
                last_err = Some(net_err(e, redact_url));
                consecutive_failures += 1;
                if consecutive_failures >= MAX_CONSECUTIVE_FAILURES
                    || total_attempts >= MAX_TOTAL_ATTEMPTS
                {
                    break;
                }
                sleep_with_cancel(retry_delay(consecutive_failures, None), cancel).await?;
                continue;
            }
            Err(_) => {
                last_err = Some(RiftError::Validation(format!(
                    "download timed out for '{label}'"
                )));
                consecutive_failures += 1;
                if consecutive_failures >= MAX_CONSECUTIVE_FAILURES
                    || total_attempts >= MAX_TOTAL_ATTEMPTS
                {
                    break;
                }
                sleep_with_cancel(retry_delay(consecutive_failures, None), cancel).await?;
                continue;
            }
        };

        let status = resp.status();
        if requesting_resume && status == StatusCode::RANGE_NOT_SATISFIABLE {
            if total_bytes == Some(downloaded) {
                return Ok(downloaded);
            }
            std::fs::File::create(dest_path)?;
            downloaded = 0;
            total_bytes = expected_size.filter(|&s| s > 0);
            if let Some(cb) = on_progress {
                cb(DownloadProgress {
                    downloaded_bytes: 0,
                    total_bytes,
                    reset: true,
                });
            }
            consecutive_failures += 1;
            if consecutive_failures >= MAX_CONSECUTIVE_FAILURES
                || total_attempts >= MAX_TOTAL_ATTEMPTS
            {
                last_err = Some(RiftError::Validation(format!(
                    "download failed for '{label}' (HTTP 416)"
                )));
                break;
            }
            continue;
        }

        if !status.is_success() {
            let err = RiftError::Validation(format!(
                "failed to download '{label}' (HTTP {status})"
            ));
            if is_retryable_status(status)
                && consecutive_failures + 1 < MAX_CONSECUTIVE_FAILURES
                && total_attempts < MAX_TOTAL_ATTEMPTS
            {
                let ra = parse_retry_after(&resp);
                last_err = Some(err);
                consecutive_failures += 1;
                sleep_with_cancel(retry_delay(consecutive_failures, ra), cancel).await?;
                continue;
            }
            return Err(err);
        }

        let mut file = if requesting_resume && status == StatusCode::PARTIAL_CONTENT {
            let expected_prefix = format!("bytes {downloaded}-");
            let content_range = resp
                .headers()
                .get(CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .map(|s| s.trim().to_string());

            let parsed_total = content_range.as_deref().and_then(parse_content_range_total);
            let range_ok = content_range
                .as_deref()
                .is_some_and(|cr| cr.starts_with(&expected_prefix))
                && match (total_bytes, parsed_total) {
                    (Some(prev), Some(next)) => prev == next,
                    _ => true,
                };

            if !range_ok {
                std::fs::File::create(dest_path)?;
                downloaded = 0;
                total_bytes = expected_size.filter(|&s| s > 0);
                if let Some(cb) = on_progress {
                    cb(DownloadProgress {
                        downloaded_bytes: 0,
                        total_bytes,
                        reset: true,
                    });
                }
                consecutive_failures += 1;
                if consecutive_failures >= MAX_CONSECUTIVE_FAILURES
                    || total_attempts >= MAX_TOTAL_ATTEMPTS
                {
                    last_err = Some(RiftError::Validation(format!(
                        "server returned invalid Content-Range for '{label}'"
                    )));
                    break;
                }
                continue;
            }

            if let Some(next_total) = parsed_total {
                total_bytes = Some(next_total);
            }
            OpenOptions::new().append(true).open(dest_path)?
        } else {
            let was_reset = downloaded > 0;
            if was_reset {
                downloaded = 0;
            }
            total_bytes = resp
                .content_length()
                .filter(|&s| s > 0)
                .or_else(|| expected_size.filter(|&s| s > 0));
            if was_reset {
                if let Some(cb) = on_progress {
                    cb(DownloadProgress {
                        downloaded_bytes: 0,
                        total_bytes,
                        reset: true,
                    });
                }
            }
            std::fs::File::create(dest_path)?
        };

        if let (Some(limit), Some(expected)) = (max_bytes, total_bytes) {
            if expected > limit {
                return Err(RiftError::Validation(format!(
                    "'{label}' exceeds allowed download size"
                )));
            }
        }

        let mut attempt_bytes: u64 = 0;
        let mut stream_err: Option<RiftError> = None;

        loop {
            if is_cancelled(cancel) {
                drop(file);
                return Err(RiftError::Cancelled);
            }
            match tokio::time::timeout(DOWNLOAD_IDLE_TIMEOUT, resp.chunk()).await {
                Ok(Ok(Some(chunk))) => {
                    let len = chunk.len() as u64;
                    if let Some(limit) = max_bytes {
                        if downloaded.saturating_add(len) > limit {
                            return Err(RiftError::Validation(format!(
                                "'{label}' exceeds allowed download size"
                            )));
                        }
                    }
                    file.write_all(&chunk)?;
                    downloaded += len;
                    attempt_bytes += len;
                    if let Some(cb) = on_progress {
                        cb(DownloadProgress {
                            downloaded_bytes: downloaded,
                            total_bytes,
                            reset: false,
                        });
                    }
                }
                Ok(Ok(None)) => break,
                Ok(Err(e)) => {
                    stream_err = Some(net_err(e, redact_url));
                    break;
                }
                Err(_) => {
                    stream_err = Some(RiftError::Validation(format!(
                        "download stream timed out for '{label}'"
                    )));
                    break;
                }
            }
        }

        file.flush()?;
        drop(file);

        if stream_err.is_none() {
            if let Some(expected) = total_bytes {
                if downloaded < expected {
                    stream_err = Some(RiftError::Validation(format!(
                        "incomplete download for '{label}' ({downloaded}/{expected} bytes)"
                    )));
                } else if downloaded > expected {
                    std::fs::File::create(dest_path)?;
                    downloaded = 0;
                    total_bytes = expected_size.filter(|&s| s > 0);
                    stream_err = Some(RiftError::Validation(format!(
                        "download size changed for '{label}'"
                    )));
                } else {
                    return Ok(downloaded);
                }
            } else {
                return Ok(downloaded);
            }
        }

        last_err = stream_err;
        if attempt_bytes >= PROGRESS_BYTES_FOR_RESET {
            consecutive_failures = 0;
        } else {
            consecutive_failures += 1;
        }

        if consecutive_failures >= MAX_CONSECUTIVE_FAILURES || total_attempts >= MAX_TOTAL_ATTEMPTS
        {
            break;
        }

        sleep_with_cancel(retry_delay(consecutive_failures, None), cancel).await?;
    }

    Err(last_err.unwrap_or_else(|| {
        RiftError::Validation(format!("failed to download '{label}' after multiple attempts"))
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_content_range_totals() {
        assert_eq!(parse_content_range_total("bytes 100-199/500"), Some(500));
        assert_eq!(parse_content_range_total("bytes 0-0/*"), None);
        assert_eq!(parse_content_range_total("invalid"), None);
    }

    #[test]
    fn classifies_retryable_statuses() {
        assert!(is_retryable_status(StatusCode::INTERNAL_SERVER_ERROR));
        assert!(is_retryable_status(StatusCode::BAD_GATEWAY));
        assert!(is_retryable_status(StatusCode::SERVICE_UNAVAILABLE));
        assert!(is_retryable_status(StatusCode::REQUEST_TIMEOUT));
        assert!(is_retryable_status(StatusCode::TOO_MANY_REQUESTS));
        assert!(!is_retryable_status(StatusCode::NOT_FOUND));
        assert!(!is_retryable_status(StatusCode::FORBIDDEN));
    }

    async fn read_http_request(stream: &mut tokio::net::TcpStream) -> String {
        use tokio::io::AsyncReadExt;
        let mut buf = vec![0u8; 4096];
        let mut total = 0;
        loop {
            let n = stream.read(&mut buf[total..]).await.unwrap();
            if n == 0 {
                break;
            }
            total += n;
            if buf[..total].windows(4).any(|w| w == b"\r\n\r\n") || total == buf.len() {
                break;
            }
        }
        String::from_utf8_lossy(&buf[..total]).to_string()
    }

    #[tokio::test]
    async fn resumes_bytes_after_mid_stream_drop() {
        use tokio::io::AsyncWriteExt;
        let payload: Vec<u8> = (0..1024).map(|i| (i % 251) as u8).collect();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server_payload = payload.clone();

        let server = tokio::spawn(async move {
            // Attempt 1: advertise full length, send only first 300 bytes, drop connection.
            let (mut s1, _) = listener.accept().await.unwrap();
            let _ = read_http_request(&mut s1).await;
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                server_payload.len()
            );
            s1.write_all(header.as_bytes()).await.unwrap();
            s1.write_all(&server_payload[..300]).await.unwrap();
            drop(s1);

            // Attempt 2: verify Range header and serve remaining bytes via 206.
            let (mut s2, _) = listener.accept().await.unwrap();
            let req2 = read_http_request(&mut s2).await;
            assert!(
                req2.to_ascii_lowercase().contains("range: bytes=300-"),
                "expected Range resume header, got:\n{req2}"
            );
            let rest = &server_payload[300..];
            let header2 = format!(
                "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 300-{}/{}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                server_payload.len() - 1,
                server_payload.len(),
                rest.len()
            );
            s2.write_all(header2.as_bytes()).await.unwrap();
            s2.write_all(rest).await.unwrap();
        });

        let client = Client::new();
        let got = download_bytes_resumable(
            &client,
            &format!("http://{addr}/file.jar"),
            Some(payload.len() as u64),
            None,
            "file.jar",
            false,
            None,
        )
        .await
        .unwrap();

        server.await.unwrap();
        assert_eq!(got, payload);
    }

    #[tokio::test]
    async fn resets_file_when_server_ignores_range_and_retries_503() {
        use tokio::io::AsyncWriteExt;
        let payload = b"hello resumable world payload data".to_vec();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server_payload = payload.clone();

        let server = tokio::spawn(async move {
            // Attempt 1: transient 503.
            let (mut s1, _) = listener.accept().await.unwrap();
            let _ = read_http_request(&mut s1).await;
            s1.write_all(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await
                .unwrap();
            drop(s1);

            // Attempt 2: truncated 200.
            let (mut s2, _) = listener.accept().await.unwrap();
            let _ = read_http_request(&mut s2).await;
            let h2 = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                server_payload.len()
            );
            s2.write_all(h2.as_bytes()).await.unwrap();
            s2.write_all(&server_payload[..10]).await.unwrap();
            drop(s2);

            // Attempt 3: server ignores Range and replies full 200 OK.
            let (mut s3, _) = listener.accept().await.unwrap();
            let _ = read_http_request(&mut s3).await;
            let h3 = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                server_payload.len()
            );
            s3.write_all(h3.as_bytes()).await.unwrap();
            s3.write_all(&server_payload).await.unwrap();
        });

        let tmp = tempfile::tempdir().unwrap();
        let dest = tmp.path().join("archive.zip");
        let client = Client::new();
        let written = download_to_file_resumable(
            &client,
            &format!("http://{addr}/archive.zip"),
            &dest,
            None,
            None,
            None,
            "archive.zip",
            false,
            None,
        )
        .await
        .unwrap();

        server.await.unwrap();
        assert_eq!(written, payload.len() as u64);
        assert_eq!(std::fs::read(&dest).unwrap(), payload);
    }

    #[tokio::test]
    async fn does_not_retry_404() {
        use std::sync::atomic::AtomicUsize;
        use tokio::io::AsyncWriteExt;
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_srv = Arc::clone(&hits);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = tokio::spawn(async move {
            let (mut s, _) = listener.accept().await.unwrap();
            hits_srv.fetch_add(1, Ordering::SeqCst);
            let _ = read_http_request(&mut s).await;
            s.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await
                .unwrap();
        });

        let client = Client::new();
        let res = download_bytes_resumable(
            &client,
            &format!("http://{addr}/missing.jar"),
            None,
            None,
            "missing.jar",
            false,
            None,
        )
        .await;

        server.await.unwrap();
        assert!(res.is_err());
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }
}
