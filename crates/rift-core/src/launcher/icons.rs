use std::collections::{HashMap, HashSet};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use image::imageops::{self, FilterType};
use image::{ImageFormat, Rgba, RgbaImage};
use serde_json::{json, Value};
use sha1::{Digest, Sha1};

use crate::error::{RiftError, RiftResult};
use crate::instances::{Instance, ModLoader};
use crate::storage::AppPaths;

const LOADER_VANILLA_PNG: &[u8] = include_bytes!("../../../../src/assets/loaders/vanilla.png");
const LOADER_FABRIC_PNG: &[u8] = include_bytes!("../../../../src/assets/loaders/fabric.png");
const LOADER_QUILT_PNG: &[u8] = include_bytes!("../../../../src/assets/loaders/quilt.png");
const LOADER_FORGE_PNG: &[u8] = include_bytes!("../../../../src/assets/loaders/forge.png");
const LOADER_NEOFORGE_PNG: &[u8] = include_bytes!("../../../../src/assets/loaders/neoforge.png");
const RIFT_APP_ICON_PNG: &[u8] = include_bytes!("../../../../src-tauri/icons/icon.png");

const ICON_CACHE_VERSION: &str = "v5";
const SQUIRCLE_EXPONENT: f32 = 5.0;
// Calibrated directly against macOS Dock icons (Steam / Rift): Minecraft on
// macOS may display `icons/icon_256x256.png` or `icons/minecraft.icns`, so both
// share this exact plate ratio to line up flush with native `.app` icons.
const MACOS_PLATE_RATIO: f32 = 0.82;
const WINDOW_ICON_SIZES: [u32; 5] = [16, 32, 48, 128, 256];
const ICNS_ENTRIES: [(&[u8; 4], u32); 6] = [
    (b"icp4", 16),
    (b"icp5", 32),
    (b"icp6", 64),
    (b"ic07", 128),
    (b"ic08", 256),
    (b"ic09", 512),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IconSurfaceTheme {
    Dark,
    Light,
}

impl IconSurfaceTheme {
    fn as_str(self) -> &'static str {
        match self {
            Self::Dark => "dark",
            Self::Light => "light",
        }
    }
}

#[derive(Debug, Clone)]
pub struct PreparedLaunchIcon {
    /// Alternative `assets_root` whose icon entries point to the instance icon.
    pub assets_root: Option<PathBuf>,
    /// macOS `.icns` file suitable for `-Xdock:icon=...`.
    pub icns_path: PathBuf,
}

enum IconSource {
    Custom(Vec<u8>),
    Loader(ModLoader),
}

fn detect_system_theme() -> IconSurfaceTheme {
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = std::process::Command::new("defaults")
            .args(["read", "-g", "AppleInterfaceStyle"])
            .output()
        {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                if text.trim().eq_ignore_ascii_case("dark") {
                    return IconSurfaceTheme::Dark;
                }
            }
            // macOS omits `AppleInterfaceStyle` when Light Mode is active.
            return IconSurfaceTheme::Light;
        }
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        if let Ok(out) = std::process::Command::new("reg")
            .args([
                "query",
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                "/v",
                "AppsUseLightTheme",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                if text.contains("0x1") {
                    return IconSurfaceTheme::Light;
                }
                if text.contains("0x0") {
                    return IconSurfaceTheme::Dark;
                }
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(out) = std::process::Command::new("gsettings")
            .args(["get", "org.gnome.desktop.interface", "color-scheme"])
            .output()
        {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout).to_ascii_lowercase();
                if text.contains("light") {
                    return IconSurfaceTheme::Light;
                }
                if text.contains("dark") {
                    return IconSurfaceTheme::Dark;
                }
            }
        }
        if let Ok(gtk_theme) = std::env::var("GTK_THEME") {
            let lower = gtk_theme.to_ascii_lowercase();
            if lower.contains("light") {
                return IconSurfaceTheme::Light;
            }
            if lower.contains("dark") {
                return IconSurfaceTheme::Dark;
            }
        }
    }

    IconSurfaceTheme::Dark
}

/// Resolve the plate background theme from the operating system appearance.
pub fn resolve_icon_theme() -> IconSurfaceTheme {
    detect_system_theme()
}

