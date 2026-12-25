#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;

#[derive(Serialize)]
struct RuntimeProbe {
    id: &'static str,
    label: &'static str,
    endpoint: &'static str,
}

#[tauri::command]
fn list_known_local_runtimes() -> Vec<RuntimeProbe> {
    vec![
        RuntimeProbe { id: "ollama", label: "Ollama", endpoint: "http://localhost:11434/v1" },
        RuntimeProbe { id: "lmstudio", label: "LM Studio", endpoint: "http://localhost:1234/v1" },
        RuntimeProbe { id: "llama_cpp", label: "llama.cpp server", endpoint: "http://localhost:8080/v1" },
        RuntimeProbe { id: "voice_local", label: "Coframe Local Voice Sidecar", endpoint: "http://localhost:8090/v1" },
    ]
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![list_known_local_runtimes])
        .run(tauri::generate_context!())
        .expect("error while running Coframe desktop app");
}
