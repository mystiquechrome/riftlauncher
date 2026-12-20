use std::path::PathBuf;

fn forward_env_var(var_name: &str, workspace_root: &PathBuf) {
    println!("cargo:rerun-if-env-changed={var_name}");

    if let Ok(val) = std::env::var(var_name) {
        let trimmed = val.trim();
        if !trimmed.is_empty() {
            println!("cargo:rustc-env={var_name}={trimmed}");
            return;
        }
    }

    let prefix = format!("{var_name}=");
    for filename in [".env.local", ".env"] {
        let path = workspace_root.join(filename);
        let Ok(content) = std::fs::read_to_string(&path) else {
            continue;
        };
        for line in content.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            if let Some(rest) = trimmed.strip_prefix(&prefix) {
                let value = rest
                    .trim()
                    .trim_matches('"')
                    .trim_matches('\'')
                    .trim();
                if !value.is_empty() {
                    println!("cargo:rustc-env={var_name}={value}");
                    return;
                }
            }
        }
    }
}

fn main() {
    let manifest_dir = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default());
    let workspace_root = manifest_dir
        .parent()
        .and_then(|p| p.parent())
        .map(|p| p.to_path_buf())
        .unwrap_or(manifest_dir);

    for filename in [".env.local", ".env"] {
        let path = workspace_root.join(filename);
        println!("cargo:rerun-if-changed={}", path.display());
    }

    forward_env_var("RIFT_MS_CLIENT_ID", &workspace_root);
    forward_env_var("RIFT_UPDATE_REPO", &workspace_root);
    forward_env_var("RIFT_CURSEFORGE_API_KEY", &workspace_root);
}
