#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::fs;
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tauri::Manager;

const MAX_BUNDLE_BYTES: u64 = 15 * 1024 * 1024;

#[derive(Serialize)]
struct RuntimeProbe {
    id: &'static str,
    label: &'static str,
    endpoint: &'static str,
    reachable: bool,
}

fn port_open(addr: &str) -> bool {
    if let Ok(mut addrs) = addr.to_socket_addrs() {
        if let Some(target) = addrs.next() {
            return TcpStream::connect_timeout(&target, Duration::from_millis(160)).is_ok();
        }
    }
    false
}

#[tauri::command]
fn list_known_local_runtimes() -> Vec<RuntimeProbe> {
    vec![
        RuntimeProbe {
            id: "ollama",
            label: "Ollama",
            endpoint: "http://localhost:11434/v1",
            reachable: port_open("127.0.0.1:11434"),
        },
        RuntimeProbe {
            id: "lmstudio",
            label: "LM Studio",
            endpoint: "http://localhost:1234/v1",
            reachable: port_open("127.0.0.1:1234"),
        },
        RuntimeProbe {
            id: "llama_cpp",
            label: "llama.cpp server",
            endpoint: "http://localhost:8080/v1",
            reachable: port_open("127.0.0.1:8080"),
        },
        RuntimeProbe {
            id: "voice_local",
            label: "Inkpair Local Voice Sidecar",
            endpoint: "http://localhost:8090/v1",
            reachable: port_open("127.0.0.1:8090"),
        },
    ]
}

fn resolve_bundle_path(app: &tauri::AppHandle, filename: &str) -> Result<PathBuf, String> {
    if filename.is_empty()
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains("..")
        || filename.contains('\0')
        || filename.contains(':')
    {
        return Err("Invalid bundle filename.".to_string());
    }
    if !filename.to_ascii_lowercase().ends_with(".wb") {
        return Err("Only .wb bundle files are allowed.".to_string());
    }
    let mut comps = Path::new(filename).components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(_)), None) => {}
        _ => return Err("Bundle filename must be a single path segment.".to_string()),
    }

    let bundles_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?
        .join("bundles");
    fs::create_dir_all(&bundles_dir)
        .map_err(|e| format!("Failed to prepare bundles directory: {e}"))?;
    let canonical_dir = fs::canonicalize(&bundles_dir)
        .map_err(|e| format!("Failed to canonicalize bundles directory: {e}"))?;

    let candidate = canonical_dir.join(filename);
    if let Ok(sym_meta) = fs::symlink_metadata(&candidate) {
        if sym_meta.file_type().is_symlink() || sym_meta.is_dir() {
            return Err("Refusing to access symlink or directory.".to_string());
        }
        let canonical_target = fs::canonicalize(&candidate)
            .map_err(|e| format!("Failed to canonicalize bundle path: {e}"))?;
        if !canonical_target.starts_with(&canonical_dir) {
            return Err("Bundle path escapes allowed directory.".to_string());
        }
    }
    Ok(candidate)
}

#[tauri::command]
fn read_local_bundle(app: tauri::AppHandle, filename: String) -> Result<Vec<u8>, String> {
    let path = resolve_bundle_path(&app, &filename)?;
    let meta = fs::metadata(&path).map_err(|e| format!("Failed to read bundle metadata: {e}"))?;
    if meta.len() > MAX_BUNDLE_BYTES {
        return Err("Bundle exceeds 15 MB size limit.".to_string());
    }
    fs::read(&path).map_err(|e| format!("Failed to read file: {e}"))
}

#[tauri::command]
fn write_local_bundle(
    app: tauri::AppHandle,
    filename: String,
    bytes: Vec<u8>,
) -> Result<(), String> {
    if (bytes.len() as u64) > MAX_BUNDLE_BYTES {
        return Err("Bundle exceeds 15 MB size limit.".to_string());
    }
    let path = resolve_bundle_path(&app, &filename)?;
    fs::write(&path, &bytes).map_err(|e| format!("Failed to write file: {e}"))
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            list_known_local_runtimes,
            read_local_bundle,
            write_local_bundle
        ])
        .run(tauri::generate_context!())
        .expect("error while running Inkpair desktop app");
}
