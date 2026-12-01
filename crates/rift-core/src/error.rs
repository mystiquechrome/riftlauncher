use thiserror::Error;

#[derive(Debug, Error)]
pub enum RiftError {
    #[error("Database error: {0}")]
    Database(#[from] rusqlite::Error),

    #[error("Filesystem error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Serialization error: {0}")]
    Serde(#[from] serde_json::Error),

    #[error("Network error: {0}")]
    Network(#[from] reqwest::Error),

    #[error("Authentication error: {0}")]
    Auth(String),

    #[error("Microsoft authentication servers unreachable (offline mode available): {0}")]
    OfflineAuthAvailable(String),

    #[error("Invalid input: {0}")]
    Validation(String),

    #[error("Not found: {0}")]
    NotFound(String),

    #[error("Launch error: {0}")]
    Launch(String),

    #[error("Operation cancelled")]
    Cancelled,

    #[error("State lock poisoned")]
    LockPoisoned,
}

pub type RiftResult<T> = Result<T, RiftError>;
