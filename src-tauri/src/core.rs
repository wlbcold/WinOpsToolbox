use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use rusqlite::Connection;
use serde::Serialize;
use sysinfo::{Disks, Networks, System};
use tokio::sync::mpsc;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPathsInfo {
    pub data_dir: String,
    pub db_path: String,
    pub logs_dir: String,
    pub secrets_dir: String,
    pub backups_dir: String,
    pub demo_db_path: String,
    pub is_portable: bool,
    pub is_admin: bool,
    pub os_version: String,
    pub app_version: String,
}

pub struct SshSessionHandle {
    pub input_tx: mpsc::UnboundedSender<Vec<u8>>,
    pub resize_tx: mpsc::UnboundedSender<(u32, u32)>,
    pub close_tx: mpsc::UnboundedSender<()>,
}

pub struct MqttSessionHandle {
    pub client: rumqttc::AsyncClient,
    pub shutdown_tx: Option<tokio::sync::oneshot::Sender<()>>,
}

pub struct SysMonitorState {
    pub system: System,
    pub disks: Disks,
    pub networks: Networks,
    pub last_net_sample: std::time::Instant,
    pub last_net_bytes: HashMap<String, (u64, u64)>,
}

impl SysMonitorState {
    pub fn new() -> Self {
        let mut system = System::new_all();
        system.refresh_cpu_usage();
        system.refresh_memory();
        let disks = Disks::new_with_refreshed_list();
        let networks = Networks::new_with_refreshed_list();
        let mut last_net_bytes = HashMap::new();
        for (name, data) in &networks {
            last_net_bytes.insert(name.clone(), (data.total_received(), data.total_transmitted()));
        }
        Self {
            system,
            disks,
            networks,
            last_net_sample: std::time::Instant::now(),
            last_net_bytes,
        }
    }
}

pub struct AppState {
    pub paths: AppPathsInfo,
    pub db: Mutex<Connection>,
    pub monitor: Mutex<SysMonitorState>,
    pub ssh_sessions: Mutex<HashMap<String, SshSessionHandle>>,
    pub mqtt_sessions: Mutex<HashMap<String, MqttSessionHandle>>,
    pub tunnels: crate::modules::tunnel::TunnelManager,
    pub minimize_to_tray: std::sync::atomic::AtomicBool,
}

pub fn resolve_app_paths() -> anyhow::Result<AppPathsInfo> {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."));

    let is_portable = exe_dir.join(".portable").exists();

    let base_dir = if is_portable {
        exe_dir.join("data")
    } else {
        let appdata = std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| exe_dir.clone());
        appdata.join("WinOpsToolbox")
    };

    let data_dir = if is_portable {
        base_dir.clone()
    } else {
        base_dir.join("data")
    };
    let logs_dir = base_dir.join("logs");
    let secrets_dir = base_dir.join("secrets");
    let backups_dir = data_dir.join("backups");

    std::fs::create_dir_all(&data_dir)?;
    std::fs::create_dir_all(&logs_dir)?;
    std::fs::create_dir_all(&secrets_dir)?;
    std::fs::create_dir_all(&backups_dir)?;

    let db_path = data_dir.join("winops.db");
    let demo_db_path = data_dir.join("demo_ops.db");

    Ok(AppPathsInfo {
        data_dir: data_dir.to_string_lossy().to_string(),
        db_path: db_path.to_string_lossy().to_string(),
        logs_dir: logs_dir.to_string_lossy().to_string(),
        secrets_dir: secrets_dir.to_string_lossy().to_string(),
        backups_dir: backups_dir.to_string_lossy().to_string(),
        demo_db_path: demo_db_path.to_string_lossy().to_string(),
        is_portable,
        is_admin: check_is_admin(),
        os_version: System::long_os_version().unwrap_or_else(|| std::env::consts::OS.to_string()),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
    })
}

#[cfg(target_os = "windows")]
pub fn check_is_admin() -> bool {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::process::Command::new("net")
        .arg("session")
        .creation_flags(CREATE_NO_WINDOW)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[cfg(not(target_os = "windows"))]
pub fn check_is_admin() -> bool {
    false
}

#[cfg(target_os = "windows")]
pub fn hidden_command(program: &str) -> std::process::Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut cmd = std::process::Command::new(program);
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

#[cfg(not(target_os = "windows"))]
pub fn hidden_command(program: &str) -> std::process::Command {
    std::process::Command::new(program)
}

/// Decodes bytes from Windows child processes cleanly:
/// prefers valid UTF-8, otherwise falls back to the active Windows ANSI codepage (e.g. GBK / CP936).
#[cfg(target_os = "windows")]
pub fn decode_cmd_output(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return String::new();
    }
    if let Ok(s) = std::str::from_utf8(bytes) {
        return s.trim_start_matches('\u{feff}').to_string();
    }
    extern "system" {
        fn MultiByteToWideChar(
            code_page: u32,
            dw_flags: u32,
            lp_multi_byte_str: *const u8,
            cb_multi_byte: i32,
            lp_wide_char_str: *mut u16,
            cch_wide_char: i32,
        ) -> i32;
    }
    // CP_ACP = 0 (system ANSI code page, CP936/GBK on Simplified Chinese Windows)
    const CP_ACP: u32 = 0;
    let src_len = bytes.len().min(i32::MAX as usize) as i32;
    let needed = unsafe { MultiByteToWideChar(CP_ACP, 0, bytes.as_ptr(), src_len, std::ptr::null_mut(), 0) };
    if needed > 0 {
        let mut wide = vec![0u16; needed as usize];
        let written = unsafe {
            MultiByteToWideChar(CP_ACP, 0, bytes.as_ptr(), src_len, wide.as_mut_ptr(), needed)
        };
        if written > 0 {
            return String::from_utf16_lossy(&wide[..written as usize]);
        }
    }
    String::from_utf8_lossy(bytes).to_string()
}

#[cfg(not(target_os = "windows"))]
pub fn decode_cmd_output(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes)
        .trim_start_matches('\u{feff}')
        .to_string()
}

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339()
}

#[cfg(test)]
mod tests {
    use super::decode_cmd_output;

    #[test]
    fn decodes_utf8_and_strips_bom() {
        let raw = "\u{feff}中文测试服务".as_bytes();
        assert_eq!(decode_cmd_output(raw), "中文测试服务");
    }
}
