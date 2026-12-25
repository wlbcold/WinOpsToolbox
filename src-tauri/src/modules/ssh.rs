use std::sync::{Arc, Mutex};
use std::time::Duration;

use russh::client::{self, Handle, KeyboardInteractiveAuthResponse};
use russh::keys::{load_secret_key, HashAlg, PublicKey};
use russh::{ChannelMsg, Disconnect};
use russh_sftp::client::SftpSession;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc;

use crate::core::{now_iso, AppState, SshSessionHandle};
use crate::security;
use crate::storage::SaveServerInput;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConnectResponse {
    pub status: String, // "connected" | "verify_fingerprint"
    pub fingerprint: Option<String>,
    pub key_type: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified_at: String,
    pub permissions: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteServerStats {
    pub hostname: String,
    pub uptime: String,
    pub load_avg: String,
    pub mem_used_mb: i64,
    pub mem_total_mb: i64,
    pub mem_percent: f64,
    pub disk_used: String,
    pub disk_total: String,
    pub disk_percent: String,
    pub cpu_cores: i64,
}

struct ServerKeyOutcome {
    accepted: bool,
    needs_verify: bool,
    fingerprint: String,
    key_type: String,
    reason: String,
}

struct ClientHandler {
    host: String,
    port: u16,
    trust_fingerprint: bool,
    state_db_path: String,
    outcome: Arc<Mutex<Option<ServerKeyOutcome>>>,
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKey,
    ) -> Result<bool, Self::Error> {
        let fp = server_public_key.fingerprint(HashAlg::Sha256).to_string();
        let kt = server_public_key.algorithm().to_string();

        if let Ok(conn) = rusqlite::Connection::open(&self.state_db_path) {
            let existing: Option<String> = conn
                .query_row(
                    "SELECT fingerprint FROM known_host WHERE host = ?1 AND port = ?2",
                    rusqlite::params![self.host, self.port as i64],
                    |r| r.get(0),
                )
                .ok();

            match existing {
                Some(stored) if stored == fp => {
                    let _ = conn.execute(
                        "UPDATE known_host SET verified_at = ?1 WHERE host = ?2 AND port = ?3",
                        rusqlite::params![now_iso(), self.host, self.port as i64],
                    );
                    *self.outcome.lock().unwrap() = Some(ServerKeyOutcome {
                        accepted: true,
                        needs_verify: false,
                        fingerprint: fp,
                        key_type: kt,
                        reason: String::new(),
                    });
                    return Ok(true);
                }
                Some(_) if !self.trust_fingerprint => {
                    *self.outcome.lock().unwrap() = Some(ServerKeyOutcome {
                        accepted: false,
                        needs_verify: true,
                        fingerprint: fp,
                        key_type: kt,
                        reason: "警告：该服务器主机指纹已发生变更！可能存在重装系统或中间人攻击风险。".to_string(),
                    });
                    return Ok(false);
                }
                None if !self.trust_fingerprint => {
                    *self.outcome.lock().unwrap() = Some(ServerKeyOutcome {
                        accepted: false,
                        needs_verify: true,
                        fingerprint: fp,
                        key_type: kt,
                        reason: "首次连接该 SSH 主机，请核对并确认其指纹。".to_string(),
                    });
                    return Ok(false);
                }
                _ => {
                    let now = now_iso();
                    let _ = conn.execute(
                        "INSERT INTO known_host (host, port, key_type, fingerprint, first_seen_at, verified_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                         ON CONFLICT(host, port) DO UPDATE SET key_type=excluded.key_type, fingerprint=excluded.fingerprint, verified_at=excluded.verified_at",
                        rusqlite::params![self.host, self.port as i64, kt, fp, now, now],
                    );
                    *self.outcome.lock().unwrap() = Some(ServerKeyOutcome {
                        accepted: true,
                        needs_verify: false,
                        fingerprint: fp,
                        key_type: kt,
                        reason: String::new(),
                    });
                    return Ok(true);
                }
            }
        }

        Ok(self.trust_fingerprint)
    }
}

struct ServerCred {
    host: String,
    port: u16,
    username: String,
    auth_type: String,
    key_path: String,
    password: Option<String>,
    jump_server_id: String,
}