fn loader_png_bytes(loader: ModLoader) -> &'static [u8] {
    match loader {
        ModLoader::Vanilla => LOADER_VANILLA_PNG,
        ModLoader::Fabric => LOADER_FABRIC_PNG,
        ModLoader::Quilt => LOADER_QUILT_PNG,
        ModLoader::Forge => LOADER_FORGE_PNG,
        ModLoader::NeoForge => LOADER_NEOFORGE_PNG,
    }
}

fn decode_data_url_bytes(raw: &str) -> Option<Vec<u8>> {
    let trimmed = raw.trim();
    let rest = trimmed.strip_prefix("data:")?;
    let (meta, payload) = rest.split_once(',')?;
    if !meta.ends_with(";base64") {
        return None;
    }
    let lower_meta = meta.to_lowercase();
    if lower_meta.starts_with("image/svg") {
        return None;
    }
    BASE64_STANDARD
        .decode(payload.trim().as_bytes())
        .ok()
        .filter(|b| !b.is_empty())
}

fn sha1_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha1::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

fn crop_to_square(img: &RgbaImage) -> RgbaImage {
    let (w, h) = img.dimensions();
    if w == h {
        return img.clone();
    }
    let side = w.min(h);
    let x = (w - side) / 2;
    let y = (h - side) / 2;
    imageops::crop_imm(img, x, y, side, side).to_image()
}

fn encode_png(img: &RgbaImage) -> RiftResult<Vec<u8>> {
    let mut out = Vec::new();
    img.write_to(&mut Cursor::new(&mut out), ImageFormat::Png)
        .map_err(|e| RiftError::Launch(format!("Failed encoding launch icon PNG: {e}")))?;
    Ok(out)
}

/// Detect whether an icon has transparent outer margins/background and
/// therefore benefits from being placed on a themed squircle plate.
fn needs_background_plate(img: &RgbaImage) -> bool {
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        return false;
    }
    let corners = [
        img.get_pixel(0, 0)[3],
        img.get_pixel(w - 1, 0)[3],
        img.get_pixel(0, h - 1)[3],
        img.get_pixel(w - 1, h - 1)[3],
    ];
    if corners.iter().any(|&a| a < 220) {
        return true;
    }
    let total = (w as usize) * (h as usize);
    let transparent = img.pixels().filter(|p| p[3] < 200).count();
    transparent * 100 >= total * 2
}

fn trim_transparent_bounds(img: &RgbaImage) -> RgbaImage {
    let (w, h) = img.dimensions();
    let mut min_x = w;
    let mut min_y = h;
    let mut max_x = 0u32;
    let mut max_y = 0u32;
    let mut found = false;

    for y in 0..h {
        for x in 0..w {
            if img.get_pixel(x, y)[3] > 8 {
                min_x = min_x.min(x);
                min_y = min_y.min(y);
                max_x = max_x.max(x);
                max_y = max_y.max(y);
                found = true;
            }
        }
    }

    if !found {
        return img.clone();
    }
    imageops::crop_imm(img, min_x, min_y, max_x - min_x + 1, max_y - min_y + 1).to_image()
}

fn squircle_coverage(px: u32, py: u32, cx: f32, cy: f32, half: f32) -> f32 {
    if half <= 0.0 {
        return 0.0;
    }
    let fx = px as f32 + 0.5;
    let fy = py as f32 + 0.5;
    let ax = (fx - cx).abs();
    let ay = (fy - cy).abs();
    let max_d = ax.max(ay);
    if max_d > half + 1.25 {
        return 0.0;
    }
    if ax < half * 0.65 && ay < half * 0.65 {
        return 1.0;
    }
    // 4x4 supersampling along the squircle perimeter for smooth Apple-style curves.
    let mut hits = 0u32;
    for sy in 0..4 {
        for sx in 0..4 {
            let sfx = (px as f32) + ((sx as f32) + 0.5) / 4.0;
            let sfy = (py as f32) + ((sy as f32) + 0.5) / 4.0;
            let nx = ((sfx - cx).abs() / half).powf(SQUIRCLE_EXPONENT);
            let ny = ((sfy - cy).abs() / half).powf(SQUIRCLE_EXPONENT);
            if nx + ny <= 1.0 {
                hits += 1;
            }
        }
    }
    (hits as f32) / 16.0
}

