use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use russh::client::{self, Handle, KeyboardInteractiveAuthResponse};
use russh::keys::{load_secret_key, PublicKey};
use tokio::io::copy_bidirectional;
use tokio::net::TcpListener;
use tokio::sync::oneshot;

use crate::security;
use crate::storage::DbConnectionDto;

struct PermissiveTunnelHandler;

impl client::Handler for PermissiveTunnelHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        _server_public_key: &PublicKey,
    ) -> Result<bool, Self::Error> {
        Ok(true)
    }
}

pub struct ActiveTunnel {
    pub local_port: u16,
    pub target_host: String,
    pub target_port: u16,
    pub ssh_server_id: String,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

impl Drop for ActiveTunnel {
    fn drop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
    }
}

#[derive(Default)]
pub struct TunnelManager {
    tunnels: Mutex<HashMap<String, ActiveTunnel>>,
}

impl TunnelManager {
    pub fn close_for_conn(&self, conn_id: &str) {
        if let Ok(mut map) = self.tunnels.lock() {
            map.remove(conn_id);
        }
    }

    pub fn close_all(&self) {
        if let Ok(mut map) = self.tunnels.lock() {
            map.clear();
        }
    }

    pub fn get_existing(&self, conn_id: &str, ssh_server_id: &str, target_host: &str, target_port: u16) -> Option<u16> {
        let map = self.tunnels.lock().ok()?;
        let t = map.get(conn_id)?;
        if t.ssh_server_id == ssh_server_id && t.target_host == target_host && t.target_port == target_port {
            Some(t.local_port)
        } else {
            None
        }
    }

    fn insert(&self, conn_id: String, tunnel: ActiveTunnel) {
        if let Ok(mut map) = self.tunnels.lock() {
            map.insert(conn_id, tunnel);
        }
    }
}

pub struct SshHopCred {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_type: String,
    pub key_path: String,
    pub password: String,
    pub jump_server_id: String,
}

fn load_hop(db_path: &str, server_id: &str) -> Result<SshHopCred, String> {
    let conn = rusqlite::Connection::open(db_path).map_err(|e| format!("打开本地库失败: {e}"))?;
    let (host, port, username, auth_type, key_path, cred_ref, jump_id): (String, i64, String, String, String, String, String) = conn
        .query_row(
            "SELECT host, port, username, auth_type, key_path, credential_ref, COALESCE(jump_server_id, '') FROM server_profile WHERE id = ?1",
            rusqlite::params![server_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
        )
        .map_err(|_| format!("未找到 SSH 服务器配置: {server_id}"))?;
    let password = security::load_secret(&cred_ref).unwrap_or_default();
    Ok(SshHopCred {
        host,
        port: port as u16,
        username,
        auth_type,
        key_path,
        password,
        jump_server_id: jump_id,
    })
}

async fn authenticate_handle(handle: &mut Handle<PermissiveTunnelHandler>, cred: &SshHopCred) -> Result<(), String> {
    if cred.auth_type == "key" && !cred.key_path.trim().is_empty() {
        let pass = if cred.password.is_empty() { None } else { Some(cred.password.as_str()) };
        let key = load_secret_key(&cred.key_path, pass).map_err(|e| format!("加载私钥失败: {e}"))?;
        let key_alg = handle.best_supported_rsa_hash().await.ok().flatten().flatten();
        let res = handle
            .authenticate_publickey(&cred.username, russh::keys::PrivateKeyWithHashAlg::new(Arc::new(key), key_alg))
            .await
            .map_err(|e| format!("SSH 公钥认证失败: {e}"))?;
        if res.success() {
            return Ok(());
        }
        return Err("SSH 公钥认证被拒绝".to_string());
    }

    let res = handle
        .authenticate_password(&cred.username, &cred.password)
        .await
        .map_err(|e| format!("SSH 密码认证失败: {e}"))?;
    if res.success() {
        return Ok(());
    }

    let mut ki = handle
        .authenticate_keyboard_interactive_start(&cred.username, None)
        .await
        .map_err(|e| format!("SSH 交互认证启动失败: {e}"))?;
    for _ in 0..4 {
        match ki {
            KeyboardInteractiveAuthResponse::Success => return Ok(()),
            KeyboardInteractiveAuthResponse::Failure { .. } => break,
            KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                let answers: Vec<String> = prompts.iter().map(|_| cred.password.clone()).collect();
                ki = handle
                    .authenticate_keyboard_interactive_respond(answers)
                    .await
                    .map_err(|e| format!("SSH 交互认证响应失败: {e}"))?;
            }
        }
    }
    Err("SSH 隧道身份认证失败".to_string())
}

