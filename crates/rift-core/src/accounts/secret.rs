use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::RiftResult;
use crate::storage::Database;

#[cfg(not(test))]
const KEYRING_SERVICE: &str = "app.rift.launcher";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredMicrosoftTokens {
    pub ms_refresh_token: String,
    pub mc_access_token: String,
    pub mc_expires_at: i64,
    pub xuid: Option<String>,
    pub client_id: String,
}

#[cfg(not(test))]
fn keyring_key(account_id: &str) -> String {
    format!("ms-account:{account_id}")
}

#[cfg(target_os = "macos")]
fn has_stable_code_signature() -> bool {
    use security_framework::os::macos::code_signing::{Flags, SecCode, SecRequirement};
    use std::str::FromStr;

    let Ok(code) = SecCode::for_self(Flags::NONE) else {
        return false;
    };
    let Ok(requirement) = SecRequirement::from_str("anchor apple generic or anchor trusted") else {
        return false;
    };
    code.check_validity(Flags::NO_NETWORK_ACCESS, &requirement)
        .is_ok()
}

#[cfg(all(target_os = "macos", not(test)))]
fn can_use_keyring() -> bool {
    has_stable_code_signature()
}

#[cfg(all(not(target_os = "macos"), not(test)))]
fn can_use_keyring() -> bool {
    true
}

fn try_store_and_verify<S, L, D>(
    account_id: &str,
    payload: &str,
    mut write: S,
    mut read_back: L,
    mut cleanup: D,
) -> bool
where
    S: FnMut(&str, &str) -> Result<(), String>,
    L: FnMut(&str) -> Result<String, String>,
    D: FnMut(&str),
{
    if let Err(err) = write(account_id, payload) {
        eprintln!("[rift] keyring store failed for account {account_id}: {err}");
        return false;
    }

    match read_back(account_id) {
        Ok(stored) if stored == payload => true,
        Ok(_) => {
            eprintln!("[rift] keyring read-back mismatch for account {account_id}");
            cleanup(account_id);
            false
        }
        Err(err) => {
            eprintln!("[rift] keyring read-back failed for account {account_id}: {err}");
            cleanup(account_id);
            false
        }
    }
}

#[cfg(not(test))]
fn save_to_keyring(account_id: &str, payload: &str) -> bool {
    if !can_use_keyring() {
        return false;
    }
    let entry = match keyring::Entry::new(KEYRING_SERVICE, &keyring_key(account_id)) {
        Ok(entry) => entry,
        Err(err) => {
            eprintln!("[rift] keyring entry init failed for account {account_id}: {err}");
            return false;
        }
    };
    try_store_and_verify(
        account_id,
        payload,
        |_, value| entry.set_password(value).map_err(|e| e.to_string()),
        |_| entry.get_password().map_err(|e| e.to_string()),
        |_| {
            let _ = entry.delete_credential();
        },
    )
}

#[cfg(test)]
fn save_to_keyring(_account_id: &str, _payload: &str) -> bool {
    false
}

#[cfg(not(test))]
fn load_from_keyring(account_id: &str) -> Option<String> {
    if !can_use_keyring() {
        return None;
    }
    let entry = match keyring::Entry::new(KEYRING_SERVICE, &keyring_key(account_id)) {
        Ok(entry) => entry,
        Err(err) => {
            eprintln!("[rift] keyring entry init failed for account {account_id}: {err}");
            return None;
        }
    };
    match entry.get_password() {
        Ok(password) => Some(password),
        Err(keyring::Error::NoEntry) => None,
        Err(err) => {
            eprintln!("[rift] keyring load failed for account {account_id}: {err}");
            None
        }
    }
}

#[cfg(test)]
fn load_from_keyring(_account_id: &str) -> Option<String> {
    None
}

#[cfg(not(test))]
fn delete_from_keyring(account_id: &str) {
    if !can_use_keyring() {
        return;
    }
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, &keyring_key(account_id)) {
        let _ = entry.delete_credential();
    }
}

#[cfg(test)]
fn delete_from_keyring(_account_id: &str) {}

