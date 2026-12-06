use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use reqwest::Url;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tempfile::Builder;
use tokio::io::AsyncWriteExt;
use zip::ZipArchive;

use super::{parse_level_dat_bytes, strip_mc_formatting};
use crate::error::{RiftError, RiftResult};

const MAX_DOWNLOAD_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_EXTRACTED_BYTES: u64 = 8 * 1024 * 1024 * 1024;
const MAX_LEVEL_DAT_BYTES: u64 = 16 * 1024 * 1024;
const SOURCE_FILE: &str = ".rift-world-source";
static WORLD_INSTALL_LOCK: Mutex<()> = Mutex::new(());

#[derive(Deserialize)]
struct MapDownload {
    id: String,
    title: String,
    download: String,
    sha256: Option<String>,
}

#[derive(Deserialize, Serialize)]
pub(super) struct WorldCatalogSource {
    pub id: String,
    pub level_name: String,
}

pub async fn download_instance_world(instance_dir: &Path, map_id: &str) -> RiftResult<()> {
    let catalog: Vec<MapDownload> = serde_json::from_str(include_str!("world_catalog.json"))?;
    let map = catalog
        .into_iter()
        .find(|map| map.id == map_id)
        .ok_or_else(|| RiftError::NotFound(format!("Map '{map_id}' is not in the catalog")))?;
    let url = Url::parse(&map.download)
        .map_err(|error| RiftError::Validation(format!("Invalid map download URL: {error}")))?;

    let saves = instance_dir.join("saves");
    fs::create_dir_all(&saves)?;
    if world_is_installed(&saves, &map.id)? {
        return Ok(());
    }

    let mut response = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .build()?
        .get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(reqwest::Error::without_url)?;

    if response
        .content_length()
        .is_some_and(|size| size > MAX_DOWNLOAD_BYTES)
    {
        return Err(RiftError::Validation("Map ZIP exceeds 2 GiB".into()));
    }

    let staging = Builder::new().prefix(".rift-map-").tempdir_in(&saves)?;
    let archive_path = staging.path().join("map.zip");
    let mut file = tokio::fs::File::create(&archive_path).await?;
    let mut received = 0u64;
    let mut sha256 = map.sha256.as_ref().map(|_| Sha256::new());
    while let Some(chunk) = response.chunk().await.map_err(reqwest::Error::without_url)? {
        received += chunk.len() as u64;
        if received > MAX_DOWNLOAD_BYTES {
            return Err(RiftError::Validation("Map ZIP exceeds 2 GiB".into()));
        }
        if let Some(hash) = &mut sha256 {
            hash.update(&chunk);
        }
        file.write_all(&chunk).await?;
    }
    if let Some((hash, expected)) = sha256.zip(map.sha256) {
        if format!("{:x}", hash.finalize()) != expected {
            return Err(RiftError::Validation(
                "Map ZIP failed checksum verification".into(),
            ));
        }
    }
    file.flush().await?;
    drop(file);

    tokio::task::spawn_blocking(move || {
        let extracted = staging.path().join("world");
        let level_name = extract_world(&archive_path, &extracted)?;
        let source = WorldCatalogSource { id: map.id, level_name };
        install_world(&saves, &extracted, &world_folder_name(&map.title), &source)
    })
    .await
    .map_err(|error| io::Error::other(format!("Map installation stopped: {error}")))?
}

fn zip_error(error: zip::result::ZipError) -> RiftError {
    RiftError::Validation(format!("Expected a Minecraft Java map ZIP: {error}"))
}

fn is_windows_device_name(name: &str) -> bool {
    let base = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || ["COM", "LPT"].iter().any(|prefix| {
            base.strip_prefix(prefix).is_some_and(|suffix| {
                matches!(suffix.as_bytes(), [b'0'..=b'9']) || matches!(suffix, "¹" | "²" | "³")
            })
        })
}