fn load_server_cred_by_path(db_path: &str, server_id: &str) -> Result<ServerCred, String> {
    let conn = rusqlite::Connection::open(db_path).map_err(|e| format!("打开本地库失败: {e}"))?;
    let (host, port, username, auth_type, key_path, cred_ref, jump_id): (String, i64, String, String, String, String, String) = conn
        .query_row(
            "SELECT host, port, username, auth_type, key_path, credential_ref, COALESCE(jump_server_id, '') FROM server_profile WHERE id = ?1",
            rusqlite::params![server_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
        )
        .map_err(|e| format!("找不到服务器配置: {e}"))?;
    let password = if cred_ref.is_empty() {
        None
    } else {
        security::load_secret(&cred_ref)
    };
    Ok(ServerCred {
        host,
        port: port as u16,
        username,
        auth_type,
        key_path,
        password,
        jump_server_id: jump_id,
    })
}

fn load_server_cred(state: &AppState, server_id: &str) -> Result<ServerCred, String> {
    load_server_cred_by_path(&state.paths.db_path, server_id)
}

async fn authenticate_with_fallback(
    session: &mut Handle<ClientHandler>,
    cred: &ServerCred,
) -> Result<(), String> {
    if cred.auth_type == "key" && !cred.key_path.is_empty() {
        let key_pair = load_secret_key(&cred.key_path, cred.password.as_deref())
            .map_err(|e| format!("加载私钥失败: {e}"))?;
        let key_with_alg = russh::keys::PrivateKeyWithHashAlg::new(Arc::new(key_pair), None);
        let res = session
            .authenticate_publickey(&cred.username, key_with_alg)
            .await
            .map_err(|e| format!("公钥认证失败: {e}"))?;
        if res.success() {
            return Ok(());
        }
        return Err("SSH 公钥认证被拒绝，请确认私钥与远端 authorized_keys 匹配".to_string());
    }

    let pw = cred.password.clone().unwrap_or_default();

    // 1. Standard password authentication
    let pw_res = session
        .authenticate_password(&cred.username, &pw)
        .await
        .map_err(|e| format!("密码认证通信失败: {e}"))?;
    if pw_res.success() {
        return Ok(());
    }

    // 2. Fallback to keyboard-interactive (required by JumpServer JMS-*, PAM, MFA gateways, Ubuntu KbdInteractive)
    let mut kbd_resp = session
        .authenticate_keyboard_interactive_start(&cred.username, None::<String>)
        .await;

    let mut attempts = 0;
    while attempts < 3 {
        attempts += 1;
        match kbd_resp {
            Ok(KeyboardInteractiveAuthResponse::Success) => return Ok(()),
            Ok(KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. }) => {
                let mut answers = Vec::with_capacity(prompts.len());
                for p in &prompts {
                    let lower = p.prompt.to_lowercase();
                    if lower.contains("password") || lower.contains("passphrase") || lower.contains("密码") || !p.echo {
                        answers.push(pw.clone());
                    } else if lower.contains("otp") || lower.contains("mfa") || lower.contains("code") || lower.contains("验证") {
                        return Err(format!("服务器要求二次验证（MFA/OTP）：{}，请在密码或跳板机配置中检查", p.prompt.trim()));
                    } else {
                        answers.push(pw.clone());
                    }
                }
                kbd_resp = session.authenticate_keyboard_interactive_respond(answers).await;
            }
            Ok(KeyboardInteractiveAuthResponse::Failure { remaining_methods }) => {
                return Err(format!(
                    "SSH 身份认证被拒绝（已尝试 password 与 keyboard-interactive，服务端支持方式：{remaining_methods:?}）。请检查用户名、密码/私钥或堡垒机令牌是否过期。"
                ));
            }
            Err(_) => break,
        }
    }

    Err("SSH 身份认证被拒绝，请检查用户名、密码（或 JumpServer 临时 token 是否已过期）".to_string())
}

async fn establish_handle_with_cred(
    db_path: &str,
    cred: &ServerCred,
    trust_fingerprint: bool,
) -> Result<(Option<Handle<ClientHandler>>, ServerKeyOutcome), String> {
    establish_handle_with_depth(db_path, cred, trust_fingerprint, 0).await
}