/// Stores Microsoft tokens in the OS Keychain when available and verified via read-back,
/// clearing any SQLite fallback copy. Falls back to SQLite when the OS Keychain is
/// inaccessible, read-back fails, or the macOS binary lacks a stable code signature
/// (unsigned/ad-hoc/linker-signed builds).
pub fn store_tokens(
    db: &Database,
    account_id: &str,
    tokens: &StoredMicrosoftTokens,
) -> RiftResult<()> {
    store_tokens_with(db, account_id, tokens, save_to_keyring)
}

fn store_tokens_with(
    db: &Database,
    account_id: &str,
    tokens: &StoredMicrosoftTokens,
    save_keyring: impl FnOnce(&str, &str) -> bool,
) -> RiftResult<()> {
    let serialized = serde_json::to_string(tokens)?;
    let stored_in_keychain = save_keyring(account_id, &serialized);

    db.with_conn(|conn| {
        if stored_in_keychain {
            conn.execute(
                "UPDATE accounts SET access_token = NULL, secret_fallback = NULL, mc_expires_at = ?1 WHERE id = ?2",
                params![tokens.mc_expires_at, account_id],
            )?;
        } else {
            conn.execute(
                "UPDATE accounts SET access_token = NULL, secret_fallback = ?1, mc_expires_at = ?2 WHERE id = ?3",
                params![serialized, tokens.mc_expires_at, account_id],
            )?;
        }
        Ok(())
    })
}

/// A successful Keychain save clears the fallback, so a present fallback takes precedence.
pub fn load_tokens(db: &Database, account_id: &str) -> RiftResult<Option<StoredMicrosoftTokens>> {
    load_tokens_with(db, account_id, load_from_keyring)
}