fn valid_zip_segment(segment: &str) -> bool {
    !segment.is_empty()
        && !segment.ends_with(['.', ' '])
        && !segment
            .chars()
            .any(|c| c.is_control() || "<>:\"|?*".contains(c))
        && !is_windows_device_name(segment)
}

fn extract_world(archive_path: &Path, output: &Path) -> RiftResult<String> {
    let mut archive = ZipArchive::new(File::open(archive_path)?).map_err(zip_error)?;
    let mut entries = Vec::new();
    let mut world_root = None;
    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(zip_error)?;
        let name = entry.name().replace('\\', "/");
        let name = name.trim_start_matches("./").trim_end_matches('/');
        if name.starts_with("__MACOSX/") || name == "__MACOSX" {
            continue;
        }
        if !name.split('/').all(valid_zip_segment) || entry.is_symlink() {
            return Err(RiftError::Validation(
                "Map ZIP contains an unsafe entry".into(),
            ));
        }
        let path = PathBuf::from(name);
        if entry.is_file() && path.file_name().is_some_and(|name| name == "level.dat") {
            let root = path.parent().expect("checked relative filename").to_path_buf();
            if world_root.replace(root).is_some() {
                return Err(RiftError::Validation(
                    "Map ZIP must contain a single world".into(),
                ));
            }
        }
        entries.push((index, path));
    }

    let root = world_root.ok_or_else(|| {
        RiftError::Validation("Map ZIP does not contain a Java world (level.dat)".into())
    })?;
    let mut total_size = 0u64;
    fs::create_dir(output)?;
    for (index, path) in entries {
        let Ok(relative) = path.strip_prefix(&root) else {
            continue;
        };
        if relative.as_os_str().is_empty()
            || relative == Path::new("session.lock")
            || relative == Path::new(SOURCE_FILE)
        {
            continue;
        }
        let entry = archive.by_index(index).map_err(zip_error)?;
        let destination = output.join(relative);
        if entry.is_dir() {
            fs::create_dir_all(destination)?;
            continue;
        }
        let size = entry.size();
        total_size = total_size.saturating_add(size);
        if total_size > MAX_EXTRACTED_BYTES {
            return Err(RiftError::Validation("Unpacked map exceeds 8 GiB".into()));
        }
        if relative == Path::new("level.dat") && size > MAX_LEVEL_DAT_BYTES {
            return Err(RiftError::Validation("Map level.dat exceeds 16 MiB".into()));
        }
        fs::create_dir_all(destination.parent().expect("path inside output"))?;
        let mut file = File::options()
            .write(true)
            .create_new(true)
            .open(destination)?;
        if io::copy(&mut entry.take(size + 1), &mut file)? != size {
            return Err(RiftError::Validation(
                "Map ZIP entry has an invalid size".into(),
            ));
        }
    }

    let level_name = parse_level_dat_bytes(&fs::read(output.join("level.dat"))?)
        .and_then(|meta| meta.level_name)
        .ok_or_else(|| RiftError::Validation("Map ZIP contains an invalid Java level.dat".into()))?;
    Ok(strip_mc_formatting(&level_name))
}

fn world_folder_name(title: &str) -> String {
    let name: String = title.chars()
        .take(45)
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*.".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let name = name.trim();
    let name = if name.is_empty() || is_windows_device_name(name) {
        "World"
    } else {
        name
    };
    name.to_owned()
}

pub(super) fn read_catalog_source(world: &Path) -> Option<WorldCatalogSource> {
    let path = world.join(SOURCE_FILE);
    if !path.symlink_metadata().ok()?.is_file() {
        return None;
    }
    serde_json::from_reader(File::open(path).ok()?.take(64 * 1024)).ok()
}

fn world_is_installed(saves: &Path, map_id: &str) -> RiftResult<bool> {
    for entry in fs::read_dir(saves)? {
        let entry = entry?;
        if entry.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        let path = entry.path();
        if path.join("level.dat").is_file()
            && read_catalog_source(&path).is_some_and(|source| source.id == map_id)
        {
            return Ok(true);
        }
    }
    Ok(false)
}