fn establish_handle_with_depth<'a>(
    db_path: &'a str,
    cred: &'a ServerCred,
    trust_fingerprint: bool,
    depth: u8,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(Option<Handle<ClientHandler>>, ServerKeyOutcome), String>> + Send + 'a>> {
    Box::pin(async move {
        if depth > 3 {
            return Err("跳板机嵌套层数超过上限（最多 3 层）".to_string());
        }
        let config = Arc::new(client::Config {
            inactivity_timeout: Some(Duration::from_secs(3600)),
            keepalive_interval: Some(Duration::from_secs(20)),
            ..Default::default()
        });
        let outcome = Arc::new(Mutex::new(None));
        let handler = ClientHandler {
            host: cred.host.clone(),
            port: cred.port,
            trust_fingerprint,
            state_db_path: db_path.to_string(),
            outcome: outcome.clone(),
        };

        let connect_res = if !cred.jump_server_id.trim().is_empty() {
            let jump_cred = load_server_cred_by_path(db_path, &cred.jump_server_id)?;
            let (maybe_jump, _) = establish_handle_with_depth(db_path, &jump_cred, true, depth + 1).await?;
            let jump_session = maybe_jump.ok_or_else(|| "跳板机连接建立失败".to_string())?;
            let chan = jump_session
                .channel_open_direct_tcpip(&cred.host, cred.port as u32, "127.0.0.1", 0)
                .await
                .map_err(|e| format!("经跳板机转发到 {}:{} 失败: {e}", cred.host, cred.port))?;
            tokio::time::timeout(
                Duration::from_secs(12),
                client::connect_stream(config, chan.into_stream(), handler),
            )
            .await
            .map_err(|_| format!("经跳板机连接 {}:{} 超时（12秒）", cred.host, cred.port))?
        } else {
            let connect_fut = client::connect(config, (cred.host.as_str(), cred.port), handler);
            tokio::time::timeout(Duration::from_secs(12), connect_fut)
                .await
                .map_err(|_| format!("连接 {}:{} 超时（12秒）", cred.host, cred.port))?
        };

        let maybe_outcome = outcome.lock().unwrap().take();
        if let Some(out) = &maybe_outcome {
            if out.needs_verify && !out.accepted {
                return Ok((
                    None,
                    ServerKeyOutcome {
                        accepted: false,
                        needs_verify: true,
                        fingerprint: out.fingerprint.clone(),
                        key_type: out.key_type.clone(),
                        reason: out.reason.clone(),
                    },
                ));
            }
        }

        let mut session = connect_res.map_err(|e| format!("SSH 连接失败: {e}"))?;
        authenticate_with_fallback(&mut session, cred).await?;

        Ok((
            Some(session),
            maybe_outcome.unwrap_or(ServerKeyOutcome {
                accepted: true,
                needs_verify: false,
                fingerprint: String::new(),
                key_type: String::new(),
                reason: String::new(),
            }),
        ))
    })
}

async fn establish_handle(
    state: &AppState,
    server_id: &str,
    trust_fingerprint: bool,
) -> Result<(Option<Handle<ClientHandler>>, ServerKeyOutcome), String> {
    let cred = load_server_cred(state, server_id)?;
    establish_handle_with_cred(&state.paths.db_path, &cred, trust_fingerprint).await
}

pub async fn test_connection_raw(state: &AppState, input: SaveServerInput) -> Result<String, String> {
    let pw = if input.password.as_deref().unwrap_or("").is_empty() {
        input.id.as_deref().and_then(|id| security::load_secret(&format!("ssh:{id}")))
    } else {
        input.password.clone()
    };
    let cred = ServerCred {
        host: input.host.trim().to_string(),
        port: if input.port == 0 { 22 } else { input.port },
        username: input.username.trim().to_string(),
        auth_type: input.auth_type,
        key_path: input.key_path,
        password: pw,
        jump_server_id: input.jump_server_id,
    };
    let started = std::time::Instant::now();
    let (maybe_session, _) = establish_handle_with_cred(&state.paths.db_path, &cred, true).await?;
    if let Some(session) = maybe_session {
        let _ = session.disconnect(Disconnect::ByApplication, "test", "").await;
    }
    Ok(format!(
        "SSH 连接并认证成功！（{} ms）",
        started.elapsed().as_millis()
    ))
}

