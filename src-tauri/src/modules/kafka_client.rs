use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

use chrono::Utc;
use rskafka::client::partition::{Compression, OffsetAt, UnknownTopicHandling};
use rskafka::client::{Client, ClientBuilder};
use rskafka::record::Record;
use rustls21::client::{ServerCertVerified, ServerCertVerifier};
use rustls21::{Certificate, ClientConfig, Error as RustlsError, RootCertStore, ServerName};
use serde::Serialize;

use crate::storage::{DbConnectionDto, SaveDbConnectionInput};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KafkaTopicInfo {
    pub name: String,
    pub partitions: Vec<i32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KafkaPartitionInfo {
    pub partition: i32,
    pub earliest_offset: i64,
    pub latest_offset: i64,
    pub message_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KafkaMessageRecord {
    pub partition: i32,
    pub offset: i64,
    pub key: String,
    pub value: String,
    pub headers: Vec<(String, String)>,
    pub timestamp: i64,
}

struct NoCertVerifier;

impl ServerCertVerifier for NoCertVerifier {
    fn verify_server_cert(
        &self,
        _end_entity: &Certificate,
        _intermediates: &[Certificate],
        _server_name: &ServerName,
        _scts: &mut dyn Iterator<Item = &[u8]>,
        _ocsp_response: &[u8],
        _now: SystemTime,
    ) -> Result<ServerCertVerified, RustlsError> {
        Ok(ServerCertVerified::assertion())
    }
}

fn build_tls_config(ssl_mode: &str) -> Option<Arc<ClientConfig>> {
    match ssl_mode {
        "require" => {
            let mut roots = RootCertStore::empty();
            roots.add_trust_anchors(webpki_roots25::TLS_SERVER_ROOTS.iter().map(|ta| {
                rustls21::OwnedTrustAnchor::from_subject_spki_name_constraints(
                    ta.subject,
                    ta.spki,
                    ta.name_constraints,
                )
            }));
            let cfg = ClientConfig::builder()
                .with_safe_defaults()
                .with_root_certificates(roots)
                .with_no_client_auth();
            Some(Arc::new(cfg))
        }
        "insecure" => {
            let cfg = ClientConfig::builder()
                .with_safe_defaults()
                .with_custom_certificate_verifier(Arc::new(NoCertVerifier))
                .with_no_client_auth();
            Some(Arc::new(cfg))
        }
        _ => None,
    }
}

fn parse_brokers(host: &str, port: u16) -> Vec<String> {
    let default_port = if port == 0 { 9092 } else { port };
    let brokers: Vec<String> = host
        .split(',')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|b| {
            if b.contains(':') {
                b.to_string()
            } else {
                format!("{b}:{default_port}")
            }
        })
        .collect();
    if brokers.is_empty() {
        vec![format!("127.0.0.1:{default_port}")]
    } else {
        brokers
    }
}

async fn connect_raw(host: &str, port: u16, ssl_mode: &str) -> Result<Client, String> {
    let brokers = parse_brokers(host, port);
    let mut builder = ClientBuilder::new(brokers);
    if let Some(tls_cfg) = build_tls_config(ssl_mode) {
        builder = builder.tls_config(tls_cfg);
    }
    tokio::time::timeout(Duration::from_secs(10), builder.build())
        .await
        .map_err(|_| "Kafka 连接超时（10 秒）".to_string())?
        .map_err(|e| format!("Kafka 连接失败: {e}"))
}

async fn connect_dto(conn: &DbConnectionDto) -> Result<Client, String> {
    connect_raw(&conn.host, conn.port, &conn.ssl_mode).await
}

pub async fn test_connection_raw(input: &SaveDbConnectionInput) -> Result<String, String> {
    let started = Instant::now();
    let client = connect_raw(&input.host, input.port, &input.ssl_mode).await?;
    let topics = client
        .list_topics()
        .await
        .map_err(|e| format!("Kafka 获取元数据失败: {e}"))?;
    let tls_tag = match input.ssl_mode.as_str() {
        "require" => " [TLS]",
        "insecure" => " [TLS·跳过校验]",
        _ => "",
    };
    Ok(format!(
        "Kafka{tls_tag} 连接成功！共发现 {} 个 Topic（{} ms）",
        topics.len(),
        started.elapsed().as_millis()
    ))
}

pub async fn list_topics(conn: &DbConnectionDto) -> Result<Vec<KafkaTopicInfo>, String> {
    let client = connect_dto(conn).await?;
    let mut topics = client
        .list_topics()
        .await
        .map_err(|e| format!("获取 Topic 列表失败: {e}"))?;
    topics.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(topics
        .into_iter()
        .map(|t| {
            let mut partitions: Vec<i32> = t.partitions.into_iter().collect();
            partitions.sort();
            KafkaTopicInfo {
                name: t.name,
                partitions,
            }
        })
        .collect())
}

pub async fn topic_partitions(conn: &DbConnectionDto, topic: &str) -> Result<Vec<KafkaPartitionInfo>, String> {
    let client = connect_dto(conn).await?;
    let topics = client
        .list_topics()
        .await
        .map_err(|e| format!("获取元数据失败: {e}"))?;
    let target = topics
        .into_iter()
        .find(|t| t.name == topic)
        .ok_or_else(|| format!("Topic 不存在: {topic}"))?;
    let mut pids: Vec<i32> = target.partitions.into_iter().collect();
    pids.sort();
    let mut out = Vec::with_capacity(pids.len());
    for pid in pids {
        let pclient = client
            .partition_client(topic.to_string(), pid, UnknownTopicHandling::Error)
            .await
            .map_err(|e| format!("连接分区 {pid} 失败: {e}"))?;
        let earliest = pclient.get_offset(OffsetAt::Earliest).await.unwrap_or(0);
        let latest = pclient.get_offset(OffsetAt::Latest).await.unwrap_or(0);
        out.push(KafkaPartitionInfo {
            partition: pid,
            earliest_offset: earliest,
            latest_offset: latest,
            message_count: (latest - earliest).max(0),
        });
    }
    Ok(out)
}

pub async fn fetch_messages(
    conn: &DbConnectionDto,
    topic: &str,
    partition: i32,
    offset_mode: &str,
    start_offset: i64,
    limit: usize,
) -> Result<Vec<KafkaMessageRecord>, String> {
    let client = connect_dto(conn).await?;
    let pclient = client
        .partition_client(topic.to_string(), partition, UnknownTopicHandling::Error)
        .await
        .map_err(|e| format!("打开分区失败: {e}"))?;
    let earliest = pclient.get_offset(OffsetAt::Earliest).await.unwrap_or(0);
    let latest = pclient.get_offset(OffsetAt::Latest).await.unwrap_or(0);
    let cap = limit.clamp(1, 200);
    if latest <= earliest {
        return Ok(vec![]);
    }
    let from = match offset_mode {
        "earliest" => earliest,
        "offset" => start_offset.clamp(earliest, latest.saturating_sub(1)),
        _ => (latest - cap as i64).max(earliest),
    };
    let (records, _hw) = pclient
        .fetch_records(from, 1..4_000_000, 1500)
        .await
        .map_err(|e| format!("拉取消息失败: {e}"))?;
    let out = records
        .into_iter()
        .take(cap)
        .map(|ro| KafkaMessageRecord {
            partition,
            offset: ro.offset,
            key: ro
                .record
                .key
                .map(|b| String::from_utf8_lossy(&b).to_string())
                .unwrap_or_default(),
            value: ro
                .record
                .value
                .map(|b| String::from_utf8_lossy(&b).to_string())
                .unwrap_or_default(),
            headers: ro
                .record
                .headers
                .into_iter()
                .map(|(k, v)| (k, String::from_utf8_lossy(&v).to_string()))
                .collect(),
            timestamp: ro.record.timestamp.timestamp_millis(),
        })
        .collect();
    Ok(out)
}

pub async fn produce_message(
    conn: &DbConnectionDto,
    topic: &str,
    partition: i32,
    key: &str,
    value: &str,
    headers: Vec<(String, String)>,
) -> Result<i64, String> {
    if conn.read_only {
        return Err("只读连接不允许发送 Kafka 消息".to_string());
    }
    let client = connect_dto(conn).await?;
    let pclient = client
        .partition_client(topic.to_string(), partition, UnknownTopicHandling::Error)
        .await
        .map_err(|e| format!("打开分区失败: {e}"))?;
    let hdr_map: BTreeMap<String, Vec<u8>> = headers
        .into_iter()
        .filter(|(k, _)| !k.trim().is_empty())
        .map(|(k, v)| (k.trim().to_string(), v.into_bytes()))
        .collect();
    let rec = Record {
        key: if key.is_empty() { None } else { Some(key.as_bytes().to_vec()) },
        value: Some(value.as_bytes().to_vec()),
        headers: hdr_map,
        timestamp: Utc::now(),
    };
    let offsets = pclient
        .produce(vec![rec], Compression::NoCompression)
        .await
        .map_err(|e| format!("发送消息失败: {e}"))?;
    Ok(offsets.first().copied().unwrap_or(0))
}

pub async fn create_topic(
    conn: &DbConnectionDto,
    name: &str,
    partitions: i32,
    replication_factor: i16,
) -> Result<(), String> {
    if conn.read_only {
        return Err("只读连接不允许创建 Kafka Topic".to_string());
    }
    let client = connect_dto(conn).await?;
    let ctrl = client
        .controller_client()
        .map_err(|e| format!("获取 Controller 客户端失败: {e}"))?;
    ctrl.create_topic(name.trim(), partitions.max(1), replication_factor.max(1), 5000)
        .await
        .map_err(|e| format!("创建 Topic 失败: {e}"))
}

pub async fn delete_topic(conn: &DbConnectionDto, name: &str) -> Result<(), String> {
    if conn.read_only {
        return Err("只读连接不允许删除 Kafka Topic".to_string());
    }
    let client = connect_dto(conn).await?;
    let ctrl = client
        .controller_client()
        .map_err(|e| format!("获取 Controller 客户端失败: {e}"))?;
    ctrl.delete_topic(name.trim(), 5000)
        .await
        .map_err(|e| format!("删除 Topic 失败: {e}"))
}
