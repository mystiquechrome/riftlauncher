use chrono::Utc;
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};

use crate::{config::S3Config, error::ApiError};

type HmacSha256 = Hmac<Sha256>;

#[derive(Clone)]
pub struct S3Client {
    cfg: S3Config,
    http: reqwest::Client,
}

impl S3Client {
    pub fn new(cfg: S3Config, http: reqwest::Client) -> Self {
        Self { cfg, http }
    }

    fn resolve_target(&self, key: &str) -> (String, String, String) {
        let key = key.trim_start_matches('/');
        let (scheme, raw_host) = if let Some(rest) = self.cfg.endpoint.strip_prefix("https://") {
            ("https", rest)
        } else if let Some(rest) = self.cfg.endpoint.strip_prefix("http://") {
            ("http", rest)
        } else {
            ("https", self.cfg.endpoint.as_str())
        };
        let endpoint_host = raw_host.split('/').next().unwrap_or_default();
        let encoded_key = aws_encode_path(key);

        let is_local_or_ip = endpoint_host.starts_with("localhost")
            || endpoint_host.starts_with("127.")
            || endpoint_host
                .split(':')
                .next()
                .map(|h| h.chars().all(|c| c.is_ascii_digit() || c == '.'))
                .unwrap_or(false);

        if is_local_or_ip {
            let canonical_uri = format!("/{}/{}", self.cfg.bucket, encoded_key);
            let url = format!("{scheme}://{endpoint_host}{canonical_uri}");
            (endpoint_host.to_string(), canonical_uri, url)
        } else {
            let vhost = if endpoint_host.starts_with(&format!("{}.", self.cfg.bucket)) {
                endpoint_host.to_string()
            } else {
                format!("{}.{}", self.cfg.bucket, endpoint_host)
            };
            let canonical_uri = format!("/{encoded_key}");
            let url = format!("{scheme}://{vhost}{canonical_uri}");
            (vhost, canonical_uri, url)
        }
    }

    /// Generates an AWS Signature V4 presigned PUT URL so admins/CI can upload
    /// large release binaries directly to the S3 bucket without buffering in API RAM.
    pub fn presign_put_url(&self, key: &str, expires_secs: u64) -> Result<String, ApiError> {
        self.presign_url("PUT", key, expires_secs, &[])
    }

    /// Generates an AWS Signature V4 presigned GET URL (optionally with Content-Disposition)
    /// for direct browser and Tauri updater downloads from the S3 bucket.
    pub fn presign_get_url(
        &self,
        key: &str,
        download_filename: Option<&str>,
        expires_secs: u64,
    ) -> Result<String, ApiError> {
        let mut extra = Vec::new();
        if let Some(filename) = download_filename {
            let safe = filename.replace('"', "");
            extra.push((
                "response-content-disposition".to_string(),
                format!("attachment; filename=\"{safe}\""),
            ));
        }
        self.presign_url("GET", key, expires_secs, &extra)
    }

    fn presign_url(
        &self,
        method: &str,
        key: &str,
        expires_secs: u64,
        extra_params: &[(String, String)],
    ) -> Result<String, ApiError> {
        let (host, canonical_uri, base_url) = self.resolve_target(key);
        let now = Utc::now();
        let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
        let date_stamp = now.format("%Y%m%d").to_string();
        let credential_scope = format!("{date_stamp}/{}/s3/aws4_request", self.cfg.region);
        let credential = format!("{}/{credential_scope}", self.cfg.access_key_id);

        let mut params: Vec<(String, String)> = vec![
            ("X-Amz-Algorithm".into(), "AWS4-HMAC-SHA256".into()),
            ("X-Amz-Credential".into(), credential),
            ("X-Amz-Date".into(), amz_date.clone()),
            ("X-Amz-Expires".into(), expires_secs.clamp(60, 604800).to_string()),
            ("X-Amz-SignedHeaders".into(), "host".into()),
        ];
        for (k, v) in extra_params {
            params.push((k.clone(), v.clone()));
        }

        let mut encoded_params: Vec<(String, String)> = params
            .into_iter()
            .map(|(k, v)| (aws_uri_encode(&k), aws_uri_encode(&v)))
            .collect();
        encoded_params.sort();

        let canonical_query = encoded_params
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("&");

        let canonical_headers = format!("host:{host}\n");
        let signed_headers = "host";
        let payload_hash = "UNSIGNED-PAYLOAD";
        let canonical_request = format!(
            "{method}\n{canonical_uri}\n{canonical_query}\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
        );

        let string_to_sign = format!(
            "AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{}",
            sha256_hex(canonical_request.as_bytes())
        );

        let signing_key = derive_signing_key(
            &self.cfg.secret_access_key,
            &date_stamp,
            &self.cfg.region,
            "s3",
        )?;
        let signature = hmac_hex(&signing_key, string_to_sign.as_bytes())?;

        Ok(format!(
            "{base_url}?{canonical_query}&X-Amz-Signature={signature}"
        ))
    }