pub async fn connect_terminal(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    session_id: String,
    server_id: String,
    cols: u32,
    rows: u32,
    trust_fingerprint: bool,
) -> Result<SshConnectResponse, String> {
    let (maybe_session, key_outcome) = establish_handle(&state, &server_id, trust_fingerprint).await?;
    if key_outcome.needs_verify && !key_outcome.accepted {
        return Ok(SshConnectResponse {
            status: "verify_fingerprint".to_string(),
            fingerprint: Some(key_outcome.fingerprint),
            key_type: Some(key_outcome.key_type),
            message: key_outcome.reason,
        });
    }

    let session = maybe_session.ok_or_else(|| "SSH 会话建立失败".to_string())?;
    let mut channel = session
        .channel_open_session()
        .await
        .map_err(|e| format!("打开终端通道失败: {e}"))?;
    channel
        .request_pty(false, "xterm-256color", cols.max(20), rows.max(5), 0, 0, &[])
        .await
        .map_err(|e| format!("请求 PTY 失败: {e}"))?;
    channel
        .request_shell(false)
        .await
        .map_err(|e| format!("启动远端 Shell 失败: {e}"))?;

    let (input_tx, mut input_rx) = mpsc::unbounded_channel::<Vec<u8>>();
    let (resize_tx, mut resize_rx) = mpsc::unbounded_channel::<(u32, u32)>();
    let (close_tx, mut close_rx) = mpsc::unbounded_channel::<()>();

    state.ssh_sessions.lock().unwrap().insert(
        session_id.clone(),
        SshSessionHandle {
            input_tx,
            resize_tx,
            close_tx,
        },
    );

    let out_event = format!("ssh-output:{session_id}");
    let close_event = format!("ssh-closed:{session_id}");

    tokio::spawn(async move {
        let mut reason = "远端关闭".to_string();
        loop {
            tokio::select! {
                Some(data) = input_rx.recv() => {
                    if channel.data(&data[..]).await.is_err() {
                        reason = "发送数据失败".to_string();
                        break;
                    }
                }
                Some((c, r)) = resize_rx.recv() => {
                    let _ = channel.window_change(c, r, 0, 0).await;
                }
                Some(()) = close_rx.recv() => {
                    reason = "用户主动断开".to_string();
                    let _ = channel.eof().await;
                    let _ = session.disconnect(Disconnect::ByApplication, "bye", "").await;
                    break;
                }
                msg = channel.wait() => {
                    match msg {
                        Some(ChannelMsg::Data { data }) => {
                            let text = String::from_utf8_lossy(&data).to_string();
                            let _ = app.emit(&out_event, text);
                        }
                        Some(ChannelMsg::ExtendedData { data, .. }) => {
                            let text = String::from_utf8_lossy(&data).to_string();
                            let _ = app.emit(&out_event, text);
                        }
                        Some(ChannelMsg::ExitStatus { exit_status }) => {
                            reason = format!("Shell 已退出（状态码 {exit_status}）");
                            break;
                        }
                        Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => {
                            break;
                        }
                        _ => {}
                    }
                }
            }
        }
        let _ = app.emit(&close_event, reason);
    });

    Ok(SshConnectResponse {
        status: "connected".to_string(),
        fingerprint: Some(key_outcome.fingerprint),
        key_type: Some(key_outcome.key_type),
        message: "SSH 会话已连接".to_string(),
    })
}

pub async fn exec_once(state: &AppState, server_id: &str, command: &str) -> Result<String, String> {
    let (maybe_session, _) = establish_handle(state, server_id, true).await?;
    let session = maybe_session.ok_or_else(|| "SSH 未连接".to_string())?;
    let mut channel = session
        .channel_open_session()
        .await
        .map_err(|e| e.to_string())?;
    channel.exec(true, command).await.map_err(|e| e.to_string())?;
    let mut output = Vec::new();
    while let Some(msg) = channel.wait().await {
        match msg {
            ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                output.extend_from_slice(&data);
            }
            ChannelMsg::Eof | ChannelMsg::Close => break,
            _ => {}
        }
    }
    let _ = session.disconnect(Disconnect::ByApplication, "", "").await;
    Ok(String::from_utf8_lossy(&output).to_string())
}

