mod auth;
mod config;
mod error;
mod models;
mod routes;
mod s3;
mod state;
mod ws;

use std::{net::SocketAddr, sync::Arc, time::Duration};

use axum::{
    extract::DefaultBodyLimit,
    http::{header, HeaderValue, Method, StatusCode},
    response::Response,
    routing::{delete, get, patch, post, put},
    Json, Router,
};
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use tower_http::{
    compression::{CompressionLayer, Predicate},
    cors::{Any, CorsLayer},
    trace::TraceLayer,
};
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

use crate::{
    config::Config,
    s3::S3Client,
    state::{AppState, RealtimeHub},
};

#[tokio::main]
async fn main() {
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "rift_server=info,tower_http=info".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    let cfg = Config::from_env().expect("Failed to load configuration from environment");
    tracing::info!(
        port = cfg.port,
        allow_dev_auth = cfg.allow_dev_auth,
        has_s3 = cfg.s3.is_some(),
        "Starting Rift backend server"
    );

    let db = PgPoolOptions::new()
        .max_connections(16)
        .acquire_timeout(Duration::from_secs(10))
        .idle_timeout(Duration::from_secs(300))
        .connect(&cfg.database_url)
        .await
        .expect("Failed to connect to PostgreSQL");

    sqlx::migrate!("./migrations")
        .run(&db)
        .await
        .expect("Failed to run database migrations");

    let http = reqwest::Client::builder()
        .user_agent("RiftBackend/0.1.0")
        .build()
        .expect("Failed to build HTTP client");

    let s3 = cfg
        .s3
        .clone()
        .map(|s3_cfg| Arc::new(S3Client::new(s3_cfg, http.clone())));

    let state = AppState {
        db,
        config: Arc::new(cfg.clone()),
        http,
        s3,
        hub: Arc::new(RealtimeHub::new()),
    };

    let cors_max_age = Duration::from_secs(86_400);
    let cors = if cfg.cors_origins.trim() == "*" {
        CorsLayer::new()
            .allow_origin(Any)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PATCH,
                Method::PUT,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers(Any)
            .max_age(cors_max_age)
    } else {
        let origins: Vec<HeaderValue> = cfg
            .cors_origins
            .split(',')
            .filter_map(|s| s.trim().parse().ok())
            .collect();
        CorsLayer::new()
            .allow_origin(origins)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PATCH,
                Method::PUT,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers(Any)
            .max_age(cors_max_age)
    };

    let app = Router::new()
        .route("/health", get(health))
        // WebSocket (Launcher + Rift Companion Mod)
        .route("/ws", get(ws::ws_handler))
        // Auth
        .route("/api/v1/auth/minecraft", post(auth::auth_minecraft))
        .route("/api/v1/auth/dev", post(auth::auth_dev))
        // Social bootstrap & profile
        .route("/api/v1/bootstrap", get(routes::social::bootstrap))
        .route("/api/v1/me/profile", patch(routes::social::update_my_profile))
        .route(
            "/api/v1/me/wall-drawing",
            put(routes::social::update_my_wall_drawing),
        )
        .route("/api/v1/me/presence", post(routes::social::update_presence))
        .route("/api/v1/players/search", get(routes::social::search_players))
        .route(
            "/api/v1/players/{id}/wall-drawing",
            get(routes::social::get_player_wall_drawing),
        )
        .route(
            "/api/v1/players/{id}/prefs",
            patch(routes::social::update_peer_prefs),
        )
        .route(
            "/api/v1/players/{id}/follow",
            post(routes::social_v3::follow_player).delete(routes::social_v3::unfollow_player),
        )
        .route(
            "/api/v1/players/{id}/hide",
            post(routes::social_v3::hide_author).delete(routes::social_v3::unhide_author),
        )
        .route(
            "/api/v1/players/{id}/block",
            post(routes::social_v3::block_player).delete(routes::social_v3::unblock_player),
        )
        .route(
            "/api/v1/players/{id}/liked-posts",
            get(routes::social_v3::list_liked_posts),
        )
        // Notifications, Bookmarks & Reports
        .route(
            "/api/v1/notifications",
            get(routes::social_v3::list_notifications),
        )
        .route(
            "/api/v1/notifications/read",
            post(routes::social_v3::mark_notifications_read),
        )
        .route(
            "/api/v1/bookmarks",
            get(routes::social_v3::list_bookmarked_posts),
        )
        .route("/api/v1/reports", post(routes::social_v3::create_report))
        // Friends
        .route(
            "/api/v1/friends/{id}/request",
            post(routes::social::send_friend_request)
                .delete(routes::social::cancel_friend_request),
        )
        .route(
            "/api/v1/friends/{id}/accept",
            post(routes::social::accept_friend_request),
        )
        .route(
            "/api/v1/friends/{id}/decline",
            post(routes::social::decline_friend_request),
        )
        .route("/api/v1/friends/{id}", delete(routes::social::remove_friend))
        // Direct Messages
        .route("/api/v1/messages", post(routes::social::send_message))
        .route(
            "/api/v1/messages/{id}",
            get(routes::social::list_messages_history)
                .patch(routes::social::edit_message)
                .delete(routes::social::delete_message),
        )
        .route(
            "/api/v1/messages/{id}/read",
            post(routes::social::mark_conversation_read),
        )
        // Shared Modpacks
        .route("/api/v1/packs", post(routes::social::publish_pack))
        .route(
            "/api/v1/packs/{id}/visibility",
            patch(routes::social::update_pack_visibility),
        )
        .route(
            "/api/v1/packs/{id}/revision",
            post(routes::social::publish_pack_revision),
        )
        .route("/api/v1/packs/{id}", delete(routes::social::delete_pack))
        .route(
            "/api/v1/packs/{id}/like",
            post(routes::social::toggle_pack_like),
        )
        // Wall Posts, Feed & Comments
        .route("/api/v1/feed", get(routes::social::list_feed_posts))
        .route("/api/v1/posts", post(routes::social::create_wall_post))
        .route("/api/v1/posts/search", post(routes::social::search_wall_posts))
        .route(
            "/api/v1/posts/{id}",
            get(routes::social_v3::get_post_by_id)
                .patch(routes::social::edit_wall_post)
                .delete(routes::social::delete_wall_post),
        )
        .route(
            "/api/v1/posts/{id}/pin",
            post(routes::social_v3::toggle_post_pin),
        )
        .route(
            "/api/v1/posts/{id}/repost",
            post(routes::social_v3::toggle_post_repost),
        )
        .route(
            "/api/v1/posts/{id}/bookmark",
            post(routes::social_v3::toggle_post_bookmark),
        )
        .route(
            "/api/v1/posts/{id}/position",
            patch(routes::social::move_wall_post),
        )
        .route(
            "/api/v1/posts/{id}/like",
            post(routes::social::toggle_post_like),
        )
        .route(
            "/api/v1/posts/{id}/comments",
            post(routes::social::add_post_comment),
        )
        .route(
            "/api/v1/comments/{id}",
            delete(routes::social::delete_post_comment),
        )
        .route(
            "/api/v1/comments/{id}/like",
            post(routes::social::toggle_comment_like),
        )
        // Media & Video uploads (up to 100 MB)
        .route(
            "/api/v1/media/presign-upload",
            post(routes::social::presign_media_upload),
        )
        .route(
            "/api/v1/media/upload",
            post(routes::social::upload_media_direct)
                .layer(DefaultBodyLimit::max(105 * 1024 * 1024)),
        )
        .route(
            "/api/v1/media/{*key}",
            get(routes::social::serve_media),
        )
        // Accessories & Rift Companion sync
        .route(
            "/api/v1/accessories",
            get(routes::accessories::list_accessories)
                .post(routes::accessories::create_accessory),
        )
        .route(
            "/api/v1/me/accessories",
            put(routes::accessories::update_my_accessories),
        )
        .route(
            "/api/v1/players/{id}/accessories",
            get(routes::accessories::get_player_accessories),
        )
        .route(
            "/api/v1/companion/accessories/batch",
            post(routes::accessories::companion_batch_accessories),
        )
        .route(
            "/api/v1/companion/avatar-bundle",
            post(routes::accessories::upload_companion_avatar_bundle),
        )
        .route(
            "/api/v1/assets/{*key}",
            get(routes::accessories::serve_asset),
        )
        // Launcher Releases & Tauri v2 Updater
        .route(
            "/api/v1/releases/latest",
            get(routes::releases::get_latest_release),
        )
        .route(
            "/api/v1/releases/files/{*key}",
            get(routes::releases::download_release_file),
        )
        .route(
            "/api/v1/updater/{target}/{arch}/{current_version}",
            get(routes::releases::tauri_updater),
        )
        .route(
            "/api/v1/admin/releases",
            post(routes::releases::publish_release),
        )
        .route(
            "/api/v1/admin/releases/presign-upload",
            post(routes::releases::presign_release_upload),
        )
        .layer(DefaultBodyLimit::max(25 * 1024 * 1024)) // 25 MB for accessory models/textures/images
        .layer(CompressionLayer::new().gzip(true).compress_when(JsonOrTextPredicate))
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], cfg.port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");
    tracing::info!("Listening on http://{addr}");
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("Server terminated with error");
}

#[derive(Clone, Copy)]
struct JsonOrTextPredicate;

impl Predicate for JsonOrTextPredicate {
    fn should_compress<B>(&self, response: &Response<B>) -> bool
    where
        B: axum::body::HttpBody,
    {
        if response.status() == StatusCode::SWITCHING_PROTOCOLS {
            return false;
        }
        let Some(ct) = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
        else {
            return false;
        };
        let compressible_type = ct.starts_with("application/json")
            || (ct.starts_with("text/") && !ct.starts_with("text/event-stream"));
        if !compressible_type {
            return false;
        }
        match response
            .headers()
            .get(header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok())
        {
            Some(len) => len >= 256,
            None => true,
        }
    }
}

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("Failed to install Ctrl+C handler");
    };

    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("Failed to install SIGTERM handler")
            .recv()
            .await;
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("Shutdown signal received, draining connections");
}

async fn health() -> Json<serde_json::Value> {
    Json(json!({
        "status": "ok",
        "service": "rift-server",
        "version": env!("CARGO_PKG_VERSION"),
    }))
}
