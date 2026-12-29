use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;

use crate::core::{decode_cmd_output, hidden_command};

const HOSTS_PATH: &str = r"C:\Windows\System32\drivers\etc\hosts";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostsBackupItem {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub modified_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvVarEntry {
    pub scope: String, // "User" | "Machine"
    pub name: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupItem {
    pub name: String,
    pub command: String,
    pub location: String,
    pub scope: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledTaskItem {
    pub name: String,
    pub path: String,
    pub state: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskUsageNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    pub item_count: u64,
    pub percent: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogTailChunk {
    pub content: String,
    pub next_offset: u64,
    pub file_size: u64,
    pub truncated: bool,
}

// ---------- Hosts Manager ----------

pub fn read_hosts_file() -> Result<String, String> {
    let bytes = fs::read(HOSTS_PATH).map_err(|e| format!("读取 hosts 文件失败: {e}"))?;
    Ok(decode_cmd_output(&bytes))
}

pub fn write_hosts_file(backups_dir: &str, content: &str) -> Result<String, String> {
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let bak_path = Path::new(backups_dir).join(format!("hosts-{stamp}.bak"));
    if Path::new(HOSTS_PATH).exists() {
        let _ = fs::copy(HOSTS_PATH, &bak_path);
    }
    fs::write(HOSTS_PATH, content.as_bytes()).map_err(|e| {
        if e.kind() == std::io::ErrorKind::PermissionDenied {
            "写入 hosts 被拒绝：请点击右上角「标准权限」以管理员身份重启后再保存。".to_string()
        } else {
            format!("写入 hosts 失败: {e}")
        }
    })?;
    let _ = hidden_command("ipconfig").arg("/flushdns").output();
    Ok(bak_path.to_string_lossy().to_string())
}

pub fn list_hosts_backups(backups_dir: &str) -> Result<Vec<HostsBackupItem>, String> {
    let mut out = Vec::new();
    let rd = fs::read_dir(backups_dir).map_err(|e| e.to_string())?;
    for entry in rd.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.starts_with("hosts-") || !name.ends_with(".bak") {
            continue;
        }
        let meta = entry.metadata().ok();
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let modified_at = meta
            .and_then(|m| m.modified().ok())
            .map(|t| {
                let dt: chrono::DateTime<chrono::Local> = t.into();
                dt.format("%Y-%m-%d %H:%M:%S").to_string()
            })
            .unwrap_or_default();
        out.push(HostsBackupItem {
            name,
            path: entry.path().to_string_lossy().to_string(),
            size,
            modified_at,
        });
    }
    out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    Ok(out)
}

pub fn read_hosts_backup(path: &str) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| format!("读取备份失败: {e}"))?;
    Ok(decode_cmd_output(&bytes))
}

// ---------- Environment Variables ----------

pub fn list_env_vars() -> Result<Vec<EnvVarEntry>, String> {
    let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$res = @()
foreach ($sc in @('User','Machine')) {
  $dict = [Environment]::GetEnvironmentVariables($sc)
  foreach ($k in $dict.Keys) {
    $res += [PSCustomObject]@{ scope = $sc; name = [string]$k; value = [string]$dict[$k] }
  }
}
$res | Sort-Object scope, name | ConvertTo-Json -Depth 2 -Compress
"#;
    let out = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .output()
        .map_err(|e| format!("读取环境变量失败: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() {
        return Ok(vec![]);
    }
    let val: JsonValue = serde_json::from_str(&text).map_err(|e| format!("解析环境变量 JSON 失败: {e}"))?;
    let arr = match val {
        JsonValue::Array(a) => a,
        obj => vec![obj],
    };
    Ok(arr
        .into_iter()
        .map(|v| EnvVarEntry {
            scope: v.get("scope").and_then(|x| x.as_str()).unwrap_or("User").to_string(),
            name: v.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            value: v.get("value").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        })
        .collect())
}

pub fn set_env_var(scope: &str, name: &str, value: &str) -> Result<(), String> {
    let sc = if scope.eq_ignore_ascii_case("Machine") { "Machine" } else { "User" };
    let safe_name = name.trim().replace('\'', "''");
    let safe_val = value.replace('\'', "''");
    let script = format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Environment]::SetEnvironmentVariable('{safe_name}', '{safe_val}', '{sc}')"
    );
    let out = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .map_err(|e| format!("设置环境变量失败: {e}"))?;
    if !out.status.success() {
        let err = decode_cmd_output(&out.stderr);
        return Err(if err.trim().is_empty() {
            "设置失败（系统级环境变量需要管理员权限）".to_string()
        } else {
            err.trim().to_string()
        });
    }
    Ok(())
}