fn load_tokens_with(
    db: &Database,
    account_id: &str,
    read_keyring: impl FnOnce(&str) -> Option<String>,
) -> RiftResult<Option<StoredMicrosoftTokens>> {
    let row: Option<(Option<String>, Option<String>, Option<i64>)> = db.with_conn(|conn| {
        Ok(conn
            .query_row(
                "SELECT secret_fallback, access_token, mc_expires_at FROM accounts WHERE id = ?1",
                params![account_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?)
    })?;
    let Some((fallback, legacy_token, expires_at)) = row else {
        return Ok(None);
    };
    let parse = |raw: String| serde_json::from_str::<StoredMicrosoftTokens>(&raw).ok();
    let tokens = fallback
        .and_then(parse)
        .or_else(|| read_keyring(account_id).and_then(parse));
    Ok(tokens.or_else(|| {
        legacy_token.filter(|s| !s.is_empty()).map(|token| StoredMicrosoftTokens {
            ms_refresh_token: String::new(),
            mc_access_token: token,
            mc_expires_at: expires_at.unwrap_or(0),
            xuid: None,
            client_id: String::new(),
        })
    }))
}

pub fn delete_tokens(account_id: &str) {
    delete_from_keyring(account_id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_recent_fallback_if_the_keyring_still_has_the_previous_session() {
        let db = Database::open(std::path::Path::new(":memory:")).unwrap();
        let account = crate::accounts::save_microsoft_profile(&db, None, "Alex", "uuid", None, 300)
            .unwrap();
        let mut tokens = StoredMicrosoftTokens {
            ms_refresh_token: "old".into(),
            mc_access_token: "test".into(),
            mc_expires_at: 300,
            xuid: None,
            client_id: "test".into(),
        };
        let keyring = serde_json::to_string(&tokens).unwrap();
        let read = || {
            load_tokens_with(&db, &account.id, |_| Some(keyring.clone()))
                .unwrap()
                .unwrap()
        };
        assert_eq!(read().ms_refresh_token, "old");

        tokens.ms_refresh_token = "new".into();
        store_tokens(&db, &account.id, &tokens).unwrap();
        assert_eq!(read().ms_refresh_token, "new");
    }

    #[test]
    fn falls_back_to_sqlite_when_keyring_write_succeeds_but_read_back_fails() {
        let db = Database::open(std::path::Path::new(":memory:")).unwrap();
        let account = crate::accounts::save_microsoft_profile(&db, None, "Alex", "uuid", None, 300)
            .unwrap();
        let tokens = StoredMicrosoftTokens {
            ms_refresh_token: "refresh-1".into(),
            mc_access_token: "mc-1".into(),
            mc_expires_at: 300,
            xuid: Some("123".into()),
            client_id: "client-1".into(),
        };

        let mut cleaned = false;
        let stored_in_keyring = store_tokens_with(&db, &account.id, &tokens, |id, payload| {
            try_store_and_verify(
                id,
                payload,
                |_, _| Ok(()),
                |_| Err("errSecAuthFailed".into()),
                |_| cleaned = true,
            )
        });
        stored_in_keyring.unwrap();
        assert!(cleaned);

        let fallback: Option<String> = db
            .with_conn(|conn| {
                Ok(conn.query_row(
                    "SELECT secret_fallback FROM accounts WHERE id = ?1",
                    params![account.id],
                    |r| r.get(0),
                )?)
            })
            .unwrap();
        assert!(fallback.is_some());

        let loaded = load_tokens_with(&db, &account.id, |_| None).unwrap().unwrap();
        assert_eq!(loaded.ms_refresh_token, "refresh-1");
        assert_eq!(loaded.mc_access_token, "mc-1");
    }

    #[test]
    fn falls_back_to_sqlite_when_keyring_read_back_mismatches() {
        let db = Database::open(std::path::Path::new(":memory:")).unwrap();
        let account = crate::accounts::save_microsoft_profile(&db, None, "Alex", "uuid", None, 300)
            .unwrap();
        let tokens = StoredMicrosoftTokens {
            ms_refresh_token: "refresh-2".into(),
            mc_access_token: "mc-2".into(),
            mc_expires_at: 300,
            xuid: None,
            client_id: "client-2".into(),
        };

        let mut cleaned = false;
        store_tokens_with(&db, &account.id, &tokens, |id, payload| {
            try_store_and_verify(
                id,
                payload,
                |_, _| Ok(()),
                |_| Ok("stale-payload".into()),
                |_| cleaned = true,
            )
        })
        .unwrap();
        assert!(cleaned);

        let fallback: Option<String> = db
            .with_conn(|conn| {
                Ok(conn.query_row(
                    "SELECT secret_fallback FROM accounts WHERE id = ?1",
                    params![account.id],
                    |r| r.get(0),
                )?)
            })
            .unwrap();
        assert!(fallback.is_some());
    }

    #[test]
    fn clears_sqlite_fallback_when_keyring_read_back_matches() {
        let db = Database::open(std::path::Path::new(":memory:")).unwrap();
        let account = crate::accounts::save_microsoft_profile(&db, None, "Alex", "uuid", None, 300)
            .unwrap();
        let tokens = StoredMicrosoftTokens {
            ms_refresh_token: "refresh-3".into(),
            mc_access_token: "mc-3".into(),
            mc_expires_at: 300,
            xuid: Some("999".into()),
            client_id: "client-3".into(),
        };

        // Seed a SQLite fallback first.
        store_tokens_with(&db, &account.id, &tokens, |_, _| false).unwrap();

        let keyring_value = std::cell::RefCell::new(None);
        let mut cleaned = false;
        store_tokens_with(&db, &account.id, &tokens, |id, payload| {
            try_store_and_verify(
                id,
                payload,
                |_, value| {
                    *keyring_value.borrow_mut() = Some(value.to_string());
                    Ok(())
                },
                |_| keyring_value.borrow().clone().ok_or_else(|| "missing".into()),
                |_| cleaned = true,
            )
        })
        .unwrap();
        assert!(!cleaned);

        let fallback: Option<String> = db
            .with_conn(|conn| {
                Ok(conn.query_row(
                    "SELECT secret_fallback FROM accounts WHERE id = ?1",
                    params![account.id],
                    |r| r.get(0),
                )?)
            })
            .unwrap();
        assert!(fallback.is_none());

        let loaded = load_tokens_with(&db, &account.id, |_| keyring_value.borrow().clone())
            .unwrap()
            .unwrap();
        assert_eq!(loaded.mc_access_token, "mc-3");
        assert_eq!(loaded.xuid.as_deref(), Some("999"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn adhoc_test_binary_does_not_have_stable_code_signature() {
        use security_framework::os::macos::code_signing::SecRequirement;
        use std::str::FromStr;

        assert!(SecRequirement::from_str("anchor apple generic or anchor trusted").is_ok());
        assert!(!has_stable_code_signature());
    }
}
