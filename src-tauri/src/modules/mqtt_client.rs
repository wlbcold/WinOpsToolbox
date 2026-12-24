use std::time::{Duration, Instant};

use rumqttc::{AsyncClient, Event, MqttOptions, Packet, QoS, Transport};
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

use crate::core::{AppState, MqttSessionHandle};
use crate::security;
use crate::storage::{DbConnectionDto, SaveDbConnectionInput};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MqttMessageEvent {
    pub topic: String,
    pub payload: String,
    pub payload_hex: String,
    pub qos: u8,
    pub retain: bool,
    pub size: usize,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MqttStatusEvent {
    pub status: String, // "connected" | "disconnected" | "error"
    pub message: String,
}

fn to_qos(q: u8) -> QoS {
    match q {
        1 => QoS::AtLeastOnce,
        2 => QoS::ExactlyOnce,
        _ => QoS::AtMostOnce,
    }
}

fn build_options(
    host: &str,
    port: u16,
    username: &str,
    password: &str,
    client_id: &str,
    ssl_mode: &str,
    keep_alive_secs: u64,
) -> MqttOptions {
    let cid = if client_id.trim().is_empty() {
        format!("winops-{}", &uuid::Uuid::new_v4().to_string()[..8])
    } else {
        client_id.trim().to_string()
    };
    let p = if port == 0 {
        if ssl_mode == "require" { 8883 } else { 1883 }
    } else {
        port
    };
    let mut opts = MqttOptions::new(cid, host.trim(), p);
    opts.set_keep_alive(Duration::from_secs(keep_alive_secs.clamp(10, 300)));
    opts.set_clean_session(true);
    if !username.trim().is_empty() {
        opts.set_credentials(username.trim(), password);
    }
    if ssl_mode == "require" || p == 8883 {
        opts.set_transport(Transport::tls_with_default_config());
    }
    opts
}

pub async fn test_connection_raw(input: &SaveDbConnectionInput) -> Result<String, String> {
    let pw = if input.password.as_deref().unwrap_or("").is_empty() {
        input
            .id
            .as_deref()
            .and_then(|id| security::load_secret(&format!("db:{id}")))
            .unwrap_or_default()
    } else {
        input.password.clone().unwrap_or_default()
    };
    let opts = build_options(
        &input.host,
        input.port,
        &input.username,
        &pw,
        &input.database_name,
        &input.ssl_mode,
        30,
    );
    let started = Instant::now();
    let (client, mut eventloop) = AsyncClient::new(opts, 16);
    let res = tokio::time::timeout(Duration::from_secs(8), async {
        loop {
            match eventloop.poll().await {
                Ok(Event::Incoming(Packet::ConnAck(ack))) => {
                    let _ = client.disconnect().await;
                    if ack.code == rumqttc::ConnectReturnCode::Success {
                        return Ok(format!(
                            "MQTT Broker 连接成功！（{} ms）",
                            started.elapsed().as_millis()
                        ));
                    }
                    return Err(format!("MQTT 拒绝连接：{:?}", ack.code));
                }
                Ok(_) => continue,
                Err(e) => return Err(format!("MQTT 连接失败: {e}")),
            }
        }
    })
    .await
    .map_err(|_| "MQTT 连接超时（8 秒）".to_string())?;
    res
}

pub async fn connect(
    app: AppHandle,
    state: &AppState,
    conn: &DbConnectionDto,
    client_id: Option<String>,
) -> Result<(), String> {
    // Disconnect any previous session for this connection id
    disconnect(state, &conn.id).await;

    let pw = security::load_secret(&format!("db:{}", conn.id)).unwrap_or_default();
    let cid = client_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| conn.database_name.clone());
    let opts = build_options(&conn.host, conn.port, &conn.username, &pw, &cid, &conn.ssl_mode, 30);
    let (client, mut eventloop) = AsyncClient::new(opts, 64);
    let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();

    state.mqtt_sessions.lock().unwrap().insert(
        conn.id.clone(),
        MqttSessionHandle {
            client: client.clone(),
            shutdown_tx: Some(shutdown_tx),
        },
    );

    let msg_ev = format!("mqtt-msg:{}", conn.id);
    let status_ev = format!("mqtt-status:{}", conn.id);
    let cid_key = conn.id.clone();

    tokio::spawn(async move {
        let mut connected_once = false;
        loop {
            tokio::select! {
                _ = &mut shutdown_rx => {
                    let _ = client.disconnect().await;
                    let _ = app.emit(&status_ev, MqttStatusEvent {
                        status: "disconnected".to_string(),
                        message: "已主动断开连接".to_string(),
                    });
                    break;
                }
                ev = eventloop.poll() => {
                    match ev {
                        Ok(Event::Incoming(Packet::ConnAck(ack))) => {
                            if ack.code == rumqttc::ConnectReturnCode::Success {
                                connected_once = true;
                                let _ = app.emit(&status_ev, MqttStatusEvent {
                                    status: "connected".to_string(),
                                    message: "已连接 MQTT Broker".to_string(),
                                });
                            } else {
                                let _ = app.emit(&status_ev, MqttStatusEvent {
                                    status: "error".to_string(),
                                    message: format!("拒绝连接: {:?}", ack.code),
                                });
                                break;
                            }
                        }
                        Ok(Event::Incoming(Packet::Publish(p))) => {
                            let payload = String::from_utf8_lossy(&p.payload).to_string();
                            let payload_hex = p.payload
                                .iter()
                                .take(512)
                                .map(|b| format!("{b:02X}"))
                                .collect::<Vec<_>>()
                                .join(" ");
                            let _ = app.emit(&msg_ev, MqttMessageEvent {
                                topic: p.topic,
                                payload,
                                payload_hex,
                                qos: p.qos as u8,
                                retain: p.retain,
                                size: p.payload.len(),
                                timestamp: chrono::Utc::now().timestamp_millis(),
                            });
                        }
                        Ok(_) => {}
                        Err(e) => {
                            let _ = app.emit(&status_ev, MqttStatusEvent {
                                status: "error".to_string(),
                                message: format!("连接中断: {e}"),
                            });
                            if !connected_once {
                                break;
                            }
                            tokio::time::sleep(Duration::from_secs(2)).await;
                        }
                    }
                }
            }
        }
        let _ = cid_key;
    });

    Ok(())
}

