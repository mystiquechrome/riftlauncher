//! Embedded Rift Companion mod JARs compiled directly into the launcher binary.
//!
//! On Windows, Rift is shipped via a single-file custom installer (`Rift-Setup.exe`)
//! and updated in-place via a single compressed `Rift.exe.gz` binary (`--no-bundle`),
//! so external Tauri bundle `resources/` directories are not present at runtime.
//! Embedding the companion JAR(s) inside the binary and materializing them into
//! `<data_root>/companion/bundled` guarantees that built-in Rift Companion discovery
//! and updates work identically across Windows, macOS, and Linux.

#![cfg_attr(debug_assertions, allow(dead_code))]

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

include!(concat!(env!("OUT_DIR"), "/embedded_companion.rs"));

pub fn bundled_companion_dir(data_root: &Path) -> PathBuf {
    data_root.join("companion").join("bundled")
}

/// Ensures every embedded Rift Companion JAR is present and byte-identical inside
/// `<data_root>/companion/bundled`, removing stale files from older launcher versions.
pub fn sync_embedded_companion_jars(data_root: &Path) -> Option<PathBuf> {
    if EMBEDDED_COMPANION_JARS.is_empty() {
        return None;
    }

    let dir = bundled_companion_dir(data_root);
    if let Err(err) = fs::create_dir_all(&dir) {
        eprintln!(
            "[rift] failed to create bundled companion dir {}: {err}",
            dir.display()
        );
        return None;
    }

    let expected_names: HashSet<&str> = EMBEDDED_COMPANION_JARS
        .iter()
        .map(|(name, _)| *name)
        .collect();

    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = entry.file_name().to_str().map(|s| s.to_string()) else {
                continue;
            };
            if !expected_names.contains(name.as_str()) {
                let _ = fs::remove_file(&path);
            }
        }
    }

    for (file_name, bytes) in EMBEDDED_COMPANION_JARS {
        let dest = dir.join(file_name);
        let up_to_date = fs::metadata(&dest)
            .ok()
            .filter(|m| m.len() == bytes.len() as u64)
            .and_then(|_| fs::read(&dest).ok())
            .map(|existing| existing.as_slice() == *bytes)
            .unwrap_or(false);

        if up_to_date {
            continue;
        }

        let tmp = dir.join(format!("{file_name}.tmp"));
        if let Err(err) = fs::write(&tmp, bytes) {
            eprintln!(
                "[rift] failed to write temp embedded companion JAR {}: {err}",
                tmp.display()
            );
            continue;
        }
        if let Err(err) = fs::rename(&tmp, &dest) {
            // On Windows, fs::rename may fail if dest already exists or is briefly locked;
            // fall back to removing dest first or writing directly.
            let _ = fs::remove_file(&dest);
            if fs::rename(&tmp, &dest).is_err() {
                let _ = fs::remove_file(&tmp);
                if let Err(write_err) = fs::write(&dest, bytes) {
                    eprintln!(
                        "[rift] failed to save embedded companion JAR {}: {err} / {write_err}",
                        dest.display()
                    );
                }
            }
        }
    }

    Some(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_companion_jars_extract_and_are_discoverable() {
        assert!(
            !EMBEDDED_COMPANION_JARS.is_empty(),
            "expected at least one embedded Rift Companion JAR in src-tauri/resources/companion"
        );

        let tmp_root = std::env::temp_dir().join(format!(
            "rift-embedded-companion-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&tmp_root);

        let dir = sync_embedded_companion_jars(&tmp_root).expect("sync should return dir");
        let discovered = rift_core::companion::discover_bundled_jars(&[dir.clone()]);
        assert!(
            !discovered.is_empty(),
            "discover_bundled_jars should find extracted Rift Companion JAR(s) in {}",
            dir.display()
        );

        // Stale JARs from older launcher versions should be cleaned up on re-sync
        let stale = dir.join("rift-companion-mc1.20.4-0.0.1.jar");
        fs::write(&stale, b"stale").unwrap();
        sync_embedded_companion_jars(&tmp_root);
        assert!(!stale.exists(), "stale JAR should be removed");

        let _ = fs::remove_dir_all(&tmp_root);
    }
}
