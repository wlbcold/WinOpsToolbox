use std::time::{Duration, Instant};

use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};

use crate::core::AppState;
use crate::modules::system;
use crate::security;
use crate::storage;

const AI_SETTING_KEY: &str = "ai_config";
const AI_SECRET_KEY: &str = "ai:api_key";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfig {
    pub enabled: bool,
    pub provider_preset: String,
    pub base_url: String,
    pub model: String,
    pub temperature: f32,
    pub send_schema: bool,
    pub send_sample_rows: bool,
    pub timeout_secs: u64,
    #[serde(default)]
    pub has_api_key: bool,
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            provider_preset: "deepseek".to_string(),
            base_url: "https://api.deepseek.com/v1".to_string(),
            model: "deepseek-chat".to_string(),
            temperature: 0.2,
            send_schema: true,
            send_sample_rows: false,
            timeout_secs: 90,
            has_api_key: false,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfigInput {
    pub enabled: bool,
    pub provider_preset: String,
    pub base_url: String,
    pub model: String,
    pub temperature: f32,
    pub send_schema: bool,
    pub send_sample_rows: bool,
    pub timeout_secs: u64,
    pub api_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiDbColumnSummary {
    pub name: String,
    pub data_type: String,
    #[serde(default)]
    pub comment: String,
    #[serde(default)]
    pub is_primary_key: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiDbTableSummary {
    pub name: String,
    #[serde(default)]
    pub comment: String,
    #[serde(default)]
    pub columns: Vec<AiDbColumnSummary>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiDbContext {
    #[serde(default)]
    pub connection_id: String,
    #[serde(default)]
    pub connection_name: String,
    #[serde(default)]
    pub db_type: String,
    #[serde(default)]
    pub database_name: String,
    #[serde(default)]
    pub table_name: String,
    #[serde(default)]
    pub current_sql: String,
    #[serde(default)]
    pub schema_tables: Vec<AiDbTableSummary>,
    #[serde(default)]
    pub include_schema: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AiActionCard {
    Process {
        pid: u32,
        name: String,
        cpu: f32,
        mem_mb: f64,
        exe_path: String,
    },
    Port {
        protocol: String,
        local_address: String,
        local_port: u16,
        state: String,
        pid: u32,
        process_name: String,
    },
    Service {
        name: String,
        display_name: String,
        status: String,
        start_type: String,
    },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSshContext {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub host: String,
    #[serde(default)]
    pub port: u16,
    #[serde(default)]
    pub username: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatRequest {
    pub prompt: String,
    #[serde(default)]
    pub history: Vec<AiHistoryTurn>,
    pub db_context: Option<AiDbContext>,
    #[serde(default)]
    pub ssh_context: Option<AiSshContext>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiHistoryTurn {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatResponse {
    pub reply: String,
    pub sql_blocks: Vec<String>,
    pub tool_calls_used: Vec<String>,
    pub action_cards: Vec<AiActionCard>,
    pub latency_ms: u64,
    pub model: String,
    pub note: String,
}

pub fn load_config(state: &AppState) -> AiConfig {
    let raw = state
        .db
        .lock()
        .ok()
        .and_then(|conn| storage::get_settings(&conn).ok())
        .and_then(|m| m.get(AI_SETTING_KEY).cloned());
    let mut cfg: AiConfig = raw
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    cfg.has_api_key = security::has_secret(AI_SECRET_KEY);
    cfg
}

pub fn save_config(state: &AppState, input: AiConfigInput) -> Result<AiConfig, String> {
    if let Some(key) = input.api_key {
        let trimmed = key.trim();
        if !trimmed.is_empty() {
            security::store_secret(AI_SECRET_KEY, trimmed)?;
        }
    }
    let cfg = AiConfig {
        enabled: input.enabled,
        provider_preset: input.provider_preset.trim().to_string(),
        base_url: input.base_url.trim().trim_end_matches('/').to_string(),
        model: input.model.trim().to_string(),
        temperature: input.temperature.clamp(0.0, 2.0),
        send_schema: input.send_schema,
        send_sample_rows: input.send_sample_rows,
        timeout_secs: input.timeout_secs.clamp(10, 300),
        has_api_key: security::has_secret(AI_SECRET_KEY),
    };
    let json_str = serde_json::to_string(&cfg).map_err(|e| e.to_string())?;
    let conn = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::save_setting(&conn, AI_SETTING_KEY, &json_str)?;
    Ok(cfg)
}

pub fn clear_api_key() -> Result<(), String> {
    security::delete_secret(AI_SECRET_KEY);
    Ok(())
}

pub fn normalize_chat_url(base_url: &str) -> String {
    let b = base_url.trim().trim_end_matches('/');
    if b.ends_with("/chat/completions") {
        b.to_string()
    } else if b.ends_with("/v1") || b.ends_with("/v4") || b.ends_with("/compatible-mode/v1") {
        format!("{b}/chat/completions")
    } else {
        format!("{b}/v1/chat/completions")
    }
}

pub fn normalize_models_url(base_url: &str) -> String {
    let b = base_url.trim().trim_end_matches('/');
    let stripped = b.strip_suffix("/chat/completions").unwrap_or(b);
    if stripped.ends_with("/models") {
        stripped.to_string()
    } else if stripped.ends_with("/v1")
        || stripped.ends_with("/v4")
        || stripped.ends_with("/compatible-mode/v1")
    {
        format!("{stripped}/models")
    } else {
        format!("{stripped}/v1/models")
    }
}

pub fn extract_sql_blocks(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(start) = rest.find("```") {
        let after = &rest[start + 3..];
        let Some(nl) = after.find('\n') else {
            break;
        };
        let lang = after[..nl].trim().to_lowercase();
        let body_start = &after[nl + 1..];
        let Some(end) = body_start.find("```") else {
            break;
        };
        let body = body_start[..end].trim();
        if !body.is_empty()
            && (lang == "sql"
                || lang == "mysql"
                || lang == "postgres"
                || lang == "postgresql"
                || lang == "sqlite"
                || lang == "tsql"
                || lang == "clickhouse")
        {
            out.push(body.to_string());
        }
        rest = &body_start[end + 3..];
    }
    out
}

pub fn rank_schema_tables(tables: &[AiDbTableSummary], prompt: &str, active_table: &str) -> String {
    if tables.is_empty() {
        return String::new();
    }
    let prompt_lc = prompt.to_lowercase();
    let active_lc = active_table.to_lowercase();
    let tokens: Vec<String> = prompt_lc
        .split(|c: char| !(c.is_alphanumeric() || c == '_' || c > '\u{4e00}'))
        .filter(|s| s.chars().count() >= 2)
        .map(|s| s.to_string())
        .collect();

    let mut scored: Vec<(i32, &AiDbTableSummary)> = tables
        .iter()
        .map(|t| {
            let mut score = 0i32;
            let tname = t.name.to_lowercase();
            let tcomm = t.comment.to_lowercase();
            if !active_lc.is_empty() && tname == active_lc {
                score += 100;
            }
            if !tname.is_empty() && prompt_lc.contains(&tname) {
                score += 50;
            }
            for tok in &tokens {
                if tname.contains(tok) {
                    score += 12;
                }
                if !tcomm.is_empty() && tcomm.contains(tok) {
                    score += 14;
                }
                for col in &t.columns {
                    let cname = col.name.to_lowercase();
                    let ccomm = col.comment.to_lowercase();
                    if cname.contains(tok) {
                        score += 5;
                    }
                    if !ccomm.is_empty() && ccomm.contains(tok) {
                        score += 6;
                    }
                }
            }
            (score, t)
        })
        .collect();

    scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.name.cmp(&b.1.name)));

    let mut out = String::new();
    let max_tables = 18usize;
    let max_chars = 6000usize;
    for (_, tbl) in scored.into_iter().take(max_tables) {
        let mut line = format!("- {}", tbl.name);
        if !tbl.comment.trim().is_empty() {
            line.push_str(&format!(" ({})", tbl.comment.trim()));
        }
        line.push_str(": ");
        let cols_str: Vec<String> = tbl
            .columns
            .iter()
            .take(36)
            .map(|c| {
                let mut s = c.name.clone();
                if c.is_primary_key {
                    s.push_str("[PK]");
                }
                if !c.data_type.is_empty() {
                    s.push_str(&format!(" {}", c.data_type));
                }
                if !c.comment.trim().is_empty() {
                    s.push_str(&format!(" '{}'", c.comment.trim()));
                }
                s
            })
            .collect();
        line.push_str(&cols_str.join(", "));
        if out.len() + line.len() + 1 > max_chars {
            break;
        }
        out.push_str(&line);
        out.push('\n');
    }
    out
}

fn load_tables_from_cache(state: &AppState, conn_id: &str, db_name: &str) -> Vec<AiDbTableSummary> {
    if conn_id.is_empty() || db_name.is_empty() {
        return vec![];
    }
    let payload = state
        .db
        .lock()
        .ok()
        .and_then(|c| storage::load_schema_cache(&c, conn_id, db_name))
        .map(|(json_str, _)| json_str);
    let Some(raw) = payload else {
        return vec![];
    };
    let Ok(val) = serde_json::from_str::<JsonValue>(&raw) else {
        return vec![];
    };
    let mut out = Vec::new();
    for key in ["tables", "views"] {
        if let Some(arr) = val.get(key).and_then(|x| x.as_array()) {
            for t in arr {
                let name = t.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string();
                if name.is_empty() {
                    continue;
                }
                let comment = t.get("comment").and_then(|x| x.as_str()).unwrap_or("").to_string();
                let columns = t
                    .get("columns")
                    .and_then(|x| x.as_array())
                    .map(|cols| {
                        cols.iter()
                            .map(|c| AiDbColumnSummary {
                                name: c.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                                data_type: c.get("dataType").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                                comment: c.get("comment").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                                is_primary_key: c.get("isPrimaryKey").and_then(|x| x.as_bool()).unwrap_or(false),
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                out.push(AiDbTableSummary { name, comment, columns });
            }
        }
    }
    out
}

fn readonly_tools_schema() -> JsonValue {
    json!([
        {
            "type": "function",
            "function": {
                "name": "get_system_snapshot",
                "description": "读取当前 Windows 本机实时 CPU、内存、磁盘、网络吞吐与运行时间快照（只读）。",
                "parameters": {
                    "type": "object",
                    "properties": {}
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "find_processes",
                "description": "搜索并排序当前 Windows 本机运行中的进程（只读）。可用于找出占用内存/CPU 最高的进程或按关键字/PID 搜索。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "keyword": { "type": "string", "description": "进程名、PID 或路径关键字，可留空" },
                        "sort_by": { "type": "string", "enum": ["mem", "cpu", "pid", "name"], "description": "排序字段，默认 mem" },
                        "limit": { "type": "integer", "description": "返回条数上限（1-20），默认 10" }
                    }
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "find_ports",
                "description": "查询当前 Windows 本机 TCP/UDP 端口占用与关联进程（只读）。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "port": { "type": "integer", "description": "精确本地端口号，可选" },
                        "keyword": { "type": "string", "description": "端口、进程名、PID 或地址关键字，可选" },
                        "state": { "type": "string", "enum": ["ALL", "LISTEN", "ESTABLISHED"], "description": "连接状态过滤，默认 ALL" },
                        "limit": { "type": "integer", "description": "返回条数上限（1-25），默认 12" }
                    }
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "find_services",
                "description": "搜索 Windows 系统服务名称、显示名、运行状态与启动类型（只读）。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "keyword": { "type": "string", "description": "服务名或显示名关键字，可选" },
                        "status": { "type": "string", "enum": ["ALL", "Running", "Stopped"], "description": "状态过滤，默认 ALL" },
                        "limit": { "type": "integer", "description": "返回条数上限（1-25），默认 12" }
                    }
                }
            }
        }
    ])
}

fn execute_readonly_tool(
    state: &AppState,
    name: &str,
    args_str: &str,
    cards: &mut Vec<AiActionCard>,
) -> String {
    let args: JsonValue = serde_json::from_str(args_str).unwrap_or_else(|_| json!({}));
    match name {
        "get_system_snapshot" => {
            let snap = match state.monitor.lock() {
                Ok(mut m) => system::sample_snapshot(&mut m),
                Err(_) => return json!({ "error": "系统监控锁异常" }).to_string(),
            };
            let disks: Vec<JsonValue> = snap
                .disks
                .iter()
                .map(|d| {
                    json!({
                        "mount": d.mount_point,
                        "usedGb": (d.used_bytes as f64 / 1_073_741_824.0 * 10.0).round() / 10.0,
                        "totalGb": (d.total_bytes as f64 / 1_073_741_824.0 * 10.0).round() / 10.0,
                        "usagePercent": (d.usage_percent * 10.0).round() / 10.0,
                    })
                })
                .collect();
            json!({
                "hostname": snap.hostname,
                "os": format!("{} {}", snap.os_name, snap.os_version),
                "uptimeSeconds": snap.uptime_seconds,
                "cpuCores": snap.cpu_core_count,
                "cpuUsagePercent": (snap.cpu_usage * 10.0).round() / 10.0,
                "memUsedGb": (snap.mem_used_bytes as f64 / 1_073_741_824.0 * 100.0).round() / 100.0,
                "memTotalGb": (snap.mem_total_bytes as f64 / 1_073_741_824.0 * 100.0).round() / 100.0,
                "memUsagePercent": (snap.mem_usage_percent * 10.0).round() / 10.0,
                "processCount": snap.process_count,
                "disks": disks,
            })
            .to_string()
        }
        "find_processes" => {
            let kw = args.get("keyword").and_then(|v| v.as_str()).unwrap_or("").trim().to_lowercase();
            let sort_by = args.get("sort_by").and_then(|v| v.as_str()).unwrap_or("mem");
            let limit = args.get("limit").and_then(|v| v.as_u64()).unwrap_or(10).clamp(1, 20) as usize;
            let mut list = match state.monitor.lock() {
                Ok(mut m) => system::list_processes(&mut m),
                Err(_) => return json!({ "error": "进程锁异常" }).to_string(),
            };
            if !kw.is_empty() {
                list.retain(|p| {
                    p.name.to_lowercase().contains(&kw)
                        || p.pid.to_string().contains(&kw)
                        || p.exe_path.to_lowercase().contains(&kw)
                });
            }
            list.sort_by(|a, b| match sort_by {
                "cpu" => b.cpu_usage.partial_cmp(&a.cpu_usage).unwrap_or(std::cmp::Ordering::Equal),
                "pid" => a.pid.cmp(&b.pid),
                "name" => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
                _ => b.memory_bytes.cmp(&a.memory_bytes),
            });
            let total_matched = list.len();
            let picked: Vec<_> = list.into_iter().take(limit).collect();
            for p in &picked {
                if !cards.iter().any(|c| matches!(c, AiActionCard::Process { pid, .. } if *pid == p.pid)) {
                    cards.push(AiActionCard::Process {
                        pid: p.pid,
                        name: p.name.clone(),
                        cpu: (p.cpu_usage * 10.0).round() / 10.0,
                        mem_mb: (p.memory_bytes as f64 / 1_048_576.0 * 10.0).round() / 10.0,
                        exe_path: p.exe_path.clone(),
                    });
                }
            }
            let items: Vec<JsonValue> = picked
                .iter()
                .map(|p| {
                    json!({
                        "pid": p.pid,
                        "name": p.name,
                        "cpuPercent": (p.cpu_usage * 10.0).round() / 10.0,
                        "memMb": (p.memory_bytes as f64 / 1_048_576.0 * 10.0).round() / 10.0,
                        "exePath": p.exe_path,
                    })
                })
                .collect();
            json!({ "totalMatched": total_matched, "processes": items }).to_string()
        }
        "find_ports" => {
            let port_eq = args.get("port").and_then(|v| v.as_u64()).map(|v| v as u16);
            let kw = args.get("keyword").and_then(|v| v.as_str()).unwrap_or("").trim().to_lowercase();
            let state_flt = args.get("state").and_then(|v| v.as_str()).unwrap_or("ALL").to_uppercase();
            let limit = args.get("limit").and_then(|v| v.as_u64()).unwrap_or(12).clamp(1, 25) as usize;
            let mut list = match state.monitor.lock() {
                Ok(mut m) => system::list_ports(&mut m).unwrap_or_default(),
                Err(_) => return json!({ "error": "端口查询锁异常" }).to_string(),
            };
            list.retain(|p| {
                if let Some(pe) = port_eq {
                    if p.local_port != pe {
                        return false;
                    }
                }
                if state_flt != "ALL" && !p.state.to_uppercase().contains(&state_flt) {
                    return false;
                }
                if !kw.is_empty() {
                    return p.local_port.to_string().contains(&kw)
                        || p.pid.to_string().contains(&kw)
                        || p.process_name.to_lowercase().contains(&kw)
                        || p.local_address.contains(&kw);
                }
                true
            });
            let total_matched = list.len();
            let picked: Vec<_> = list.into_iter().take(limit).collect();
            for p in &picked {
                if cards.len() < 24 {
                    cards.push(AiActionCard::Port {
                        protocol: p.protocol.clone(),
                        local_address: p.local_address.clone(),
                        local_port: p.local_port,
                        state: p.state.clone(),
                        pid: p.pid,
                        process_name: p.process_name.clone(),
                    });
                }
            }
            let items: Vec<JsonValue> = picked
                .iter()
                .map(|p| {
                    json!({
                        "protocol": p.protocol,
                        "localAddress": p.local_address,
                        "localPort": p.local_port,
                        "state": p.state,
                        "pid": p.pid,
                        "processName": p.process_name,
                    })
                })
                .collect();
            json!({ "totalMatched": total_matched, "ports": items }).to_string()
        }
        "find_services" => {
            let kw = args.get("keyword").and_then(|v| v.as_str()).unwrap_or("").trim().to_lowercase();
            let status_flt = args.get("status").and_then(|v| v.as_str()).unwrap_or("ALL").to_lowercase();
            let limit = args.get("limit").and_then(|v| v.as_u64()).unwrap_or(12).clamp(1, 25) as usize;
            let mut list = system::list_windows_services().unwrap_or_default();
            list.retain(|s| {
                if status_flt != "all" && !s.status.to_lowercase().contains(&status_flt) {
                    return false;
                }
                if !kw.is_empty() {
                    return s.name.to_lowercase().contains(&kw)
                        || s.display_name.to_lowercase().contains(&kw);
                }
                true
            });
            let total_matched = list.len();
            let picked: Vec<_> = list.into_iter().take(limit).collect();
            for s in &picked {
                if cards.len() < 24 {
                    cards.push(AiActionCard::Service {
                        name: s.name.clone(),
                        display_name: s.display_name.clone(),
                        status: s.status.clone(),
                        start_type: s.start_type.clone(),
                    });
                }
            }
            let items: Vec<JsonValue> = picked
                .iter()
                .map(|s| {
                    json!({
                        "name": s.name,
                        "displayName": s.display_name,
                        "status": s.status,
                        "startType": s.start_type,
                    })
                })
                .collect();
            json!({ "totalMatched": total_matched, "services": items }).to_string()
        }
        other => json!({ "error": format!("不允许调用未知或非只读工具: {other}") }).to_string(),
    }
}

fn build_http_client(timeout_secs: u64) -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(timeout_secs.clamp(10, 300)))
        .build()
        .map_err(|e| format!("初始化 AI HTTP 客户端失败: {e}"))
}

async fn post_chat_completion(
    client: &Client,
    url: &str,
    api_key: &str,
    body: &JsonValue,
) -> Result<(u16, JsonValue), String> {
    let mut req = client.post(url).header("Content-Type", "application/json");
    if !api_key.is_empty() {
        req = req.header("Authorization", format!("Bearer {api_key}"));
    }
    let resp = req
        .json(body)
        .send()
        .await
        .map_err(|e| security::redact_sensitive(&format!("请求 AI 接口失败: {e}")))?;
    let status = resp.status().as_u16();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取 AI 响应失败: {e}"))?;
    let parsed = serde_json::from_str::<JsonValue>(&text)
        .unwrap_or_else(|_| json!({ "raw": text.chars().take(500).collect::<String>() }));
    Ok((status, parsed))
}

fn extract_api_error(status: u16, body: &JsonValue) -> String {
    let msg = body
        .get("error")
        .and_then(|e| e.get("message").or(Some(e)))
        .and_then(|m| m.as_str().map(|s| s.to_string()).or_else(|| Some(m.to_string())))
        .or_else(|| body.get("raw").and_then(|r| r.as_str().map(|s| s.to_string())))
        .unwrap_or_else(|| format!("HTTP {status}"));
    security::redact_sensitive(&format!("AI 接口返回 HTTP {status}: {msg}"))
}

pub async fn list_models(input: AiConfigInput) -> Result<Vec<String>, String> {
    if input.base_url.trim().is_empty() {
        return Err("请先填写 Base URL".to_string());
    }
    let url = normalize_models_url(&input.base_url);
    let api_key = input
        .api_key
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| security::load_secret(AI_SECRET_KEY))
        .unwrap_or_default();
    let client = build_http_client(20)?;
    let mut req = client.get(&url);
    if !api_key.is_empty() {
        req = req.header("Authorization", format!("Bearer {api_key}"));
    }
    let resp = req
        .send()
        .await
        .map_err(|e| security::redact_sensitive(&format!("拉取模型列表失败: {e}")))?;
    let status = resp.status().as_u16();
    let text = resp.text().await.map_err(|e| format!("读取响应失败: {e}"))?;
    let parsed = serde_json::from_str::<JsonValue>(&text)
        .unwrap_or_else(|_| json!({ "raw": text.chars().take(400).collect::<String>() }));
    if status >= 400 {
        return Err(extract_api_error(status, &parsed));
    }
    let mut ids: Vec<String> = parsed
        .get("data")
        .and_then(|d| d.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    ids.sort();
    ids.dedup();
    Ok(ids)
}

pub async fn test_connection(input: AiConfigInput) -> Result<String, String> {
    if input.base_url.trim().is_empty() || input.model.trim().is_empty() {
        return Err("请填写 Base URL 和模型名称".to_string());
    }
    let url = normalize_chat_url(&input.base_url);
    let api_key = input
        .api_key
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| security::load_secret(AI_SECRET_KEY))
        .unwrap_or_default();

    let client = build_http_client(input.timeout_secs.min(30))?;
    let body = json!({
        "model": input.model.trim(),
        "messages": [
            { "role": "user", "content": "请简短回复：OK" }
        ],
        "max_tokens": 16,
        "temperature": 0.0,
    });
    let started = Instant::now();
    let (status, parsed) = post_chat_completion(&client, &url, &api_key, &body).await?;
    if status >= 400 {
        return Err(extract_api_error(status, &parsed));
    }
    let reply = parsed
        .pointer("/choices/0/message/content")
        .and_then(|x| x.as_str())
        .unwrap_or("OK")
        .trim();
    Ok(format!(
        "连接成功 · {} ({} ms) · 响应: {}",
        input.model.trim(),
        started.elapsed().as_millis(),
        reply.chars().take(40).collect::<String>()
    ))
}

pub async fn chat(state: &AppState, req: AiChatRequest) -> Result<AiChatResponse, String> {
    let cfg = load_config(state);
    if cfg.base_url.trim().is_empty() || cfg.model.trim().is_empty() {
        return Err("请先在「设置与配色 → AI 助手」中配置模型地址与模型名称".to_string());
    }
    if !cfg.enabled {
        return Err("AI 助手尚未启用，请前往「设置与配色 → AI 助手」开启".to_string());
    }

    let url = normalize_chat_url(&cfg.base_url);
    let api_key = security::load_secret(AI_SECRET_KEY).unwrap_or_default();
    let client = build_http_client(cfg.timeout_secs)?;

    let mut sys_prompt = String::from(
        "你是 WinOps Toolbox 内置的 Windows 本机运维、Linux/SSH 与数据库 AI 助手，请使用简洁准确的中文回答。\n\
安全规则：\n\
1. 涉及本机 CPU/内存/磁盘、进程、端口、Windows 服务查询时，优先调用只读工具（get_system_snapshot / find_processes / find_ports / find_services）获取真实数据，绝不要编造 PID 或端口号。\n\
2. 你只有只读权限，不能自动杀进程、停服务、执行写 SQL 或向远端主机下发命令；所有高危或变更操作只给出说明与可审阅建议，由用户在界面上人工确认执行。\n\
3. 生成 SQL 时请严格匹配当前数据库方言，并把最终可执行的 SQL 放在 ```sql ... ``` 代码块中，方便用户一键插入编辑器。\n\
4. 生成 Linux/Shell/PowerShell/CMD 命令时，请把单条可审阅命令放在 ```bash ... ```（或 ```powershell ... ```）代码块中，方便用户一键填入终端（不会自动回车）；涉及删除、覆盖、重启服务、改权限、防火墙、停库等破坏性操作（如 rm -rf、dd、mkfs、iptables、shutdown、chmod -R 等）时，必须在命令前用 **风险提示** 明确提醒。",
    );

    if let Some(ssh) = &req.ssh_context {
        if !ssh.host.trim().is_empty() {
            sys_prompt.push_str(&format!(
                "\n\n【当前 SSH 主机上下文】名称: {} | 目标: {}@{}:{}",
                ssh.name,
                if ssh.username.trim().is_empty() { "root" } else { ssh.username.trim() },
                ssh.host.trim(),
                if ssh.port == 0 { 22 } else { ssh.port }
            ));
        }
    }

    if let Some(ctx) = &req.db_context {
        if !ctx.database_name.is_empty() || !ctx.db_type.is_empty() {
            sys_prompt.push_str(&format!(
                "\n\n【当前数据库上下文】连接: {} | 方言: {} | 数据库: {}{}",
                ctx.connection_name,
                ctx.db_type,
                ctx.database_name,
                if ctx.table_name.is_empty() {
                    String::new()
                } else {
                    format!(" | 当前表: {}", ctx.table_name)
                }
            ));
        }
        if !ctx.current_sql.trim().is_empty() {
            sys_prompt.push_str(&format!(
                "\n【编辑器当前 SQL】\n```sql\n{}\n```",
                ctx.current_sql.chars().take(2000).collect::<String>()
            ));
        }
        if cfg.send_schema && ctx.include_schema {
            let mut tables = ctx.schema_tables.clone();
            if tables.is_empty() {
                tables = load_tables_from_cache(state, &ctx.connection_id, &ctx.database_name);
            }
            let ranked = rank_schema_tables(&tables, &req.prompt, &ctx.table_name);
            if !ranked.is_empty() {
                sys_prompt.push_str("\n【相关表结构与字段注释】\n");
                sys_prompt.push_str(&ranked);
            }
        }
    }

    let mut messages: Vec<JsonValue> = vec![json!({ "role": "system", "content": sys_prompt })];
    for h in req.history.iter().rev().take(12).rev() {
        if h.role == "user" || h.role == "assistant" {
            messages.push(json!({ "role": h.role, "content": h.content }));
        }
    }
    messages.push(json!({ "role": "user", "content": req.prompt }));

    let started = Instant::now();
    let mut use_tools = true;
    let mut tool_calls_used: Vec<String> = Vec::new();
    let mut action_cards: Vec<AiActionCard> = Vec::new();
    let mut note = String::new();
    let mut final_reply = String::new();

    for _round in 0..4 {
        let mut payload = json!({
            "model": cfg.model,
            "messages": messages,
            "temperature": cfg.temperature,
        });
        if use_tools {
            payload["tools"] = readonly_tools_schema();
            payload["tool_choice"] = json!("auto");
        }

        let (status, parsed) = post_chat_completion(&client, &url, &api_key, &payload).await?;
        if status >= 400 {
            let err_text = extract_api_error(status, &parsed);
            // Local/older models may reject `tools`; retry once cleanly without tool calling.
            if use_tools
                && (status == 400 || status == 422 || status == 501)
                && (err_text.to_lowercase().contains("tool")
                    || err_text.to_lowercase().contains("function")
                    || err_text.to_lowercase().contains("does not support"))
            {
                use_tools = false;
                note = "当前模型不支持 Tool Calling，已自动降级为纯对话/SQL 模式。".to_string();
                continue;
            }
            return Err(err_text);
        }

        let msg_obj = parsed
            .pointer("/choices/0/message")
            .cloned()
            .unwrap_or_else(|| json!({}));

        let tcalls = msg_obj
            .get("tool_calls")
            .and_then(|x| x.as_array())
            .cloned()
            .unwrap_or_default();

        if use_tools && !tcalls.is_empty() {
            messages.push(msg_obj);
            for tc in tcalls {
                let tc_id = tc.get("id").and_then(|x| x.as_str()).unwrap_or("call_0").to_string();
                let fn_name = tc
                    .pointer("/function/name")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                let fn_args = tc
                    .pointer("/function/arguments")
                    .and_then(|x| x.as_str())
                    .unwrap_or("{}");
                let result_json = execute_readonly_tool(state, &fn_name, fn_args, &mut action_cards);
                if !tool_calls_used.contains(&fn_name) {
                    tool_calls_used.push(fn_name);
                }
                messages.push(json!({
                    "role": "tool",
                    "tool_call_id": tc_id,
                    "content": result_json,
                }));
            }
            continue;
        }

        final_reply = msg_obj
            .get("content")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        break;
    }

    if final_reply.is_empty() {
        final_reply = if !tool_calls_used.is_empty() {
            "已完成本机只读查询，请查看下方结果卡片。".to_string()
        } else {
            "模型未返回文本内容，请重试或检查模型配置。".to_string()
        };
    }

    let sql_blocks = extract_sql_blocks(&final_reply);
    Ok(AiChatResponse {
        reply: final_reply,
        sql_blocks,
        tool_calls_used,
        action_cards,
        latency_ms: started.elapsed().as_millis() as u64,
        model: cfg.model,
        note,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_openai_compatible_chat_urls() {
        assert_eq!(
            normalize_chat_url("https://api.deepseek.com/v1"),
            "https://api.deepseek.com/v1/chat/completions"
        );
        assert_eq!(
            normalize_chat_url("http://127.0.0.1:11434"),
            "http://127.0.0.1:11434/v1/chat/completions"
        );
        assert_eq!(
            normalize_chat_url("https://dashscope.aliyuncs.com/compatible-mode/v1/"),
            "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"
        );
        assert_eq!(
            normalize_chat_url("http://localhost:1234/v1/chat/completions"),
            "http://localhost:1234/v1/chat/completions"
        );
    }

    #[test]
    fn extracts_only_sql_fenced_blocks() {
        let md = "结果如下：\n```sql\nSELECT * FROM users;\n```\n解释：\n```json\n{\"a\":1}\n```\n```mysql\nSELECT 1;\n```";
        assert_eq!(
            extract_sql_blocks(md),
            vec!["SELECT * FROM users;", "SELECT 1;"]
        );
    }

    #[test]
    fn ranks_schema_tables_by_comment_and_active_table() {
        let tables = vec![
            AiDbTableSummary {
                name: "sys_log".into(),
                comment: "系统日志".into(),
                columns: vec![AiDbColumnSummary {
                    name: "id".into(),
                    data_type: "bigint".into(),
                    comment: "主键".into(),
                    is_primary_key: true,
                }],
            },
            AiDbTableSummary {
                name: "flood_rain_xs".into(),
                comment: "台风降雨系数".into(),
                columns: vec![AiDbColumnSummary {
                    name: "py_xs".into(),
                    data_type: "double".into(),
                    comment: "暴雨系数".into(),
                    is_primary_key: false,
                }],
            },
        ];
        let out = rank_schema_tables(&tables, "查询暴雨系数最高的记录", "");
        assert!(out.find("flood_rain_xs").unwrap() < out.find("sys_log").unwrap());
    }
}
