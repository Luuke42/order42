#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const VERSION_JSON_URL: &str =
    "https://github.com/Luuke42/order42/releases/latest/download/version.json";
const VERSION_WIN_JSON_URL: &str =
    "https://github.com/Luuke42/order42/releases/latest/download/version-windows.json";
const RELEASES_API_URL: &str =
    "https://api.github.com/repos/Luuke42/order42/releases?per_page=5";
const DOWNLOAD_BASE: &str = "https://github.com/Luuke42/order42/releases/download";

static IS_UPDATING: AtomicBool = AtomicBool::new(false);
static UPDATE_PROGRESS: OnceLock<Mutex<DesktopUpdateProgress>> = OnceLock::new();

#[cfg(target_os = "windows")]
#[allow(non_upper_case_globals)]
#[no_mangle]
#[used]
pub static NvOptimusEnablement: u32 = 0x00000001;

#[cfg(target_os = "windows")]
#[allow(non_upper_case_globals)]
#[no_mangle]
#[used]
pub static AmdPowerXpressRequestHighPerformance: i32 = 1;

fn ensure_high_performance_gpu() {
    // Force Chromium WebView2 / ANGLE D3D11 GPU process onto dedicated dGPU + enable OpenXR / WebXR bridge for PCVR headsets
    const GPU_ARGS: &str = "--force_high_performance_gpu --use-angle=d3d11 --ignore-gpu-blocklist --enable-gpu-rasterization --enable-zero-copy --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --enable-features=WebXR,WebXRIncubations";
    match std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") {
        Ok(existing) if !existing.trim().is_empty() => {
            if !existing.contains("--force_high_performance_gpu") {
                std::env::set_var(
                    "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                    format!("{} {}", existing, GPU_ARGS),
                );
            }
        }
        _ => {
            std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", GPU_ARGS);
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopUpdateInfo {
    available: bool,
    current_version: String,
    latest_version: String,
    exe_url: Option<String>,
    setup_exe_url: Option<String>,
    release_url: String,
    notes: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopUpdateProgress {
    state: String,
    pct: u8,
    message: String,
    error: String,
}

fn progress_store() -> &'static Mutex<DesktopUpdateProgress> {
    UPDATE_PROGRESS.get_or_init(|| {
        Mutex::new(DesktopUpdateProgress {
            state: "idle".to_string(),
            pct: 0,
            message: String::new(),
            error: String::new(),
        })
    })
}

fn set_progress(state: &str, pct: u8, message: impl Into<String>, error: impl Into<String>) {
    if let Ok(mut guard) = progress_store().lock() {
        guard.state = state.to_string();
        guard.pct = pct;
        guard.message = message.into();
        guard.error = error.into();
    }
}

fn parse_version_parts(v: &str) -> Vec<u32> {
    let trimmed = v.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split('-').next().unwrap_or(trimmed);
    core.split('.')
        .map(|seg| {
            seg.trim_end_matches(|c: char| c.is_ascii_alphabetic())
                .parse::<u32>()
                .unwrap_or(0)
        })
        .collect()
}

fn format_pc_version(v: &str) -> String {
    let clean = v
        .trim()
        .trim_start_matches(['v', 'V'])
        .trim_end_matches(|c: char| c.is_ascii_alphabetic());
    format!("v{}p", clean)
}

fn compare_versions(a: &str, b: &str) -> std::cmp::Ordering {
    let pa = parse_version_parts(a);
    let pb = parse_version_parts(b);
    let len = pa.len().max(pb.len());
    for i in 0..len {
        let va = *pa.get(i).unwrap_or(&0);
        let vb = *pb.get(i).unwrap_or(&0);
        if va != vb {
            return va.cmp(&vb);
        }
    }
    std::cmp::Ordering::Equal
}

fn build_http_agent(read_timeout_secs: u64) -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(read_timeout_secs))
        .redirects(8)
        .build()
}

fn url_exists(agent: &ureq::Agent, url: &str) -> bool {
    match agent
        .head(url)
        .set("User-Agent", "EscapeOrder42-Desktop")
        .call()
    {
        Ok(resp) => resp.status() >= 200 && resp.status() < 300,
        Err(_) => false,
    }
}

fn cleanup_old_exe_files() {
    std::thread::spawn(|| {
        let Ok(cur) = std::env::current_exe() else {
            return;
        };
        let old_path = cur.with_extension("exe.old");
        let part_path = cur.with_extension("exe.part");
        for _ in 0..8 {
            let _ = fs::remove_file(&part_path);
            if !old_path.exists() || fs::remove_file(&old_path).is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(300));
        }
    });
}