fn blend_rgba(dst: Rgba<u8>, src_r: f32, src_g: f32, src_b: f32, src_a: f32) -> Rgba<u8> {
    let dst_a = dst[3] as f32 / 255.0;
    let out_a = src_a + dst_a * (1.0 - src_a);
    if out_a <= 0.0001 {
        return Rgba([0, 0, 0, 0]);
    }
    let r = (src_r * src_a + (dst[0] as f32) * dst_a * (1.0 - src_a)) / out_a;
    let g = (src_g * src_a + (dst[1] as f32) * dst_a * (1.0 - src_a)) / out_a;
    let b = (src_b * src_a + (dst[2] as f32) * dst_a * (1.0 - src_a)) / out_a;
    Rgba([
        r.round().clamp(0.0, 255.0) as u8,
        g.round().clamp(0.0, 255.0) as u8,
        b.round().clamp(0.0, 255.0) as u8,
        (out_a * 255.0).round().clamp(0.0, 255.0) as u8,
    ])
}

fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t.clamp(0.0, 1.0)
}

fn draw_macos_drop_shadow(
    canvas: &mut RgbaImage,
    cx: f32,
    cy: f32,
    half: f32,
    theme: IconSurfaceTheme,
) {
    let size = canvas.width();
    let offset_y = (size as f32) * 0.012;
    let spread = ((size as f32) * 0.032).max(1.5);
    let max_alpha = match theme {
        IconSurfaceTheme::Dark => 0.34,
        IconSurfaceTheme::Light => 0.16,
    };

    for y in 0..size {
        for x in 0..size {
            let fx = x as f32 + 0.5;
            let fy = y as f32 + 0.5;
            let dx = (fx - cx).abs() / (half + spread);
            let dy = (fy - (cy + offset_y)).abs() / (half + spread);
            let metric = (dx.powf(SQUIRCLE_EXPONENT) + dy.powf(SQUIRCLE_EXPONENT))
                .powf(1.0 / SQUIRCLE_EXPONENT);
            if metric <= 1.0 {
                let inner_ratio = half / (half + spread);
                let alpha = if metric <= inner_ratio {
                    max_alpha
                } else {
                    let t = 1.0 - (metric - inner_ratio) / (1.0 - inner_ratio);
                    max_alpha * t * t
                };
                if alpha > 0.002 {
                    let dst = *canvas.get_pixel(x, y);
                    canvas.put_pixel(x, y, blend_rgba(dst, 0.0, 0.0, 0.0, alpha));
                }
            }
        }
    }
}

