#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use tauri::{Emitter, Manager};

#[derive(serde::Serialize, Clone)]
struct PortablePaths {
    data_dir: String,
    oauth_redirect_uri: String,
}

struct OAuthState {
    redirect_uri: Arc<Mutex<String>>,
    data_dir: PathBuf,
}

fn resolve_portable_data_dir() -> PathBuf {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let data_dir = exe_dir.join("data");
    let _ = fs::create_dir_all(&data_dir);
    data_dir
}

#[tauri::command]
fn get_portable_info(state: tauri::State<'_, OAuthState>) -> PortablePaths {
    let uri = state
        .redirect_uri
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    PortablePaths {
        data_dir: state.data_dir.to_string_lossy().to_string(),
        oauth_redirect_uri: uri,
    }
}

fn spawn_loopback_oauth_listener(
    app_handle: tauri::AppHandle,
    redirect_uri_slot: Arc<Mutex<String>>,
) {
    thread::spawn(move || {
        if let Ok(listener) = TcpListener::bind("127.0.0.1:0") {
            if let Ok(addr) = listener.local_addr() {
                if let Ok(mut guard) = redirect_uri_slot.lock() {
                    *guard = format!("http://127.0.0.1:{}/oauth/callback", addr.port());
                }
            }

            for stream in listener.incoming().flatten() {
                let mut stream = stream;
                let mut buffer = [0_u8; 4096];
                if let Ok(read_bytes) = stream.read(&mut buffer) {
                    let request_line = String::from_utf8_lossy(&buffer[..read_bytes]);
                    if let Some(first_line) = request_line.lines().next() {
                        let _ = app_handle.emit("oauth-loopback-callback", first_line.to_string());
                    }
                    let response_body = "<!doctype html><html><body style='font-family:system-ui;padding:24px;'><h2>DriveCut Studio Sign-In Complete</h2><p>Return to the desktop app.</p><script>window.close();</script></body></html>";
                    let response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        response_body.len(),
                        response_body
                    );
                    let _ = stream.write_all(response.as_bytes());
                    let _ = stream.flush();
                }
            }
        }
    });
}

fn main() {
    let data_dir = resolve_portable_data_dir();
    let redirect_uri_slot = Arc::new(Mutex::new(String::new()));

    tauri::Builder::default()
        .manage(OAuthState {
            redirect_uri: redirect_uri_slot.clone(),
            data_dir,
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            spawn_loopback_oauth_listener(handle, redirect_uri_slot.clone());
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_title("DriveCut Studio");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![get_portable_info])
        .run(tauri::generate_context!())
        .expect("error while running DriveCut Studio desktop shell");
}