pub async fn disconnect(state: &AppState, conn_id: &str) {
    let handle = state.mqtt_sessions.lock().ok().and_then(|mut m| m.remove(conn_id));
    if let Some(mut h) = handle {
        if let Some(tx) = h.shutdown_tx.take() {
            let _ = tx.send(());
        }
        let _ = h.client.disconnect().await;
    }
}

pub async fn subscribe(state: &AppState, conn_id: &str, topic: &str, qos: u8) -> Result<(), String> {
    let client = state
        .mqtt_sessions
        .lock()
        .map_err(|_| "锁异常".to_string())?
        .get(conn_id)
        .map(|h| h.client.clone())
        .ok_or_else(|| "MQTT 尚未连接，请先点击「连接」".to_string())?;
    client
        .subscribe(topic.trim(), to_qos(qos))
        .await
        .map_err(|e| format!("订阅失败: {e}"))
}

pub async fn unsubscribe(state: &AppState, conn_id: &str, topic: &str) -> Result<(), String> {
    let client = state
        .mqtt_sessions
        .lock()
        .map_err(|_| "锁异常".to_string())?
        .get(conn_id)
        .map(|h| h.client.clone())
        .ok_or_else(|| "MQTT 尚未连接".to_string())?;
    client
        .unsubscribe(topic.trim())
        .await
        .map_err(|e| format!("取消订阅失败: {e}"))
}

pub async fn publish(
    state: &AppState,
    conn: &DbConnectionDto,
    topic: &str,
    payload: &str,
    qos: u8,
    retain: bool,
) -> Result<(), String> {
    if conn.read_only {
        return Err("只读连接不允许发布 MQTT 消息".to_string());
    }
    let client = state
        .mqtt_sessions
        .lock()
        .map_err(|_| "锁异常".to_string())?
        .get(&conn.id)
        .map(|h| h.client.clone())
        .ok_or_else(|| "MQTT 尚未连接，请先点击「连接」".to_string())?;
    client
        .publish(topic.trim(), to_qos(qos), retain, payload.as_bytes().to_vec())
        .await
        .map_err(|e| format!("发布消息失败: {e}"))
}