fn render_icon_frame(
    src: &RgbaImage,
    size: u32,
    theme: IconSurfaceTheme,
    is_pixel_art: bool,
    with_plate: bool,
    plate_ratio: f32,
    with_shadow: bool,
) -> RgbaImage {
    let mut canvas = RgbaImage::from_pixel(size, size, Rgba([0, 0, 0, 0]));
    let cx = (size as f32) / 2.0;
    let cy = (size as f32) / 2.0;
    let plate_side = (size as f32) * plate_ratio;
    let half = plate_side / 2.0;
    let border_thickness = ((size as f32) / 256.0).max(0.8);
    let inner_half = (half - border_thickness).max(1.0);
    let filter = if is_pixel_art {
        FilterType::Nearest
    } else {
        FilterType::CatmullRom
    };

    if with_shadow && size >= 64 {
        draw_macos_drop_shadow(&mut canvas, cx, cy, half, theme);
    }

    if with_plate {
        let (top_rgb, bot_rgb, border_top, border_bot) = match theme {
            IconSurfaceTheme::Dark => (
                (38.0, 38.0, 41.0), // #262629
                (21.0, 21.0, 23.0), // #151517
                (255.0, 255.0, 255.0, 0.18),
                (255.0, 255.0, 255.0, 0.05),
            ),
            IconSurfaceTheme::Light => (
                (253.0, 253.0, 254.0), // #fdfdfe
                (235.0, 235.0, 238.0), // #ebebee
                (0.0, 0.0, 0.0, 0.08),
                (0.0, 0.0, 0.0, 0.12),
            ),
        };

        for y in 0..size {
            let v_t = ((y as f32 + 0.5) - (cy - half)) / plate_side;
            let r = lerp(top_rgb.0, bot_rgb.0, v_t);
            let g = lerp(top_rgb.1, bot_rgb.1, v_t);
            let b = lerp(top_rgb.2, bot_rgb.2, v_t);
            let br = lerp(border_top.0, border_bot.0, v_t);
            let bg = lerp(border_top.1, border_bot.1, v_t);
            let bb = lerp(border_top.2, border_bot.2, v_t);
            let ba = lerp(border_top.3, border_bot.3, v_t);

            for x in 0..size {
                let outer = squircle_coverage(x, y, cx, cy, half);
                if outer <= 0.0 {
                    continue;
                }
                let mut px = blend_rgba(*canvas.get_pixel(x, y), r, g, b, outer);
                let inner = squircle_coverage(x, y, cx, cy, inner_half);
                let rim = (outer - inner).clamp(0.0, 1.0);
                if rim > 0.0 {
                    px = blend_rgba(px, br, bg, bb, rim * ba);
                }
                canvas.put_pixel(x, y, px);
            }
        }

        // Fit the trimmed artwork cleanly inside the squircle plate.
        let glyph_ratio = if size <= 32 { 0.80 } else { 0.74 };
        let max_dim = (plate_side * glyph_ratio).round().max(1.0) as u32;
        let (sw, sh) = src.dimensions();
        let scale = (max_dim as f32) / (sw.max(sh).max(1) as f32);
        let tw = ((sw as f32) * scale).round().max(1.0) as u32;
        let th = ((sh as f32) * scale).round().max(1.0) as u32;
        let resized = if sw == tw && sh == th {
            src.clone()
        } else {
            imageops::resize(src, tw, th, filter)
        };
        let ox = ((size as i64) - (tw as i64)) / 2;
        let oy = ((size as i64) - (th as i64)) / 2;
        imageops::overlay(&mut canvas, &resized, ox, oy);
    } else {
        // Full-bleed square icon: crop to plate size and clip cleanly to the squircle.
        let sq = crop_to_square(src);
        let side = plate_side.round().max(1.0) as u32;
        let offset = ((size as f32) - (side as f32)) / 2.0;
        let resized = if sq.width() == side {
            sq
        } else {
            imageops::resize(&sq, side, side, filter)
        };
        let rim_color = match theme {
            IconSurfaceTheme::Dark => (255.0, 255.0, 255.0, 0.08),
            IconSurfaceTheme::Light => (0.0, 0.0, 0.0, 0.08),
        };
        let ox = offset.round() as i32;
        let oy = offset.round() as i32;

        for y in 0..size {
            let sy = (y as i32) - oy;
            if sy < 0 || sy >= side as i32 {
                continue;
            }
            for x in 0..size {
                let sx = (x as i32) - ox;
                if sx < 0 || sx >= side as i32 {
                    continue;
                }
                let outer = squircle_coverage(x, y, cx, cy, half);
                if outer <= 0.0 {
                    continue;
                }
                let sp = resized.get_pixel(sx as u32, sy as u32);
                let mut px = blend_rgba(
                    *canvas.get_pixel(x, y),
                    sp[0] as f32,
                    sp[1] as f32,
                    sp[2] as f32,
                    (sp[3] as f32 / 255.0) * outer,
                );
                let inner = squircle_coverage(x, y, cx, cy, inner_half);
                let rim = (outer - inner).clamp(0.0, 1.0);
                if rim > 0.0 {
                    px = blend_rgba(
                        px,
                        rim_color.0,
                        rim_color.1,
                        rim_color.2,
                        rim * rim_color.3,
                    );
                }
                canvas.put_pixel(x, y, px);
            }
        }
    }

    canvas
}

fn build_icns(
    src: &RgbaImage,
    theme: IconSurfaceTheme,
    is_pixel_art: bool,
    with_plate: bool,
) -> RiftResult<Vec<u8>> {
    let mut chunks: Vec<(&[u8; 4], Vec<u8>)> = Vec::with_capacity(ICNS_ENTRIES.len());
    let mut total_len: usize = 8;

    for (ostype, size) in ICNS_ENTRIES {
        let frame = render_icon_frame(
            src,
            size,
            theme,
            is_pixel_art,
            with_plate,
            MACOS_PLATE_RATIO,
            true,
        );
        let png = encode_png(&frame)?;
        total_len += 8 + png.len();
        chunks.push((ostype, png));
    }

    let mut out = Vec::with_capacity(total_len);
    out.extend_from_slice(b"icns");
    out.extend_from_slice(&(total_len as u32).to_be_bytes());
    for (ostype, png) in chunks {
        out.extend_from_slice(ostype);
        out.extend_from_slice(&((8 + png.len()) as u32).to_be_bytes());
        out.extend_from_slice(&png);
    }
    Ok(out)
}