pub fn delete_env_var(scope: &str, name: &str) -> Result<(), String> {
    let sc = if scope.eq_ignore_ascii_case("Machine") { "Machine" } else { "User" };
    let safe_name = name.trim().replace('\'', "''");
    let script = format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Environment]::SetEnvironmentVariable('{safe_name}', $null, '{sc}')"
    );
    let out = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .map_err(|e| format!("删除环境变量失败: {e}"))?;
    if !out.status.success() {
        return Err(format!("删除失败: {}", decode_cmd_output(&out.stderr).trim()));
    }
    Ok(())
}

pub fn check_paths_exist(paths: Vec<String>) -> Vec<(String, bool)> {
    paths
        .into_iter()
        .map(|p| {
            let expanded = expand_env_vars(&p);
            let exists = !expanded.trim().is_empty() && Path::new(expanded.trim()).exists();
            (p, exists)
        })
        .collect()
}

fn expand_env_vars(input: &str) -> String {
    let mut out = input.to_string();
    let re = regex::Regex::new(r"%([^%]+)%").unwrap();
    for cap in re.captures_iter(input) {
        if let Ok(val) = std::env::var(&cap[1]) {
            out = out.replace(&cap[0], &val);
        }
    }
    out
}

// ---------- Startup Items & Scheduled Tasks ----------

