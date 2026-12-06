use std::env;
use std::fs;
use std::path::PathBuf;

fn generate_embedded_companion() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let companion_dir = manifest_dir.join("resources").join("companion");

    println!("cargo:rerun-if-changed=resources/companion");

    let mut jar_names: Vec<String> = Vec::new();
    if let Ok(entries) = fs::read_dir(&companion_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = entry.file_name().to_str().map(|s| s.to_string()) else {
                continue;
            };
            let lower = name.to_lowercase();
            if !lower.ends_with(".jar")
                || lower.ends_with("-sources.jar")
                || lower.ends_with("-dev.jar")
                || lower.ends_with("-javadoc.jar")
            {
                continue;
            }
            println!("cargo:rerun-if-changed=resources/companion/{name}");
            jar_names.push(name);
        }
    }
    jar_names.sort();

    let mut code = String::from("pub const EMBEDDED_COMPANION_JARS: &[(&str, &[u8])] = &[\n");
    for name in &jar_names {
        let rel = format!("/resources/companion/{name}");
        code.push_str(&format!(
            "    ({name:?}, include_bytes!(concat!(env!(\"CARGO_MANIFEST_DIR\"), {rel:?}))),\n"
        ));
    }
    code.push_str("];\n");

    let dest = out_dir.join("embedded_companion.rs");
    fs::write(&dest, code).expect("Failed to write embedded_companion.rs");
}

fn main() {
    generate_embedded_companion();
    tauri_build::build();
}