fn resolve_source(instance: &Instance, theme: IconSurfaceTheme) -> (IconSource, String) {
    let theme_tag = theme.as_str();
    if let Some(raw) = instance.icon_data.as_deref() {
        if let Some(bytes) = decode_data_url_bytes(raw) {
            let key = format!(
                "custom-{}-{theme_tag}",
                &sha1_hex(&[bytes.as_slice(), ICON_CACHE_VERSION.as_bytes()].concat())[..16]
            );
            return (IconSource::Custom(bytes), key);
        }
    }
    let key = format!(
        "loader-{}-{ICON_CACHE_VERSION}-{theme_tag}",
        instance.loader.as_str()
    );
    (IconSource::Loader(instance.loader.clone()), key)
}

fn ensure_icon_files(
    icon_dir: &Path,
    source: IconSource,
    theme: IconSurfaceTheme,
) -> RiftResult<()> {
    let icns_path = icon_dir.join("minecraft.icns");
    let all_present = icns_path.is_file()
        && WINDOW_ICON_SIZES
            .iter()
            .all(|s| icon_dir.join(format!("icon_{s}x{s}.png")).is_file());
    if all_present {
        return Ok(());
    }

    std::fs::create_dir_all(icon_dir)?;

    let decoded = match source {
        IconSource::Custom(bytes) => match image::load_from_memory(&bytes) {
            Ok(img) => img.to_rgba8(),
            Err(_) => image::load_from_memory(RIFT_APP_ICON_PNG)
                .map_err(|e| RiftError::Launch(format!("Failed decoding fallback icon: {e}")))?
                .to_rgba8(),
        },
        IconSource::Loader(loader) => {
            let bytes = loader_png_bytes(loader);
            image::load_from_memory(bytes)
                .or_else(|_| image::load_from_memory(RIFT_APP_ICON_PNG))
                .map_err(|e| RiftError::Launch(format!("Failed decoding loader icon: {e}")))?
                .to_rgba8()
        }
    };

    let with_plate = needs_background_plate(&decoded);
    let is_pixel_art = decoded.width().max(decoded.height()) <= 64;
    let artwork = if with_plate {
        trim_transparent_bounds(&decoded)
    } else {
        crop_to_square(&decoded)
    };

    for size in WINDOW_ICON_SIZES {
        let plate_ratio = if cfg!(target_os = "macos") {
            if size <= 32 {
                0.88
            } else {
                MACOS_PLATE_RATIO
            }
        } else if size <= 32 {
            1.0
        } else {
            0.94
        };
        let frame = render_icon_frame(
            &artwork,
            size,
            theme,
            is_pixel_art,
            with_plate,
            plate_ratio,
            false,
        );
        let png = encode_png(&frame)?;
        std::fs::write(icon_dir.join(format!("icon_{size}x{size}.png")), png)?;
    }

    let icns = build_icns(&artwork, theme, is_pixel_art, with_plate)?;
    std::fs::write(&icns_path, icns)?;

    Ok(())
}

fn replacement_file_for_asset_key(key: &str) -> Option<&'static str> {
    let lower = key.to_ascii_lowercase();
    let tail = lower.strip_prefix("minecraft/").unwrap_or(lower.as_str());
    let file_name = tail
        .strip_prefix("icons/snapshot/")
        .or_else(|| tail.strip_prefix("icons/"))?;
    match file_name {
        "icon_16x16.png" => Some("icon_16x16.png"),
        "icon_32x32.png" => Some("icon_32x32.png"),
        "icon_48x48.png" => Some("icon_48x48.png"),
        "icon_128x128.png" => Some("icon_128x128.png"),
        "icon_256x256.png" => Some("icon_256x256.png"),
        "minecraft.icns" => Some("minecraft.icns"),
        _ => None,
    }
}

