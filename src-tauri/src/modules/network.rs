use std::time::{Duration, Instant};

use regex::Regex;
use serde::Serialize;
use tokio::net::TcpStream;

use crate::core::{decode_cmd_output, hidden_command};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PingResult {
    pub host: String,
    pub sent: u32,
    pub received: u32,
    pub lost_percent: f64,
    pub min_ms: Option<f64>,
    pub avg_ms: Option<f64>,
    pub max_ms: Option<f64>,
    pub raw_output: String,
    pub success: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsRecord {
    pub record_type: String,
    pub name: String,
    pub value: String,
    pub ttl: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TcpCheckResult {
    pub host: String,
    pub port: u16,
    pub reachable: bool,
    pub latency_ms: Option<u64>,
    pub error: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpProbeResult {
    pub url: String,
    pub status_code: Option<u16>,
    pub status_text: String,
    pub latency_ms: u64,
    pub content_length: Option<u64>,
    pub headers: Vec<(String, String)>,
    pub body_preview: String,
    pub error: String,
}

fn validate_host(host: &str) -> Result<&str, String> {
    let trimmed = host.trim();
    if trimmed.is_empty()
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':'))
    {
        return Err("主机名或 IP 格式不合法".to_string());
    }
    Ok(trimmed)
}

pub async fn run_ping(host: String, count: u32) -> Result<PingResult, String> {
    let target = validate_host(&host)?.to_string();
    let cnt = count.clamp(1, 10);
    tokio::task::spawn_blocking(move || {
        let out = hidden_command("ping")
            .args(["-n", &cnt.to_string(), &target])
            .output()
            .map_err(|e| format!("执行 ping 失败: {e}"))?;
        let raw = decode_cmd_output(&out.stdout);
        let re_time = Regex::new(r"(?:time|时间)[=<]\s*(\d+)\s*ms").unwrap();
        let times: Vec<f64> = re_time
            .captures_iter(&raw)
            .filter_map(|c| c.get(1)?.as_str().parse::<f64>().ok())
            .collect();
        let received = times.len() as u32;
        let lost_percent = if cnt > 0 {
            ((cnt.saturating_sub(received)) as f64 / cnt as f64) * 100.0
        } else {
            100.0
        };
        let min_ms = times.iter().cloned().reduce(f64::min);
        let max_ms = times.iter().cloned().reduce(f64::max);
        let avg_ms = if !times.is_empty() {
            Some((times.iter().sum::<f64>() / times.len() as f64 * 10.0).round() / 10.0)
        } else {
            None
        };
        Ok(PingResult {
            host: target,
            sent: cnt,
            received,
            lost_percent,
            min_ms,
            avg_ms,
            max_ms,
            raw_output: raw,
            success: received > 0,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn run_dns_lookup(
    domain: String,
    record_type: String,
    server: Option<String>,
) -> Result<Vec<DnsRecord>, String> {
    let target = validate_host(&domain)?.to_string();
    let rtype = match record_type.to_uppercase().as_str() {
        "A" | "AAAA" | "CNAME" | "MX" | "TXT" | "NS" => record_type.to_uppercase(),
        _ => "A".to_string(),
    };
    let dns_srv = server
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    tokio::task::spawn_blocking(move || {
        let mut cmd = hidden_command("nslookup");
        cmd.arg(format!("-type={rtype}")).arg(&target);
        if let Some(srv) = &dns_srv {
            let valid = validate_host(srv)?;
            cmd.arg(valid);
        }
        let out = cmd.output().map_err(|e| format!("执行 nslookup 失败: {e}"))?;
        let text = format!(
            "{}\n{}",
            decode_cmd_output(&out.stdout),
            decode_cmd_output(&out.stderr)
        );
        let mut records = Vec::new();
        for line in text.lines() {
            let l = line.trim();
            if l.starts_with("Address") || l.starts_with("地址") {
                if let Some(val) = l.split(':').nth(1) {
                    let v = val.trim();
                    if !v.is_empty() && !v.contains('#') {
                        records.push(DnsRecord {
                            record_type: rtype.clone(),
                            name: target.clone(),
                            value: v.to_string(),
                            ttl: String::new(),
                        });
                    }
                }
            } else if l.contains("canonical name")
                || l.contains("mail exchanger")
                || l.contains("nameserver")
                || l.contains("text =")
            {
                records.push(DnsRecord {
                    record_type: rtype.clone(),
                    name: target.clone(),
                    value: l.to_string(),
                    ttl: String::new(),
                });
            }
        }
        if records.is_empty() && !text.trim().is_empty() {
            records.push(DnsRecord {
                record_type: rtype,
                name: target,
                value: text.trim().lines().take(5).collect::<Vec<_>>().join(" | "),
                ttl: String::new(),
            });
        }
        Ok(records)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn run_tcp_check(
    host: String,
    ports: Vec<u16>,
    timeout_ms: u64,
) -> Result<Vec<TcpCheckResult>, String> {
    let target = validate_host(&host)?.to_string();
    let dur = Duration::from_millis(timeout_ms.clamp(200, 10_000));
    let mut handles = Vec::new();
    for port in ports.into_iter().take(64) {
        let t = target.clone();
        handles.push(tokio::spawn(async move {
            let started = Instant::now();
            match tokio::time::timeout(dur, TcpStream::connect((t.as_str(), port))).await {
                Ok(Ok(_)) => TcpCheckResult {
                    host: t,
                    port,
                    reachable: true,
                    latency_ms: Some(started.elapsed().as_millis() as u64),
                    error: String::new(),
                },
                Ok(Err(e)) => TcpCheckResult {
                    host: t,
                    port,
                    reachable: false,
                    latency_ms: None,
                    error: e.to_string(),
                },
                Err(_) => TcpCheckResult {
                    host: t,
                    port,
                    reachable: false,
                    latency_ms: None,
                    error: "连接超时".to_string(),
                },
            }
        }));
    }
    let mut results = Vec::new();
    for h in handles {
        if let Ok(r) = h.await {
            results.push(r);
        }
    }
    results.sort_by_key(|r| r.port);
    Ok(results)
}

pub async fn run_traceroute(host: String) -> Result<String, String> {
    let target = validate_host(&host)?.to_string();
    tokio::task::spawn_blocking(move || {
        let out = hidden_command("tracert")
            .args(["-d", "-h", "20", "-w", "1500", &target])
            .output()
            .map_err(|e| format!("执行 tracert 失败: {e}"))?;
        Ok(decode_cmd_output(&out.stdout))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MultipartField {
    pub name: String,
    pub value: String,
    pub is_file: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpFullResponse {
    pub status_code: Option<u16>,
    pub status_text: String,
    pub latency_ms: u64,
    pub size_bytes: usize,
    pub headers: Vec<(String, String)>,
    pub body: String,
    pub error: String,
}

pub async fn run_http_request(
    url: String,
    method: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
    timeout_secs: u64,
    insecure_tls: bool,
    multipart_fields: Vec<MultipartField>,
) -> Result<HttpFullResponse, String> {
    let target = url.trim();
    if target.is_empty() {
        return Err("请求 URL 不能为空".to_string());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs.clamp(2, 120)))
        .danger_accept_invalid_certs(insecure_tls)
        .build()
        .map_err(|e| e.to_string())?;
    let m = reqwest::Method::from_bytes(method.to_uppercase().as_bytes())
        .map_err(|_| format!("不支持的 HTTP 方法: {method}"))?;
    let mut req = client.request(m, target);
    let has_multipart = !multipart_fields.is_empty();
    for (k, v) in headers {
        let key = k.trim();
        if !key.is_empty() && !(has_multipart && key.eq_ignore_ascii_case("content-type")) {
            req = req.header(key, v);
        }
    }
    if has_multipart {
        let mut form = reqwest::multipart::Form::new();
        for f in multipart_fields {
            if f.name.trim().is_empty() {
                continue;
            }
            if f.is_file {
                let bytes = std::fs::read(&f.value)
                    .map_err(|e| format!("读取上传文件失败 {}: {e}", f.value))?;
                let fname = std::path::Path::new(&f.value)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("file.bin")
                    .to_string();
                let part = reqwest::multipart::Part::bytes(bytes).file_name(fname);
                form = form.part(f.name, part);
            } else {
                form = form.text(f.name, f.value);
            }
        }
        req = req.multipart(form);
    } else if let Some(b) = body {
        if !b.is_empty() {
            req = req.body(b);
        }
    }
    let started = Instant::now();
    match req.send().await {
        Ok(resp) => {
            let status = resp.status();
            let resp_headers = resp
                .headers()
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_str().unwrap_or("").to_string()))
                .collect();
            let bytes = resp.bytes().await.unwrap_or_default();
            let size_bytes = bytes.len();
            let text = String::from_utf8_lossy(&bytes).to_string();
            Ok(HttpFullResponse {
                status_code: Some(status.as_u16()),
                status_text: status.canonical_reason().unwrap_or("").to_string(),
                latency_ms: started.elapsed().as_millis() as u64,
                size_bytes,
                headers: resp_headers,
                body: text,
                error: String::new(),
            })
        }
        Err(e) => Ok(HttpFullResponse {
            status_code: None,
            status_text: "ERROR".to_string(),
            latency_ms: started.elapsed().as_millis() as u64,
            size_bytes: 0,
            headers: vec![],
            body: String::new(),
            error: e.to_string(),
        }),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TlsCertInfo {
    pub host: String,
    pub port: u16,
    pub subject: String,
    pub issuer: String,
    pub serial: String,
    pub not_before: String,
    pub not_after: String,
    pub days_remaining: i64,
    pub is_expired: bool,
    pub signature_algorithm: String,
    pub san_names: Vec<String>,
    pub chain_length: usize,
    pub tls_version: String,
}

struct CaptureCertVerifier {
    certs: std::sync::Arc<std::sync::Mutex<Vec<Vec<u8>>>>,
}

impl rustls21::client::ServerCertVerifier for CaptureCertVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &rustls21::Certificate,
        intermediates: &[rustls21::Certificate],
        _server_name: &rustls21::ServerName,
        _scts: &mut dyn Iterator<Item = &[u8]>,
        _ocsp_response: &[u8],
        _now: std::time::SystemTime,
    ) -> Result<rustls21::client::ServerCertVerified, rustls21::Error> {
        if let Ok(mut guard) = self.certs.lock() {
            guard.clear();
            guard.push(end_entity.0.clone());
            for ic in intermediates {
                guard.push(ic.0.clone());
            }
        }
        Ok(rustls21::client::ServerCertVerified::assertion())
    }
}

pub async fn inspect_tls_cert(host: String, port: u16) -> Result<TlsCertInfo, String> {
    use std::sync::{Arc, Mutex};
    use x509_parser::prelude::*;

    let h = host
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .split('/')
        .next()
        .unwrap_or("")
        .to_string();
    let (clean_host, eff_port) = if let Some((a, b)) = h.rsplit_once(':') {
        (a.to_string(), b.parse::<u16>().unwrap_or(if port == 0 { 443 } else { port }))
    } else {
        (h, if port == 0 { 443 } else { port })
    };
    if clean_host.is_empty() {
        return Err("域名或主机不能为空".to_string());
    }

    let captured = Arc::new(Mutex::new(Vec::<Vec<u8>>::new()));
    let cfg = rustls21::ClientConfig::builder()
        .with_safe_defaults()
        .with_custom_certificate_verifier(Arc::new(CaptureCertVerifier {
            certs: captured.clone(),
        }))
        .with_no_client_auth();
    let connector = tokio_rustls24::TlsConnector::from(Arc::new(cfg));
    let tcp = tokio::time::timeout(
        Duration::from_secs(8),
        tokio::net::TcpStream::connect((clean_host.as_str(), eff_port)),
    )
    .await
    .map_err(|_| format!("连接 {clean_host}:{eff_port} 超时"))?
    .map_err(|e| format!("TCP 连接失败: {e}"))?;
    let server_name = rustls21::ServerName::try_from(clean_host.as_str())
        .map_err(|_| format!("无效的主机名/IP: {clean_host}"))?;
    let tls_stream = tokio::time::timeout(Duration::from_secs(8), connector.connect(server_name, tcp))
        .await
        .map_err(|_| "TLS 握手超时".to_string())?
        .map_err(|e| format!("TLS 握手失败: {e}"))?;
    let tls_version = format!("{:?}", tls_stream.get_ref().1.protocol_version().unwrap_or(rustls21::ProtocolVersion::TLSv1_3));

    let certs = captured.lock().map_err(|_| "锁异常".to_string())?.clone();
    let leaf = certs.first().ok_or_else(|| "服务端未返回证书".to_string())?;
    let (_, x509) = parse_x509_certificate(leaf).map_err(|e| format!("解析 X.509 证书失败: {e}"))?;

    let nb = x509.validity().not_before.timestamp();
    let na = x509.validity().not_after.timestamp();
    let now_ts = chrono::Utc::now().timestamp();
    let days_remaining = (na - now_ts) / 86_400;

    let mut san_names = Vec::new();
    if let Ok(Some(san)) = x509.subject_alternative_name() {
        for g in &san.value.general_names {
            match g {
                GeneralName::DNSName(d) => san_names.push(d.to_string()),
                GeneralName::IPAddress(ip) => {
                    if ip.len() == 4 {
                        san_names.push(format!("{}.{}.{}.{}", ip[0], ip[1], ip[2], ip[3]));
                    }
                }
                _ => {}
            }
        }
    }

    let fmt_ts = |ts: i64| {
        chrono::DateTime::<chrono::Utc>::from_timestamp(ts, 0)
            .map(|dt| dt.with_timezone(&chrono::Local).format("%Y-%m-%d %H:%M:%S").to_string())
            .unwrap_or_else(|| ts.to_string())
    };

    Ok(TlsCertInfo {
        host: clean_host,
        port: eff_port,
        subject: x509.subject().to_string(),
        issuer: x509.issuer().to_string(),
        serial: x509.raw_serial_as_string(),
        not_before: fmt_ts(nb),
        not_after: fmt_ts(na),
        days_remaining,
        is_expired: na < now_ts,
        signature_algorithm: x509.signature_algorithm.algorithm.to_id_string(),
        san_names,
        chain_length: certs.len(),
        tls_version,
    })
}

pub async fn run_http_probe(url: String, method: String) -> Result<HttpProbeResult, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;
    let m = reqwest::Method::from_bytes(method.to_uppercase().as_bytes())
        .unwrap_or(reqwest::Method::GET);
    let started = Instant::now();
    match client.request(m, &url).send().await {
        Ok(resp) => {
            let status = resp.status();
            let content_length = resp.content_length();
            let headers = resp
                .headers()
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_str().unwrap_or("").to_string()))
                .collect();
            let body = resp.text().await.unwrap_or_default();
            let preview: String = body.chars().take(4000).collect();
            Ok(HttpProbeResult {
                url,
                status_code: Some(status.as_u16()),
                status_text: status.canonical_reason().unwrap_or("").to_string(),
                latency_ms: started.elapsed().as_millis() as u64,
                content_length,
                headers,
                body_preview: preview,
                error: String::new(),
            })
        }
        Err(e) => Ok(HttpProbeResult {
            url,
            status_code: None,
            status_text: "ERROR".to_string(),
            latency_ms: started.elapsed().as_millis() as u64,
            content_length: None,
            headers: vec![],
            body_preview: String::new(),
            error: e.to_string(),
        }),
    }
}