pub async fn get_server_stats(state: &AppState, server_id: &str) -> Result<RemoteServerStats, String> {
    let cmd = "echo \"HOST=$(hostname)\"; echo \"CORES=$(nproc 2>/dev/null || echo 1)\"; echo \"LOAD=$(cut -d' ' -f1-3 /proc/loadavg 2>/dev/null)\"; echo \"UP=$(uptime -p 2>/dev/null || uptime)\"; free -m | awk 'NR==2{printf \"MEM=%s,%s\\n\", $3, $2}'; df -h / | awk 'NR==2{printf \"DISK=%s,%s,%s\\n\", $3, $2, $5}'";
    let out = exec_once(state, server_id, cmd).await?;
    let mut stats = RemoteServerStats {
        hostname: String::new(),
        uptime: String::new(),
        load_avg: String::new(),
        mem_used_mb: 0,
        mem_total_mb: 0,
        mem_percent: 0.0,
        disk_used: String::new(),
        disk_total: String::new(),
        disk_percent: String::new(),
        cpu_cores: 1,
    };
    for line in out.lines() {
        let l = line.trim();
        if let Some(v) = l.strip_prefix("HOST=") {
            stats.hostname = v.to_string();
        } else if let Some(v) = l.strip_prefix("CORES=") {
            stats.cpu_cores = v.parse().unwrap_or(1);
        } else if let Some(v) = l.strip_prefix("LOAD=") {
            stats.load_avg = v.to_string();
        } else if let Some(v) = l.strip_prefix("UP=") {
            stats.uptime = v.to_string();
        } else if let Some(v) = l.strip_prefix("MEM=") {
            let mut it = v.split(',');
            stats.mem_used_mb = it.next().and_then(|x| x.parse().ok()).unwrap_or(0);
            stats.mem_total_mb = it.next().and_then(|x| x.parse().ok()).unwrap_or(0);
            if stats.mem_total_mb > 0 {
                stats.mem_percent = (stats.mem_used_mb as f64 / stats.mem_total_mb as f64) * 100.0;
            }
        } else if let Some(v) = l.strip_prefix("DISK=") {
            let mut it = v.split(',');
            stats.disk_used = it.next().unwrap_or("").to_string();
            stats.disk_total = it.next().unwrap_or("").to_string();
            stats.disk_percent = it.next().unwrap_or("").to_string();
        }
    }
    Ok(stats)
}

async fn open_sftp(state: &AppState, server_id: &str) -> Result<(Handle<ClientHandler>, SftpSession), String> {
    let (maybe_session, _) = establish_handle(state, server_id, true).await?;
    let session = maybe_session.ok_or_else(|| "SSH 主机未确认或连接失败".to_string())?;
    let channel = session
        .channel_open_session()
        .await
        .map_err(|e| e.to_string())?;
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|e| format!("开启 SFTP 子系统失败: {e}"))?;
    let sftp = SftpSession::new(channel.into_stream())
        .await
        .map_err(|e| format!("初始化 SFTP 失败: {e}"))?;
    Ok((session, sftp))
}

pub async fn sftp_list_dir(state: &AppState, server_id: &str, path: &str) -> Result<Vec<SftpEntry>, String> {
    let (session, sftp) = open_sftp(state, server_id).await?;
    let entries = sftp
        .read_dir(path)
        .await
        .map_err(|e| format!("读取远端目录失败: {e}"))?;
    let mut list = Vec::new();
    for entry in entries {
        let name = entry.file_name();
        if name == "." || name == ".." {
            continue;
        }
        let meta = entry.metadata();
        let full = if path == "/" {
            format!("/{name}")
        } else {
            format!("{}/{}", path.trim_end_matches('/'), name)
        };
        let modified_at = meta
            .mtime
            .and_then(|ts| chrono::DateTime::from_timestamp(ts as i64, 0))
            .map(|dt| dt.format("%Y-%m-%d %H:%M").to_string())
            .unwrap_or_default();
        let perm = meta
            .permissions
            .map(|p| format!("{:o}", p & 0o777))
            .unwrap_or_default();
        list.push(SftpEntry {
            name,
            path: full,
            is_dir: meta.is_dir(),
            size: meta.size.unwrap_or(0),
            modified_at,
            permissions: perm,
        });
    }
    list.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    let _ = sftp.close().await;
    let _ = session.disconnect(Disconnect::ByApplication, "", "").await;
    Ok(list)
}