pub fn list_startup_items() -> Result<Vec<StartupItem>, String> {
    let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$items = @()
$keys = @(
  @{ path = 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run'; scope = 'User' },
  @{ path = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run'; scope = 'Machine' },
  @{ path = 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'; scope = 'Machine (x86)' }
)
foreach ($k in $keys) {
  if (Test-Path $k.path) {
    $props = Get-ItemProperty -Path $k.path
    foreach ($p in $props.PSObject.Properties) {
      if ($p.Name -notmatch '^PS') {
        $items += [PSCustomObject]@{ name = $p.Name; command = [string]$p.Value; location = $k.path; scope = $k.scope }
      }
    }
  }
}
$dirs = @(
  @{ path = [Environment]::GetFolderPath('Startup'); scope = 'User Folder' },
  @{ path = [Environment]::GetFolderPath('CommonStartup'); scope = 'Machine Folder' }
)
foreach ($d in $dirs) {
  if ($d.path -and (Test-Path $d.path)) {
    Get-ChildItem -Path $d.path -File | ForEach-Object {
      $items += [PSCustomObject]@{ name = $_.Name; command = $_.FullName; location = $d.path; scope = $d.scope }
    }
  }
}
$items | ConvertTo-Json -Depth 2 -Compress
"#;
    let out = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .output()
        .map_err(|e| format!("读取启动项失败: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() {
        return Ok(vec![]);
    }
    let val: JsonValue = serde_json::from_str(&text).unwrap_or(JsonValue::Array(vec![]));
    let arr = match val {
        JsonValue::Array(a) => a,
        obj => vec![obj],
    };
    Ok(arr
        .into_iter()
        .map(|v| StartupItem {
            name: v.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            command: v.get("command").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            location: v.get("location").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            scope: v.get("scope").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        })
        .collect())
}

pub fn remove_startup_item(location: &str, name: &str) -> Result<(), String> {
    if location.starts_with("HK") {
        let safe_loc = location.replace('\'', "''");
        let safe_name = name.replace('\'', "''");
        let script = format!("Remove-ItemProperty -Path '{safe_loc}' -Name '{safe_name}' -ErrorAction Stop");
        let out = hidden_command("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(format!("删除启动项失败（可能需要管理员权限）: {}", decode_cmd_output(&out.stderr).trim()));
        }
        Ok(())
    } else {
        let p = Path::new(location).join(name);
        fs::remove_file(p).map_err(|e| format!("删除启动文件失败: {e}"))
    }
}

pub fn list_scheduled_tasks() -> Result<Vec<ScheduledTaskItem>, String> {
    let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Get-ScheduledTask | Where-Object { $_.TaskPath -notlike '\Microsoft\*' } | Select-Object -First 120 TaskName, TaskPath, @{N='State';E={[string]$_.State}} | ConvertTo-Json -Depth 2 -Compress
"#;
    let out = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .output()
        .map_err(|e| format!("读取计划任务失败: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() {
        return Ok(vec![]);
    }
    let val: JsonValue = serde_json::from_str(&text).unwrap_or(JsonValue::Array(vec![]));
    let arr = match val {
        JsonValue::Array(a) => a,
        obj => vec![obj],
    };
    Ok(arr
        .into_iter()
        .map(|v| ScheduledTaskItem {
            name: v.get("TaskName").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            path: v.get("TaskPath").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            state: v.get("State").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        })
        .collect())
}

// ---------- Disk Space Analyzer (Light TreeSize) ----------

fn dir_size_recursive(path: &Path, max_files: &mut u64) -> (u64, u64) {
    let mut size = 0u64;
    let mut count = 0u64;
    let mut stack: Vec<PathBuf> = vec![path.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for entry in rd.flatten() {
            if *max_files == 0 {
                return (size, count);
            }
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_symlink() {
                continue;
            }
            if ft.is_dir() {
                stack.push(entry.path());
            } else if let Ok(meta) = entry.metadata() {
                size = size.saturating_add(meta.len());
                count += 1;
                *max_files = max_files.saturating_sub(1);
            }
        }
    }
    (size, count)
}

pub fn scan_disk_usage(root: &str) -> Result<Vec<DiskUsageNode>, String> {
    let root_path = Path::new(root.trim());
    if !root_path.exists() {
        return Err(format!("路径不存在: {root}"));
    }
    let rd = fs::read_dir(root_path).map_err(|e| format!("读取目录失败: {e}"))?;
    let mut nodes: Vec<DiskUsageNode> = Vec::new();
    let mut budget = 250_000u64;

    for entry in rd.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let p = entry.path();
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let (size_bytes, item_count) = if ft.is_dir() {
            let mut sub_budget = budget.min(60_000);
            let before = sub_budget;
            let res = dir_size_recursive(&p, &mut sub_budget);
            budget = budget.saturating_sub(before - sub_budget);
            res
        } else {
            let len = entry.metadata().map(|m| m.len()).unwrap_or(0);
            (len, 1)
        };
        nodes.push(DiskUsageNode {
            name,
            path: p.to_string_lossy().to_string(),
            is_dir: ft.is_dir(),
            size_bytes,
            item_count,
            percent: 0.0,
        });
    }

    let total: u64 = nodes.iter().map(|n| n.size_bytes).sum();
    nodes.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    nodes.truncate(120);
    if total > 0 {
        for n in &mut nodes {
            n.percent = (n.size_bytes as f64 / total as f64) * 100.0;
        }
    }
    Ok(nodes)
}

pub fn move_to_recycle_bin(target: &str) -> Result<(), String> {
    let trimmed = target.trim();
    if trimmed.is_empty() {
        return Err("路径不能为空".to_string());
    }
    let normalized = trimmed.replace('/', "\\");
    let no_trail = normalized.trim_end_matches('\\');
    // Refuse drive roots like "C:" / "C:\" or UNC roots like "\\server\share"
    if no_trail.len() <= 2 && no_trail.ends_with(':') {
        return Err("安全拦截：禁止删除磁盘根目录".to_string());
    }
    if normalized.starts_with("\\\\") {
        let segs: Vec<&str> = normalized[2..].split('\\').filter(|s| !s.is_empty()).collect();
        if segs.len() <= 2 {
            return Err("安全拦截：禁止删除网络共享根目录".to_string());
        }
    }
    let p = Path::new(trimmed);
    if !p.exists() {
        return Err(format!("路径不存在: {trimmed}"));
    }
    let is_dir = p.is_dir();
    let safe_path = trimmed.replace('\'', "''");
    let script = if is_dir {
        format!(
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('{safe_path}', 'OnlyErrorDialogs', 'SendToRecycleBin')"
        )
    } else {
        format!(
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('{safe_path}', 'OnlyErrorDialogs', 'SendToRecycleBin')"
        )
    };
    let out = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .map_err(|e| format!("移入回收站失败: {e}"))?;
    if !out.status.success() {
        return Err(format!("移入回收站失败: {}", decode_cmd_output(&out.stderr).trim()));
    }
    Ok(())
}

// ---------- Log File Tail ----------

pub fn read_log_tail(file_path: &str, from_offset: Option<u64>, max_bytes: usize) -> Result<LogTailChunk, String> {
    let mut file = File::open(file_path).map_err(|e| format!("打开日志文件失败: {e}"))?;
    let file_size = file.metadata().map(|m| m.len()).unwrap_or(0);
    let cap = max_bytes.clamp(4096, 512 * 1024) as u64;

    let (start, truncated) = match from_offset {
        Some(off) if off <= file_size => {
            if file_size - off > cap {
                (file_size - cap, true)
            } else {
                (off, false)
            }
        }
        _ => {
            if file_size > cap {
                (file_size - cap, true)
            } else {
                (0, false)
            }
        }
    };

    if start == file_size {
        return Ok(LogTailChunk {
            content: String::new(),
            next_offset: file_size,
            file_size,
            truncated: false,
        });
    }

    file.seek(SeekFrom::Start(start)).map_err(|e| e.to_string())?;
    let mut buf = Vec::with_capacity((file_size - start) as usize);
    file.read_to_end(&mut buf).map_err(|e| e.to_string())?;
    let text = decode_cmd_output(&buf);
    Ok(LogTailChunk {
        content: text,
        next_offset: file_size,
        file_size,
        truncated,
    })
}

// ---------- Windows System Proxy & Quick Consoles ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WinProxyConfig {
    pub enabled: bool,
    pub server: String,
    pub override_list: String,
}

pub fn get_system_proxy() -> Result<WinProxyConfig, String> {
    let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$p = Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
[PSCustomObject]@{
  enabled = ($p.ProxyEnable -eq 1)
  server = [string]($p.ProxyServer)
  overrideList = [string]($p.ProxyOverride)
} | ConvertTo-Json -Compress
"#;
    let out = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .output()
        .map_err(|e| format!("读取系统代理失败: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    serde_json::from_str(&text).map_err(|e| format!("解析代理配置失败: {e} ({text})"))
}

pub fn set_system_proxy(enabled: bool, server: &str, override_list: &str) -> Result<(), String> {
    let safe_srv = server.trim().replace('\'', "''");
    let safe_ovr = override_list.trim().replace('\'', "''");
    let flag = if enabled { 1 } else { 0 };
    let script = format!(
        r#"
$k = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
Set-ItemProperty -Path $k -Name ProxyEnable -Value {flag} -Type DWord
Set-ItemProperty -Path $k -Name ProxyServer -Value '{safe_srv}' -Type String
Set-ItemProperty -Path $k -Name ProxyOverride -Value '{safe_ovr}' -Type String
Add-Type -MemberDefinition '[DllImport("wininet.dll")] public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);' -Name WinInet -Namespace WinOps -ErrorAction SilentlyContinue
[WinOps.WinInet]::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0) | Out-Null
[WinOps.WinInet]::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0) | Out-Null
"#
    );
    let out = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .map_err(|e| format!("修改系统代理失败: {e}"))?;
    if !out.status.success() {
        return Err(format!("设置代理失败: {}", decode_cmd_output(&out.stderr).trim()));
    }
    Ok(())
}

pub fn flush_dns_cache() -> Result<String, String> {
    let out = hidden_command("ipconfig")
        .arg("/flushdns")
        .output()
        .map_err(|e| format!("刷新 DNS 失败: {e}"))?;
    Ok(decode_cmd_output(&out.stdout).trim().to_string())
}

pub fn get_ip_summary() -> Result<String, String> {
    let out = hidden_command("ipconfig")
        .arg("/all")
        .output()
        .map_err(|e| format!("获取网卡配置失败: {e}"))?;
    Ok(decode_cmd_output(&out.stdout).trim().to_string())
}

pub fn launch_system_console(target: &str) -> Result<(), String> {
    let allowed = match target {
        "services.msc" | "taskschd.msc" | "ncpa.cpl" | "sysdm.cpl" | "devmgmt.msc"
        | "eventvwr.msc" | "compmgmt.msc" | "regedit.exe" | "cmd.exe" | "powershell.exe" => target,
        other => return Err(format!("不允许启动未白名单化的命令: {other}")),
    };
    #[cfg(target_os = "windows")]
    {
        if allowed.ends_with(".msc") || allowed.ends_with(".cpl") {
            std::process::Command::new("cmd")
                .args(["/C", "start", "", allowed])
                .spawn()
                .map_err(|e| format!("启动 {allowed} 失败: {e}"))?;
        } else {
            std::process::Command::new("cmd")
                .args(["/C", "start", allowed])
                .spawn()
                .map_err(|e| format!("启动 {allowed} 失败: {e}"))?;
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = allowed;
        Err("仅支持 Windows 系统".to_string())
    }
}