fn index_stamp(path: &Path) -> RiftResult<String> {
    let meta = std::fs::metadata(path)?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Ok(format!("{}:{mtime}", meta.len()))
}

#[cfg(unix)]
fn link_dir_entries(
    real_objects: &Path,
    overlay_objects: &Path,
    touched_buckets: &HashSet<String>,
) -> RiftResult<()> {
    for entry in std::fs::read_dir(real_objects)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        let src = entry.path();
        let dst = overlay_objects.join(&name);

        if touched_buckets.contains(&name) && src.is_dir() {
            std::fs::create_dir_all(&dst)?;
            for file_entry in std::fs::read_dir(&src)? {
                let file_entry = file_entry?;
                let fsrc = file_entry.path();
                let fdst = dst.join(file_entry.file_name());
                std::os::unix::fs::symlink(&fsrc, &fdst)?;
            }
        } else {
            std::os::unix::fs::symlink(&src, &dst)?;
        }
    }
    Ok(())
}

#[cfg(windows)]
fn create_junctions_batch(pairs: &[(PathBuf, PathBuf)]) -> RiftResult<()> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    for chunk in pairs.chunks(32) {
        let mut expr = String::new();
        for (i, (dst, src)) in chunk.iter().enumerate() {
            if i > 0 {
                expr.push_str(" & ");
            }
            expr.push_str(&format!(
                "mklink /J \"{}\" \"{}\"",
                dst.display(),
                src.display()
            ));
        }
        let status = Command::new("cmd")
            .args(["/C", &expr])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|e| RiftError::Launch(format!("Failed creating asset junctions: {e}")))?;
        if !status.success() {
            return Err(RiftError::Launch(format!(
                "mklink /J failed with status {status}"
            )));
        }
    }
    Ok(())
}

#[cfg(windows)]
fn link_dir_entries(
    real_objects: &Path,
    overlay_objects: &Path,
    touched_buckets: &HashSet<String>,
) -> RiftResult<()> {
    let mut junctions: Vec<(PathBuf, PathBuf)> = Vec::new();
    for entry in std::fs::read_dir(real_objects)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        let src = entry.path();
        let dst = overlay_objects.join(&name);

        if touched_buckets.contains(&name) && src.is_dir() {
            std::fs::create_dir_all(&dst)?;
            for file_entry in std::fs::read_dir(&src)? {
                let file_entry = file_entry?;
                let fsrc = file_entry.path();
                let fdst = dst.join(file_entry.file_name());
                if std::fs::hard_link(&fsrc, &fdst).is_err() {
                    std::fs::copy(&fsrc, &fdst)?;
                }
            }
        } else if src.is_dir() {
            junctions.push((dst, src));
        }
    }
    if !junctions.is_empty() {
        create_junctions_batch(&junctions)?;
    }
    Ok(())
}

#[cfg(windows)]
fn remove_overlay_objects(overlay_objects: &Path) {
    if !overlay_objects.exists() {
        return;
    }
    // Remove junctions without recursing into Mojang's shared asset buckets.
    if let Ok(entries) = std::fs::read_dir(overlay_objects) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                let _ = std::fs::remove_dir(&p).or_else(|_| std::fs::remove_dir_all(&p));
            } else {
                let _ = std::fs::remove_file(&p);
            }
        }
    }
    let _ = std::fs::remove_dir_all(overlay_objects);
}

#[cfg(not(windows))]
fn remove_overlay_objects(overlay_objects: &Path) {
    if overlay_objects.exists() {
        let _ = std::fs::remove_dir_all(overlay_objects);
    }
}