    /// Uploads raw bytes to the S3 bucket using AWS Signature V4 (virtual-host style).
    /// Returns the SHA-256 hex digest and object URL.
    pub async fn put_object(
        &self,
        key: &str,
        bytes: &[u8],
        content_type: &str,
    ) -> Result<(String, String), ApiError> {
        let key = key.trim_start_matches('/');
        let payload_hash = sha256_hex(bytes);
        let now = Utc::now();
        let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
        let date_stamp = now.format("%Y%m%d").to_string();

        let (host, canonical_uri, url) = self.resolve_target(key);
        let canonical_headers = format!(
            "content-type:{content_type}\nhost:{host}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n"
        );
        let signed_headers = "content-type;host;x-amz-content-sha256;x-amz-date";
        let canonical_request = format!(
            "PUT\n{canonical_uri}\n\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
        );

        let credential_scope = format!("{date_stamp}/{}/s3/aws4_request", self.cfg.region);
        let string_to_sign = format!(
            "AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{}",
            sha256_hex(canonical_request.as_bytes())
        );

        let signing_key = derive_signing_key(
            &self.cfg.secret_access_key,
            &date_stamp,
            &self.cfg.region,
            "s3",
        )?;
        let signature = hmac_hex(&signing_key, string_to_sign.as_bytes())?;

        let auth_header = format!(
            "AWS4-HMAC-SHA256 Credential={}/{credential_scope}, SignedHeaders={signed_headers}, Signature={signature}",
            self.cfg.access_key_id
        );

        let resp = self
            .http
            .put(&url)
            .header("Content-Type", content_type)
            .header("x-amz-date", &amz_date)
            .header("x-amz-content-sha256", &payload_hash)
            .header("Authorization", auth_header)
            .body(bytes.to_vec())
            .send()
            .await
            .map_err(|e| ApiError::Internal(format!("S3 upload failed: {e}")))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(ApiError::Internal(format!(
                "S3 upload returned {status}: {text}"
            )));
        }

        let public_url = match &self.cfg.public_base_url {
            Some(base) => format!("{base}/{key}"),
            None => format!("/api/v1/assets/{key}"),
        };

        Ok((payload_hash, public_url))
    }

    /// Streams an object back from the private S3 bucket (for proxying public assets safely).
    pub async fn get_object(&self, key: &str) -> Result<(Vec<u8>, String), ApiError> {
        let key = key.trim_start_matches('/');
        let payload_hash = sha256_hex(&[]);
        let now = Utc::now();
        let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
        let date_stamp = now.format("%Y%m%d").to_string();

        let (host, canonical_uri, url) = self.resolve_target(key);
        let canonical_headers = format!(
            "host:{host}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n"
        );
        let signed_headers = "host;x-amz-content-sha256;x-amz-date";
        let canonical_request = format!(
            "GET\n{canonical_uri}\n\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
        );

        let credential_scope = format!("{date_stamp}/{}/s3/aws4_request", self.cfg.region);
        let string_to_sign = format!(
            "AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{}",
            sha256_hex(canonical_request.as_bytes())
        );

        let signing_key = derive_signing_key(
            &self.cfg.secret_access_key,
            &date_stamp,
            &self.cfg.region,
            "s3",
        )?;
        let signature = hmac_hex(&signing_key, string_to_sign.as_bytes())?;

        let auth_header = format!(
            "AWS4-HMAC-SHA256 Credential={}/{credential_scope}, SignedHeaders={signed_headers}, Signature={signature}",
            self.cfg.access_key_id
        );

        let resp = self
            .http
            .get(&url)
            .header("x-amz-date", &amz_date)
            .header("x-amz-content-sha256", &payload_hash)
            .header("Authorization", auth_header)
            .send()
            .await
            .map_err(|e| ApiError::Internal(format!("S3 fetch failed: {e}")))?;

        if resp.status() == reqwest::StatusCode::NOT_FOUND {
            return Err(ApiError::NotFound("Asset not found".into()));
        }
        if !resp.status().is_success() {
            return Err(ApiError::Internal(format!(
                "S3 get returned {}",
                resp.status()
            )));
        }

        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_string();
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| ApiError::Internal(format!("S3 read failed: {e}")))?
            .to_vec();

        Ok((bytes, content_type))
    }
}

fn aws_uri_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char);
            }
            _ => {
                out.push_str(&format!("%{byte:02X}"));
            }
        }
    }
    out
}

fn aws_encode_path(path: &str) -> String {
    path.split('/')
        .map(aws_uri_encode)
        .collect::<Vec<_>>()
        .join("/")
}

pub fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

fn hmac_bytes(key: &[u8], data: &[u8]) -> Result<Vec<u8>, ApiError> {
    let mut mac = HmacSha256::new_from_slice(key)
        .map_err(|e| ApiError::Internal(format!("HMAC init failed: {e}")))?;
    mac.update(data);
    Ok(mac.finalize().into_bytes().to_vec())
}

fn hmac_hex(key: &[u8], data: &[u8]) -> Result<String, ApiError> {
    Ok(hex::encode(hmac_bytes(key, data)?))
}

fn derive_signing_key(
    secret: &str,
    date_stamp: &str,
    region: &str,
    service: &str,
) -> Result<Vec<u8>, ApiError> {
    let k_secret = format!("AWS4{secret}");
    let k_date = hmac_bytes(k_secret.as_bytes(), date_stamp.as_bytes())?;
    let k_region = hmac_bytes(&k_date, region.as_bytes())?;
    let k_service = hmac_bytes(&k_region, service.as_bytes())?;
    hmac_bytes(&k_service, b"aws4_request")
}