fn can_write_dir(dir: &Path) -> bool {
    let probe = dir.join(".eo42_write_probe.tmp");
    match File::create(&probe) {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn download_verified_pe(url: &str, dest: &Path, version: &str) -> Result<(), String> {
    let mut last_err = String::from("Download failed");
    for attempt in 1..=2 {
        if attempt > 1 {
            set_progress(
                "downloading",
                3,
                format!("Retrying download {} (attempt 2)...", format_pc_version(version)),
                "",
            );
        }
        let agent = build_http_agent(240);
        let resp = match agent
            .get(url)
            .set("User-Agent", "EscapeOrder42-Desktop")
            .call()
        {
            Ok(r) => r,
            Err(e) => {
                last_err = format!("Network error: {}", e);
                let _ = fs::remove_file(dest);
                continue;
            }
        };

        if resp.status() < 200 || resp.status() >= 300 {
            last_err = format!("HTTP {}", resp.status());
            let _ = fs::remove_file(dest);
            continue;
        }

        let total_bytes = resp
            .header("Content-Length")
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);

        let mut file = match File::create(dest) {
            Ok(f) => f,
            Err(e) => return Err(format!("Cannot create update file: {}", e)),
        };

        let mut reader = resp.into_reader();
        let mut buf = vec![0u8; 65536];
        let mut downloaded: u64 = 0;
        let mut first_two = [0u8; 2];
        let mut captured_header = 0usize;
        let mut last_emit = Instant::now()
            .checked_sub(Duration::from_secs(1))
            .unwrap_or_else(Instant::now);
        let mut read_failed: Option<String> = None;

        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    while captured_header < 2 && captured_header < n {
                        first_two[captured_header] = buf[captured_header];
                        captured_header += 1;
                    }
                    if let Err(e) = file.write_all(&buf[..n]) {
                        read_failed = Some(format!("Disk write error: {}", e));
                        break;
                    }
                    downloaded += n as u64;
                    if last_emit.elapsed() >= Duration::from_millis(120) {
                        last_emit = Instant::now();
                        let pct = if total_bytes > 0 {
                            ((downloaded.saturating_mul(92)) / total_bytes).clamp(3, 92) as u8
                        } else {
                            45
                        };
                        let disp_ver = format_pc_version(version);
                        let msg = if total_bytes > 0 {
                            format!("Downloading {}... {}%", disp_ver, pct)
                        } else {
                            format!(
                                "Downloading {}... {:.1} MB",
                                disp_ver,
                                (downloaded as f64) / (1024.0 * 1024.0)
                            )
                        };
                        set_progress("downloading", pct, msg, "");
                    }
                }
                Err(e) => {
                    read_failed = Some(format!("Connection interrupted: {}", e));
                    break;
                }
            }
        }

        let _ = file.flush();
        drop(file);

        if let Some(err) = read_failed {
            last_err = err;
            let _ = fs::remove_file(dest);
            continue;
        }

        if downloaded < 4_000_000 || captured_header < 2 || &first_two != b"MZ" {
            last_err = String::from("Downloaded executable was incomplete or invalid");
            let _ = fs::remove_file(dest);
            continue;
        }

        return Ok(());
    }
    Err(last_err)
}

#[tauri::command]
fn toggle_fullscreen(window: tauri::Window) -> bool {
    let next = !window.is_fullscreen().unwrap_or(false);
    let _ = window.set_fullscreen(next);
    next
}