async fn connect_ssh_hop(db_path: &str, server_id: &str, depth: u8) -> Result<Handle<PermissiveTunnelHandler>, String> {
    if depth > 3 {
        return Err("跳板机嵌套层数超过上限（最多 3 层）".to_string());
    }
    let cred = load_hop(db_path, server_id)?;
    let cfg = Arc::new(client::Config {
        inactivity_timeout: Some(Duration::from_secs(600)),
        keepalive_interval: Some(Duration::from_secs(20)),
        ..Default::default()
    });

    let mut handle = if !cred.jump_server_id.trim().is_empty() && cred.jump_server_id != server_id {
        let jump_handle = Box::pin(connect_ssh_hop(db_path, &cred.jump_server_id, depth + 1)).await?;
        let chan = jump_handle
            .channel_open_direct_tcpip(&cred.host, cred.port as u32, "127.0.0.1", 0)
            .await
            .map_err(|e| format!("通过跳板机连接 {}:{} 失败: {e}", cred.host, cred.port))?;
        let stream = chan.into_stream();
        tokio::time::timeout(
            Duration::from_secs(12),
            client::connect_stream(cfg, stream, PermissiveTunnelHandler),
        )
        .await
        .map_err(|_| "经跳板机建立 SSH 连接超时".to_string())?
        .map_err(|e| format!("经跳板机 SSH 握手失败: {e}"))?
    } else {
        tokio::time::timeout(
            Duration::from_secs(12),
            client::connect(cfg, (cred.host.as_str(), cred.port), PermissiveTunnelHandler),
        )
        .await
        .map_err(|_| format!("连接 SSH 跳板机 {}:{} 超时", cred.host, cred.port))?
        .map_err(|e| format!("连接 SSH 跳板机 {}:{} 失败: {e}", cred.host, cred.port))?
    };

    authenticate_handle(&mut handle, &cred).await?;
    Ok(handle)
}

/// Resolves the effective `(host, port)` to connect to for a DB connection.
/// If `conn.ssh_server_id` is configured, opens or reuses a local SSH port-forward tunnel
/// (`127.0.0.1:<ephemeral>`) pointing to `conn.host:conn.port` via `russh`.
pub async fn ensure_db_tunnel(
    db_path: &str,
    manager: &TunnelManager,
    conn: &DbConnectionDto,
) -> Result<(String, u16), String> {
    if conn.ssh_server_id.trim().is_empty() || conn.db_type == "sqlite" {
        return Ok((conn.host.clone(), conn.port));
    }

    let target_host = if conn.host.trim().is_empty() { "127.0.0.1" } else { conn.host.trim() };
    let target_port = if conn.port == 0 {
        match conn.db_type.as_str() {
            "postgres" => 5432,
            "sqlserver" => 1433,
            "clickhouse" => 8123,
            "redis" => 6379,
            "mongodb" => 27017,
            "kafka" => 9092,
            "mqtt" => 1883,
            _ => 3306,
        }
    } else {
        conn.port
    };

    if let Some(existing_port) = manager.get_existing(&conn.id, &conn.ssh_server_id, target_host, target_port) {
        return Ok(("127.0.0.1".to_string(), existing_port));
    }

    let ssh_handle = Arc::new(connect_ssh_hop(db_path, &conn.ssh_server_id, 0).await?);
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("绑定本地隧道端口失败: {e}"))?;
    let local_port = listener
        .local_addr()
        .map_err(|e| format!("获取本地隧道端口失败: {e}"))?
        .port();

    let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();
    let remote_host = target_host.to_string();
    let ssh_clone = ssh_handle.clone();

    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = &mut shutdown_rx => break,
                accepted = listener.accept() => {
                    let Ok((mut inbound, _)) = accepted else { break };
                    let h = ssh_clone.clone();
                    let rh = remote_host.clone();
                    tokio::spawn(async move {
                        if let Ok(chan) = h.channel_open_direct_tcpip(&rh, target_port as u32, "127.0.0.1", 0).await {
                            let mut stream = chan.into_stream();
                            let _ = copy_bidirectional(&mut inbound, &mut stream).await;
                        }
                    });
                }
            }
        }
    });

    manager.insert(
        conn.id.clone(),
        ActiveTunnel {
            local_port,
            target_host: target_host.to_string(),
            target_port,
            ssh_server_id: conn.ssh_server_id.clone(),
            shutdown_tx: Some(shutdown_tx),
        },
    );

    Ok(("127.0.0.1".to_string(), local_port))
}