pub async fn sftp_read_text(state: &AppState, server_id: &str, path: &str) -> Result<String, String> {
    let (session, sftp) = open_sftp(state, server_id).await?;
    let meta = sftp.metadata(path).await.map_err(|e| e.to_string())?;
    if meta.size.unwrap_or(0) > 2 * 1024 * 1024 {
        return Err("文件超过 2 MB，请使用「下载」查看".to_string());
    }
    let mut remote = sftp.open(path).await.map_err(|e| e.to_string())?;
    let mut buf = Vec::new();
    remote.read_to_end(&mut buf).await.map_err(|e| e.to_string())?;
    let _ = sftp.close().await;
    let _ = session.disconnect(Disconnect::ByApplication, "", "").await;
    Ok(String::from_utf8_lossy(&buf).to_string())
}

pub async fn sftp_write_text(state: &AppState, server_id: &str, path: &str, content: &str) -> Result<(), String> {
    let (session, sftp) = open_sftp(state, server_id).await?;
    let mut remote = sftp.create(path).await.map_err(|e| e.to_string())?;
    remote.write_all(content.as_bytes()).await.map_err(|e| e.to_string())?;
    let _ = remote.shutdown().await;
    let _ = sftp.close().await;
    let _ = session.disconnect(Disconnect::ByApplication, "", "").await;
    Ok(())
}

pub async fn sftp_mkdir(state: &AppState, server_id: &str, path: &str) -> Result<(), String> {
    let (session, sftp) = open_sftp(state, server_id).await?;
    sftp.create_dir(path).await.map_err(|e| e.to_string())?;
    let _ = sftp.close().await;
    let _ = session.disconnect(Disconnect::ByApplication, "", "").await;
    Ok(())
}

pub async fn sftp_remove(state: &AppState, server_id: &str, path: &str, is_dir: bool) -> Result<(), String> {
    let (session, sftp) = open_sftp(state, server_id).await?;
    if is_dir {
        sftp.remove_dir(path).await.map_err(|e| e.to_string())?;
    } else {
        sftp.remove_file(path).await.map_err(|e| e.to_string())?;
    }
    let _ = sftp.close().await;
    let _ = session.disconnect(Disconnect::ByApplication, "", "").await;
    Ok(())
}

pub async fn sftp_rename(state: &AppState, server_id: &str, from_path: &str, to_path: &str) -> Result<(), String> {
    let (session, sftp) = open_sftp(state, server_id).await?;
    sftp.rename(from_path, to_path).await.map_err(|e| e.to_string())?;
    let _ = sftp.close().await;
    let _ = session.disconnect(Disconnect::ByApplication, "", "").await;
    Ok(())
}

pub async fn sftp_upload(state: &AppState, server_id: &str, local_path: &str, remote_path: &str) -> Result<(), String> {
    let (session, sftp) = open_sftp(state, server_id).await?;
    let mut local = tokio::fs::File::open(local_path).await.map_err(|e| e.to_string())?;
    let mut remote = sftp.create(remote_path).await.map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = local.read(&mut buf).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        remote.write_all(&buf[..n]).await.map_err(|e| e.to_string())?;
    }
    let _ = remote.shutdown().await;
    let _ = sftp.close().await;
    let _ = session.disconnect(Disconnect::ByApplication, "", "").await;
    Ok(())
}

pub async fn sftp_download(state: &AppState, server_id: &str, remote_path: &str, local_path: &str) -> Result<(), String> {
    let (session, sftp) = open_sftp(state, server_id).await?;
    let mut remote = sftp.open(remote_path).await.map_err(|e| e.to_string())?;
    let mut local = tokio::fs::File::create(local_path).await.map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = remote.read(&mut buf).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        local.write_all(&buf[..n]).await.map_err(|e| e.to_string())?;
    }
    let _ = local.flush().await;
    let _ = sftp.close().await;
    let _ = session.disconnect(Disconnect::ByApplication, "", "").await;
    Ok(())
}
