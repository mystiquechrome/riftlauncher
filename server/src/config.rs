use std::env;

#[derive(Clone, Debug)]
pub struct Config {
    pub port: u16,
    pub database_url: String,
    pub jwt_secret: String,
    pub admin_token: String,
    pub allow_dev_auth: bool,
    pub cors_origins: String,
    pub s3: Option<S3Config>,
}

#[derive(Clone, Debug)]
pub struct S3Config {
    pub endpoint: String,
    pub bucket: String,
    pub region: String,
    pub access_key_id: String,
    pub secret_access_key: String,
    pub public_base_url: Option<String>,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let port = env::var("PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(8080);

        let database_url =
            env::var("DATABASE_URL").map_err(|_| "DATABASE_URL is required".to_string())?;
        let jwt_secret =
            env::var("JWT_SECRET").unwrap_or_else(|_| "dev-insecure-jwt-secret-change-me".into());
        let admin_token = env::var("ADMIN_TOKEN").unwrap_or_default();
        let allow_dev_auth = env::var("ALLOW_DEV_AUTH")
            .map(|v| matches!(v.to_lowercase().as_str(), "1" | "true" | "yes"))
            .unwrap_or(false);
        let cors_origins = env::var("CORS_ORIGINS").unwrap_or_else(|_| "*".into());

        let s3 = match (
            env::var("S3_ENDPOINT").ok().filter(|s| !s.is_empty()),
            env::var("S3_BUCKET").ok().filter(|s| !s.is_empty()),
            env::var("S3_ACCESS_KEY_ID").ok().filter(|s| !s.is_empty()),
            env::var("S3_SECRET_ACCESS_KEY")
                .ok()
                .filter(|s| !s.is_empty()),
        ) {
            (Some(endpoint), Some(bucket), Some(access_key_id), Some(secret_access_key)) => {
                Some(S3Config {
                    endpoint: endpoint.trim_end_matches('/').to_string(),
                    bucket,
                    region: env::var("S3_REGION").unwrap_or_else(|_| "auto".into()),
                    access_key_id,
                    secret_access_key,
                    public_base_url: env::var("S3_PUBLIC_BASE_URL")
                        .ok()
                        .filter(|s| !s.is_empty())
                        .map(|s| s.trim_end_matches('/').to_string()),
                })
            }
            _ => None,
        };

        Ok(Self {
            port,
            database_url,
            jwt_secret,
            admin_token,
            allow_dev_auth,
            cors_origins,
            s3,
        })
    }
}