fn prepare_asset_overlay(
    icon_dir: &Path,
    real_assets_dir: &Path,
    asset_index_id: &str,
) -> RiftResult<Option<PathBuf>> {
    let real_index_path = real_assets_dir
        .join("indexes")
        .join(format!("{asset_index_id}.json"));
    let real_objects = real_assets_dir.join("objects");
    if !real_index_path.is_file() || !real_objects.is_dir() {
        return Ok(None);
    }

    let overlay_root = icon_dir.join("assets").join(asset_index_id);
    let overlay_indexes = overlay_root.join("indexes");
    let overlay_index_path = overlay_indexes.join(format!("{asset_index_id}.json"));
    let overlay_objects = overlay_root.join("objects");
    let stamp_path = overlay_root.join(".stamp");
    let expected_stamp = index_stamp(&real_index_path)?;

    if overlay_index_path.is_file()
        && overlay_objects.is_dir()
        && std::fs::read_to_string(&stamp_path)
            .map(|s| s == expected_stamp)
            .unwrap_or(false)
    {
        return Ok(Some(overlay_root));
    }

    let raw_index = std::fs::read_to_string(&real_index_path)?;
    let mut parsed: Value = serde_json::from_str(&raw_index)?;
    let Some(objects_map) = parsed.get_mut("objects").and_then(Value::as_object_mut) else {
        return Ok(None);
    };

    let mut file_cache: HashMap<&'static str, (Vec<u8>, String)> = HashMap::new();
    let mut replacements: HashMap<String, Vec<u8>> = HashMap::new();
    let mut touched_buckets: HashSet<String> = HashSet::new();
    let mut patched_any = false;

    for (key, val) in objects_map.iter_mut() {
        let Some(file_name) = replacement_file_for_asset_key(key) else {
            continue;
        };
        let entry = match file_cache.get(file_name) {
            Some(e) => e,
            None => {
                let bytes = std::fs::read(icon_dir.join(file_name))?;
                let hash = sha1_hex(&bytes);
                file_cache.insert(file_name, (bytes, hash));
                file_cache.get(file_name).unwrap()
            }
        };
        let (bytes, hash) = entry;
        *val = json!({
            "hash": hash,
            "size": bytes.len(),
        });
        touched_buckets.insert(hash[..2].to_string());
        replacements.insert(hash.clone(), bytes.clone());
        patched_any = true;
    }

    if !patched_any {
        return Ok(None);
    }

    remove_overlay_objects(&overlay_objects);
    std::fs::create_dir_all(&overlay_indexes)?;
    std::fs::create_dir_all(&overlay_objects)?;

    link_dir_entries(&real_objects, &overlay_objects, &touched_buckets)?;

    for (hash, bytes) in replacements {
        let bucket = overlay_objects.join(&hash[..2]);
        std::fs::create_dir_all(&bucket)?;
        std::fs::write(bucket.join(&hash), bytes)?;
    }

    let patched_json = serde_json::to_vec(&parsed)?;
    std::fs::write(&overlay_index_path, patched_json)?;
    std::fs::write(&stamp_path, expected_stamp)?;

    Ok(Some(overlay_root))
}

