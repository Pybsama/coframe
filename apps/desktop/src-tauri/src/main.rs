#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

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

#[tauri::command]
fn read_local_bundle(path: String) -> Result<Vec<u8>, String> {
    std::fs::read(&path).map_err(|e| format!("Failed to read file: {e}"))
}

#[tauri::command]
fn write_local_bundle(path: String, bytes: Vec<u8>) -> Result<(), String> {
    std::fs::write(&path, &bytes).map_err(|e| format!("Failed to write file: {e}"))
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