#[tauri::command]
fn is_fullscreen(window: tauri::Window) -> bool {
    window.is_fullscreen().unwrap_or(false)
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn get_desktop_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
fn get_desktop_update_progress() -> DesktopUpdateProgress {
    progress_store()
        .lock()
        .map(|g| g.clone())
        .unwrap_or(DesktopUpdateProgress {
            state: "idle".to_string(),
            pct: 0,
            message: String::new(),
            error: String::new(),
        })
}

#[tauri::command]
async fn check_desktop_update(app: tauri::AppHandle) -> Result<DesktopUpdateInfo, String> {
    let current = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let agent = build_http_agent(15);
        let fallback = DesktopUpdateInfo {
            available: false,
            current_version: current.clone(),
            latest_version: current.clone(),
            exe_url: None,
            setup_exe_url: None,
            release_url: "https://github.com/Luuke42/order42/releases/latest".to_string(),
            notes: String::new(),
        };

        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);

        // 1. Primary rate-limit-free check via GitHub Releases latest version-windows.json / version.json
        for json_url in [VERSION_WIN_JSON_URL, VERSION_JSON_URL] {
            if let Ok(resp) = agent
                .get(&format!("{}?t={}", json_url, stamp))
                .set("User-Agent", "EscapeOrder42-Desktop")
                .call()
            {
                if resp.status() >= 200 && resp.status() < 300 {
                    if let Ok(body) = resp.into_string() {
                        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
                            let tag = val.get("tag").and_then(|v| v.as_str()).unwrap_or("");
                            let ver = val
                                .get("version")
                                .and_then(|v| v.as_str())
                                .unwrap_or(tag)
                                .trim_start_matches(['v', 'V']);
                            let exe_name = val
                                .get("exe")
                                .and_then(|v| v.as_str())
                                .unwrap_or("Escape-Order-42.exe");
                            let setup_name = val
                                .get("setupExe")
                                .and_then(|v| v.as_str())
                                .unwrap_or("Escape-Order-42-Setup.exe");

                            if !tag.is_empty() && !ver.is_empty() {
                                // Check latest tag, and if Windows CI is still finishing for `tag`, also probe `code - 1` rate-limit-free!
                                let mut candidate_tags: Vec<(String, String)> =
                                    vec![(tag.to_string(), ver.to_string())];
                                let parts = parse_version_parts(ver);
                                if parts.len() >= 3 && parts[2] > 1 {
                                    let prev_v =
                                        format!("{}.{}.{}", parts[0], parts[1], parts[2] - 1);
                                    candidate_tags.push((format!("v{}", prev_v), prev_v));
                                }
                                for (c_tag, c_ver) in candidate_tags {
                                    let cand_exe =
                                        format!("{}/{}/{}", DOWNLOAD_BASE, c_tag, exe_name);
                                    let cand_setup =
                                        format!("{}/{}/{}", DOWNLOAD_BASE, c_tag, setup_name);
                                    let has_exe = url_exists(&agent, &cand_exe);
                                    let has_setup = url_exists(&agent, &cand_setup);
                                    if has_exe || has_setup {
                                        let avail = compare_versions(&c_ver, &current)
                                            == std::cmp::Ordering::Greater;
                                        return Ok(DesktopUpdateInfo {
                                            available: avail,
                                            current_version: current,
                                            latest_version: c_ver,
                                            exe_url: if has_exe { Some(cand_exe) } else { None },
                                            setup_exe_url: if has_setup {
                                                Some(cand_setup)
                                            } else {
                                                None
                                            },
                                            release_url: format!(
                                                "https://github.com/Luuke42/order42/releases/tag/{}",
                                                c_tag
                                            ),
                                            notes: String::new(),
                                        });
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // 2. Fallback: scan top 5 releases via GitHub REST API for the newest release with Windows EXE assets attached
        if let Ok(resp) = agent
            .get(RELEASES_API_URL)
            .set("User-Agent", "EscapeOrder42-Desktop")
            .set("Accept", "application/vnd.github+json")
            .call()
        {
            if resp.status() >= 200 && resp.status() < 300 {
                if let Ok(body) = resp.into_string() {
                    if let Ok(serde_json::Value::Array(arr)) = serde_json::from_str(&body) {
                        for rel in arr {
                            if rel
                                .get("draft")
                                .and_then(|v| v.as_bool())
                                .unwrap_or(false)
                            {
                                continue;
                            }
                            let tag = rel.get("tag_name").and_then(|v| v.as_str()).unwrap_or("");
                            let ver = tag.trim_start_matches(['v', 'V']);
                            if ver.is_empty() {
                                continue;
                            }
                            let mut found_exe: Option<String> = None;
                            let mut found_setup: Option<String> = None;
                            if let Some( assets) = rel.get("assets").and_then(|v| v.as_array()) {
                                for a in assets {
                                    let nm = a
                                        .get("name")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("")
                                        .to_ascii_lowercase();
                                    let dl = a
                                        .get("browser_download_url")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("");
                                    if dl.is_empty() {
                                        continue;
                                    }
                                    if nm == "escape-order-42.exe" {
                                        found_exe = Some(dl.to_string());
                                    } else if nm.ends_with("-setup.exe") {
                                        found_setup = Some(dl.to_string());
                                    }
                                }
                            }
                            if found_exe.is_some() || found_setup.is_some() {
                                let avail =
                                    compare_versions(ver, &current) == std::cmp::Ordering::Greater;
                                let html_url = rel
                                    .get("html_url")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("https://github.com/Luuke42/order42/releases/latest")
                                    .to_string();
                                let notes = rel
                                    .get("body")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .chars()
                                    .take(240)
                                    .collect::<String>();
                                return Ok(DesktopUpdateInfo {
                                    available: avail,
                                    current_version: current,
                                    latest_version: ver.to_string(),
                                    exe_url: found_exe,
                                    setup_exe_url: found_setup,
                                    release_url: html_url,
                                    notes,
                                });
                            }
                        }
                    }
                }
            }
        }

        Ok(fallback)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn start_desktop_update(
    app: tauri::AppHandle,
    exe_url: Option<String>,
    setup_exe_url: Option<String>,
    version: String,
) -> Result<bool, String> {
    if exe_url.is_none() && setup_exe_url.is_none() {
        return Err("No Windows update package URL available".to_string());
    }
    if IS_UPDATING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(false);
    }

    let clean_ver = version.trim_start_matches(['v', 'V']).to_string();
    set_progress(
        "downloading",
        2,
        format!("Connecting to GitHub Releases for v{}...", clean_ver),
        "",
    );

    std::thread::spawn(move || {
        let res = perform_windows_self_update(&app, exe_url, setup_exe_url, &clean_ver);
        if let Err(err) = res {
            set_progress("error", 0, format!("Update failed: {}", err), err);
            IS_UPDATING.store(false, Ordering::SeqCst);
        }
    });

    Ok(true)
}

fn perform_windows_self_update(
    app: &tauri::AppHandle,
    exe_url: Option<String>,
    setup_exe_url: Option<String>,
    version: &str,
) -> Result<(), String> {
    let current_exe: PathBuf =
        std::env::current_exe().map_err(|e| format!("Cannot locate running EXE: {}", e))?;
    let exe_dir = current_exe
        .parent()
        .ok_or_else(|| "Cannot locate EXE folder".to_string())?;

    // Path 1: Zero-prompt atomic in-place EXE self-replacement (works for Portable & %LOCALAPPDATA% NSIS installs)
    if let Some(ref portable_url) = exe_url {
        if can_write_dir(exe_dir) {
            let part_path = current_exe.with_extension("exe.part");
            let old_path = current_exe.with_extension("exe.old");
            let _ = fs::remove_file(&part_path);
            download_verified_pe(portable_url, &part_path, version)?;

            set_progress(
                "installing",
                96,
                format!("Applying update {}...", format_pc_version(version)),
                "",
            );
            let _ = fs::remove_file(&old_path);
            if fs::rename(&current_exe, &old_path).is_ok() {
                if let Err(e) = fs::rename(&part_path, &current_exe) {
                    let _ = fs::rename(&old_path, &current_exe);
                    let _ = fs::remove_file(&part_path);
                    return Err(format!("Failed to finalize updated EXE: {}", e));
                }
                set_progress(
                    "restarting",
                    100,
                    format!("Restarting Escape Order 42 {}...", format_pc_version(version)),
                    "",
                );
                let _ = Command::new(&current_exe).spawn();
                std::thread::sleep(Duration::from_millis(350));
                app.exit(0);
                return Ok(());
            } else {
                let _ = fs::remove_file(&part_path);
            }
        }
    }

    // Path 2: Silent NSIS installer fallback (e.g. if placed inside admin-protected Program Files)
    if let Some(ref installer_url) = setup_exe_url {
        let tmp_setup = std::env::temp_dir().join(format!("Escape-Order-42-Setup-{}.exe", version));
        let _ = fs::remove_file(&tmp_setup);
        download_verified_pe(installer_url, &tmp_setup, version)?;
        set_progress(
            "restarting",
            100,
            format!("Installing Escape Order 42 {}...", format_pc_version(version)),
            "",
        );
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            let cmd_line = format!(
                "ping 127.0.0.1 -n 2 > nul & \"{}\" /S & start \"\" \"{}\"",
                tmp_setup.display(),
                current_exe.display()
            );
            let _ = Command::new("cmd")
                .args(["/C", &cmd_line])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = Command::new(&tmp_setup).arg("/S").spawn();
        }
        std::thread::sleep(Duration::from_millis(350));
        app.exit(0);
        return Ok(());
    }

    Err("Could not write updated executable to application folder".to_string())
}

fn main() {
    ensure_high_performance_gpu();
    cleanup_old_exe_files();
    tauri::Builder::default()
        .setup(|app| {
            use tauri::Manager;
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_fullscreen(true);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            toggle_fullscreen,
            is_fullscreen,
            quit_app,
            get_desktop_version,
            check_desktop_update,
            start_desktop_update,
            get_desktop_update_progress
        ])
        .run(tauri::generate_context!())
        .expect("error while running Escape Order 42");
}