/// Prepare cached icon files and (for non-virtual asset indexes) a lightweight
/// `assets_root` overlay that overrides Minecraft's window & Dock icons on all
/// platforms without modifying Mojang's shared asset cache.
pub fn prepare_launch_icon(
    paths: &AppPaths,
    instance: &Instance,
    prepared_assets_root: &Path,
    asset_index_id: &str,
) -> RiftResult<PreparedLaunchIcon> {
    let theme = resolve_icon_theme();
    let (source, key) = resolve_source(instance, theme);
    let icon_dir = paths.cache_dir.join("instance-icons").join(key);
    ensure_icon_files(&icon_dir, source, theme)?;

    let icns_path = icon_dir.join("minecraft.icns");
    let is_shared_assets_root = prepared_assets_root == paths.assets_dir;
    let assets_root = if is_shared_assets_root {
        prepare_asset_overlay(&icon_dir, &paths.assets_dir, asset_index_id)?
    } else {
        None
    };

    Ok(PreparedLaunchIcon {
        assets_root,
        icns_path,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_minecraft_icon_asset_keys() {
        assert_eq!(
            replacement_file_for_asset_key("icons/icon_16x16.png"),
            Some("icon_16x16.png")
        );
        assert_eq!(
            replacement_file_for_asset_key("icons/snapshot/minecraft.icns"),
            Some("minecraft.icns")
        );
        assert_eq!(
            replacement_file_for_asset_key("minecraft/icons/icon_256x256.png"),
            Some("icon_256x256.png")
        );
        assert_eq!(
            replacement_file_for_asset_key("minecraft/sounds/ui/button/click.ogg"),
            None
        );
    }

    #[test]
    fn loader_icons_get_themed_squircle_plate_with_margins() {
        let img = image::load_from_memory(LOADER_FABRIC_PNG)
            .unwrap()
            .to_rgba8();
        assert!(needs_background_plate(&img));
        let artwork = trim_transparent_bounds(&img);

        let dark = render_icon_frame(
            &artwork,
            256,
            IconSurfaceTheme::Dark,
            true,
            true,
            MACOS_PLATE_RATIO,
            true,
        );
        let light = render_icon_frame(
            &artwork,
            256,
            IconSurfaceTheme::Light,
            true,
            true,
            MACOS_PLATE_RATIO,
            true,
        );
        // Outer corners stay transparent (plate is inset to match macOS Dock sizing).
        assert!(dark.get_pixel(0, 0)[3] < 20);
        // Plate background inside top-left region is opaque and matches dark vs light theme.
        let dp = dark.get_pixel(64, 64);
        let lp = light.get_pixel(64, 64);
        assert_eq!(dp[3], 255);
        assert_eq!(lp[3], 255);
        assert!(dp[0] < 60);
        assert!(lp[0] > 220);
    }

    #[test]
    fn builds_valid_icns_header_and_chunks() {
        let img = image::load_from_memory(LOADER_FABRIC_PNG)
            .unwrap()
            .to_rgba8();
        let artwork = trim_transparent_bounds(&img);
        let icns = build_icns(&artwork, IconSurfaceTheme::Dark, true, true).unwrap();
        assert_eq!(&icns[..4], b"icns");
        let total = u32::from_be_bytes([icns[4], icns[5], icns[6], icns[7]]) as usize;
        assert_eq!(total, icns.len());
        assert!(total > 100);
    }

    #[test]
    fn builds_overlay_without_modifying_real_assets() {
        let root = std::env::temp_dir().join(format!("rift-icon-test-{}", uuid::Uuid::new_v4()));
        let paths = AppPaths::new(root.clone()).unwrap();
        let real_index_dir = paths.assets_dir.join("indexes");
        let real_objects = paths.assets_dir.join("objects");
        let bucket_ab = real_objects.join("ab");
        let bucket_cd = real_objects.join("cd");
        std::fs::create_dir_all(&real_index_dir).unwrap();
        std::fs::create_dir_all(&bucket_ab).unwrap();
        std::fs::create_dir_all(&bucket_cd).unwrap();
        std::fs::write(bucket_ab.join("ab0001"), b"orig-icon").unwrap();
        std::fs::write(bucket_cd.join("cd0002"), b"sound-data").unwrap();

        let idx_path = real_index_dir.join("19.json");
        let idx = json!({
            "objects": {
                "icons/icon_16x16.png": { "hash": "ab0001", "size": 9 },
                "icons/minecraft.icns": { "hash": "ab0003", "size": 10 },
                "minecraft/sounds/click.ogg": { "hash": "cd0002", "size": 10 }
            }
        });
        std::fs::write(&idx_path, serde_json::to_vec(&idx).unwrap()).unwrap();

        let icon_dir = paths
            .cache_dir
            .join("instance-icons")
            .join("loader-fabric-v2-dark");
        ensure_icon_files(
            &icon_dir,
            IconSource::Loader(ModLoader::Fabric),
            IconSurfaceTheme::Dark,
        )
        .unwrap();
        let overlay = prepare_asset_overlay(&icon_dir, &paths.assets_dir, "19")
            .unwrap()
            .expect("overlay should be built");

        let patched: Value =
            serde_json::from_slice(&std::fs::read(overlay.join("indexes/19.json")).unwrap())
                .unwrap();
        let icon_hash = patched["objects"]["icons/icon_16x16.png"]["hash"]
            .as_str()
            .unwrap();
        assert_ne!(icon_hash, "ab0001");
        assert!(overlay
            .join("objects")
            .join(&icon_hash[..2])
            .join(icon_hash)
            .is_file());
        // Unmodified assets remain readable through overlay.
        assert_eq!(
            std::fs::read(overlay.join("objects/cd/cd0002")).unwrap(),
            b"sound-data"
        );
        // Real Mojang cache stays completely untouched.
        assert_eq!(std::fs::read(bucket_ab.join("ab0001")).unwrap(), b"orig-icon");

        std::fs::remove_dir_all(root).unwrap();
    }
}