fn install_world(saves: &Path, extracted: &Path, name: &str, source: &WorldCatalogSource) -> RiftResult<()> {
    let _guard = WORLD_INSTALL_LOCK
        .lock()
        .map_err(|_| RiftError::LockPoisoned)?;
    if world_is_installed(saves, &source.id)? {
        return Ok(());
    }
    let mut destination = saves.join(name);
    for suffix in 2.. {
        match destination.symlink_metadata() {
            Err(error) if error.kind() == io::ErrorKind::NotFound => break,
            Err(error) => return Err(error.into()),
            Ok(_) => destination = saves.join(format!("{name} ({suffix})")),
        }
    }
    fs::write(extracted.join(SOURCE_FILE), serde_json::to_vec(source)?)?;
    fs::rename(extracted, destination)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use tempfile::tempdir;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    use super::*;
    use crate::content::tests::build_sample_level_dat;

    fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let mut zip = ZipWriter::new(File::create(path).unwrap());
        for (name, data) in entries {
            zip.start_file(*name, SimpleFileOptions::default()).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
    }

    #[test]
    fn installs_wrapped_world_beside_existing_save() {
        let temp = tempdir().unwrap();
        let archive = temp.path().join("map.zip");
        let extracted = temp.path().join("extracted");
        let level = build_sample_level_dat();
        write_zip(
            &archive,
            &[
                ("Map release/README.txt", b"Instructions"),
                ("Map release/Adventure/level.dat", &level),
                ("Map release/Adventure/region/r.0.0.mca", b"Region data"),
                ("Map release/Adventure/session.lock", b"Old lock file"),
            ],
        );

        let existing = temp.path().join("Adventure");
        fs::create_dir(&existing).unwrap();
        fs::write(existing.join("level.dat"), b"Existing world").unwrap();

        let level_name = extract_world(&archive, &extracted).unwrap();
        let source = WorldCatalogSource { id: "adventure".into(), level_name };
        install_world(temp.path(), &extracted, "Adventure", &source).unwrap();

        let installed = temp.path().join("Adventure (2)");
        assert_eq!(fs::read(installed.join("level.dat")).unwrap(), level);
        assert!(installed.join("region/r.0.0.mca").is_file());
        assert!(!installed.join("session.lock").exists());
        assert!(!installed.join("README.txt").exists());
        assert_eq!(read_catalog_source(&installed).unwrap().id, "adventure");
        assert_eq!(fs::read(existing.join("level.dat")).unwrap(), b"Existing world");

        assert_eq!(extract_world(&archive, &extracted).unwrap(), source.level_name);
        install_world(temp.path(), &extracted, "Adventure", &source).unwrap();
        assert!(!temp.path().join("Adventure (3)").exists());
    }

    #[test]
    fn recognizes_world_at_zip_root() {
        let temp = tempdir().unwrap();
        let archive = temp.path().join("map.zip");
        let level = build_sample_level_dat();
        write_zip(&archive, &[("level.dat", &level)]);

        let extracted = temp.path().join("extracted");
        assert_eq!(
            extract_world(&archive, &extracted).unwrap(),
            "Pine Survival"
        );
    }

    #[test]
    fn rejects_invalid_and_unsafe_maps() {
        let temp = tempdir().unwrap();
        let archive = temp.path().join("map.zip");
        let level = build_sample_level_dat();
        for entries in [
            vec![("readme.txt", b"Map page".as_slice())],
            vec![("level.dat", b"Invalid game data".as_slice())],
            vec![("level.dat", level.as_slice()), ("../outside.txt", b"Unsafe")],
            vec![("a/level.dat", level.as_slice()), ("b/level.dat", level.as_slice())],
        ] {
            let stage = tempdir().unwrap();
            write_zip(&archive, &entries);
            assert!(extract_world(&archive, &stage.path().join("extracted")).is_err());
        }
    }
}
