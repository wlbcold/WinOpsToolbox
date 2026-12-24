use std::collections::HashMap;

use serde::Serialize;
use sysinfo::{Pid, ProcessesToUpdate, System};

use crate::core::{decode_cmd_output, hidden_command, SysMonitorState};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CpuCoreMetric {
    pub index: usize,
    pub usage: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskMetric {
    pub name: String,
    pub mount_point: String,
    pub file_system: String,
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub free_bytes: u64,
    pub usage_percent: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetInterfaceMetric {
    pub name: String,
    pub rx_bytes: u64,
    pub tx_bytes: u64,
    pub rx_per_sec: f64,
    pub tx_per_sec: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemSnapshot {
    pub timestamp: i64,
    pub hostname: String,
    pub os_name: String,
    pub os_version: String,
    pub kernel_version: String,
    pub uptime_seconds: u64,
    pub cpu_brand: String,
    pub cpu_core_count: usize,
    pub cpu_usage: f32,
    pub cpu_cores: Vec<CpuCoreMetric>,
    pub mem_total_bytes: u64,
    pub mem_used_bytes: u64,
    pub mem_usage_percent: f64,
    pub swap_total_bytes: u64,
    pub swap_used_bytes: u64,
    pub disks: Vec<DiskMetric>,
    pub networks: Vec<NetInterfaceMetric>,
    pub total_rx_per_sec: f64,
    pub total_tx_per_sec: f64,
    pub process_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessInfo {
    pub pid: u32,
    pub name: String,
    pub cpu_usage: f32,
    pub memory_bytes: u64,
    pub status: String,
    pub exe_path: String,
    pub cmd_line: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceInfo {
    pub name: String,
    pub display_name: String,
    pub status: String,
    pub start_type: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    pub protocol: String,
    pub local_address: String,
    pub local_port: u16,
    pub remote_address: String,
    pub remote_port: u16,
    pub state: String,
    pub pid: u32,
    pub process_name: String,
}

pub fn sample_snapshot(state: &mut SysMonitorState) -> SystemSnapshot {
    state.system.refresh_cpu_usage();
    state.system.refresh_memory();
    state.disks.refresh(false);
    state.networks.refresh(false);

    let elapsed = state.last_net_sample.elapsed().as_secs_f64().max(0.2);
    state.last_net_sample = std::time::Instant::now();

    let cpu_cores: Vec<CpuCoreMetric> = state
        .system
        .cpus()
        .iter()
        .enumerate()
        .map(|(i, c)| CpuCoreMetric {
            index: i,
            usage: c.cpu_usage(),
        })
        .collect();

    let cpu_brand = state
        .system
        .cpus()
        .first()
        .map(|c| c.brand().to_string())
        .unwrap_or_default();

    let mem_total = state.system.total_memory();
    let mem_used = state.system.used_memory();
    let mem_pct = if mem_total > 0 {
        (mem_used as f64 / mem_total as f64) * 100.0
    } else {
        0.0
    };

    let disks: Vec<DiskMetric> = state
        .disks
        .iter()
        .map(|d| {
            let total = d.total_space();
            let free = d.available_space();
            let used = total.saturating_sub(free);
            let pct = if total > 0 {
                (used as f64 / total as f64) * 100.0
            } else {
                0.0
            };
            DiskMetric {
                name: d.name().to_string_lossy().to_string(),
                mount_point: d.mount_point().to_string_lossy().to_string(),
                file_system: d.file_system().to_string_lossy().to_string(),
                total_bytes: total,
                used_bytes: used,
                free_bytes: free,
                usage_percent: pct,
            }
        })
        .collect();

    let mut total_rx_per_sec = 0.0;
    let mut total_tx_per_sec = 0.0;
    let mut networks = Vec::new();
    for (name, data) in &state.networks {
        let rx = data.total_received();
        let tx = data.total_transmitted();
        let (prev_rx, prev_tx) = state.last_net_bytes.get(name).copied().unwrap_or((rx, tx));
        let rx_s = (rx.saturating_sub(prev_rx)) as f64 / elapsed;
        let tx_s = (tx.saturating_sub(prev_tx)) as f64 / elapsed;
        state.last_net_bytes.insert(name.clone(), (rx, tx));
        total_rx_per_sec += rx_s;
        total_tx_per_sec += tx_s;
        networks.push(NetInterfaceMetric {
            name: name.clone(),
            rx_bytes: rx,
            tx_bytes: tx,
            rx_per_sec: rx_s,
            tx_per_sec: tx_s,
        });
    }
    networks.sort_by(|a, b| (b.rx_bytes + b.tx_bytes).cmp(&(a.rx_bytes + a.tx_bytes)));

    SystemSnapshot {
        timestamp: chrono::Utc::now().timestamp_millis(),
        hostname: System::host_name().unwrap_or_else(|| "Windows".to_string()),
        os_name: System::name().unwrap_or_else(|| "Windows".to_string()),
        os_version: System::os_version().unwrap_or_default(),
        kernel_version: System::kernel_version().unwrap_or_default(),
        uptime_seconds: System::uptime(),
        cpu_brand,
        cpu_core_count: cpu_cores.len(),
        cpu_usage: state.system.global_cpu_usage(),
        cpu_cores,
        mem_total_bytes: mem_total,
        mem_used_bytes: mem_used,
        mem_usage_percent: mem_pct,
        swap_total_bytes: state.system.total_swap(),
        swap_used_bytes: state.system.used_swap(),
        disks,
        networks,
        total_rx_per_sec,
        total_tx_per_sec,
        process_count: state.system.processes().len(),
    }
}

pub fn list_processes(state: &mut SysMonitorState) -> Vec<ProcessInfo> {
    state.system.refresh_processes(ProcessesToUpdate::All, true);
    state
        .system
        .processes()
        .iter()
        .map(|(pid, p)| ProcessInfo {
            pid: pid.as_u32(),
            name: p.name().to_string_lossy().to_string(),
            cpu_usage: p.cpu_usage(),
            memory_bytes: p.memory(),
            status: format!("{:?}", p.status()),
            exe_path: p.exe().map(|x| x.to_string_lossy().to_string()).unwrap_or_default(),
            cmd_line: p
                .cmd()
                .iter()
                .map(|s| s.to_string_lossy().to_string())
                .collect::<Vec<_>>()
                .join(" "),
        })
        .collect()
}

pub fn kill_process(state: &mut SysMonitorState, pid: u32) -> Result<String, String> {
    state.system.refresh_processes(ProcessesToUpdate::All, true);
    let target = Pid::from_u32(pid);
    if let Some(proc_info) = state.system.process(target) {
        if proc_info.kill() {
            Ok(format!("已发送终止信号至 PID {pid}"))
        } else {
            Err(format!("终止 PID {pid} 失败，可能需要管理员权限"))
        }
    } else {
        Err(format!("未找到 PID {pid} 对应的进程"))
    }
}

pub fn list_windows_services() -> Result<Vec<ServiceInfo>, String> {
    let script = "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [System.Text.UTF8Encoding]::new($false); Get-Service | Select-Object Name,DisplayName,@{n='Status';e={$_.Status.ToString()}},@{n='StartType';e={$_.StartType.ToString()}} | ConvertTo-Json -Compress";
    let output = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .output()
        .map_err(|e| format!("调用 PowerShell 查询服务失败: {e}"))?;

    if !output.status.success() {
        return Err(decode_cmd_output(&output.stderr).trim().to_string());
    }
    let text = decode_cmd_output(&output.stdout).trim().to_string();
    if text.is_empty() {
        return Ok(vec![]);
    }
    let val: serde_json::Value = serde_json::from_str(&text)
        .map_err(|e| format!("解析服务 JSON 失败: {e}"))?;
    let arr = match val {
        serde_json::Value::Array(a) => a,
        other => vec![other],
    };
    let mut services: Vec<ServiceInfo> = arr
        .into_iter()
        .map(|item| ServiceInfo {
            name: item.get("Name").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            display_name: item.get("DisplayName").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            status: item.get("Status").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            start_type: item.get("StartType").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        })
        .collect();
    services.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(services)
}

pub fn control_windows_service(name: &str, action: &str) -> Result<String, String> {
    if !name.chars().all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.' | ' ')) {
        return Err("非法服务名称".to_string());
    }
    let cmd = match action {
        "start" => format!("[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Start-Service -Name '{}' -ErrorAction Stop", name.replace('\'', "''")),
        "stop" => format!("[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Stop-Service -Name '{}' -Force -ErrorAction Stop", name.replace('\'', "''")),
        "restart" => format!("[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Restart-Service -Name '{}' -Force -ErrorAction Stop", name.replace('\'', "''")),
        _ => return Err("不支持的服务操作".to_string()),
    };
    let output = hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &cmd])
        .output()
        .map_err(|e| format!("执行服务操作失败: {e}"))?;
    if !output.status.success() {
        let err = decode_cmd_output(&output.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "操作失败，可能需要管理员权限".to_string()
        } else {
            err
        });
    }
    Ok(format!("服务 {name} 已执行 {action}"))
}

fn split_addr_port(raw: &str) -> (String, u16) {
    if let Some(pos) = raw.rfind(':') {
        let addr = raw[..pos].trim_matches(|c| c == '[' || c == ']').to_string();
        let port = raw[pos + 1..].parse::<u16>().unwrap_or(0);
        (addr, port)
    } else {
        (raw.to_string(), 0)
    }
}

pub fn list_ports(state: &mut SysMonitorState) -> Result<Vec<PortInfo>, String> {
    state.system.refresh_processes(ProcessesToUpdate::All, true);
    let pid_names: HashMap<u32, String> = state
        .system
        .processes()
        .iter()
        .map(|(pid, p)| (pid.as_u32(), p.name().to_string_lossy().to_string()))
        .collect();

    let output = hidden_command("netstat")
        .arg("-ano")
        .output()
        .map_err(|e| format!("调用 netstat 失败: {e}"))?;
    let text = decode_cmd_output(&output.stdout);
    let mut results = Vec::new();

    for line in text.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() < 4 {
            continue;
        }
        let proto = parts[0].to_uppercase();
        if proto != "TCP" && proto != "UDP" {
            continue;
        }
        let (local_addr, local_port) = split_addr_port(parts[1]);
        let (remote_addr, remote_port) = split_addr_port(parts[2]);
        let (st, pid) = if proto == "TCP" && parts.len() >= 5 {
            (parts[3].to_string(), parts[4].parse::<u32>().unwrap_or(0))
        } else {
            (String::new(), parts[3].parse::<u32>().unwrap_or(0))
        };
        let process_name = pid_names.get(&pid).cloned().unwrap_or_default();
        results.push(PortInfo {
            protocol: proto,
            local_address: local_addr,
            local_port,
            remote_address: remote_addr,
            remote_port,
            state: st,
            pid,
            process_name,
        });
    }
    results.sort_by_key(|p| (p.protocol.clone(), p.local_port));
    Ok(results)
}
