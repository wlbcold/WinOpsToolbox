use std::collections::HashMap;
use std::time::{Duration, Instant};

use redis::{AsyncCommands, Value};
use serde::Serialize;

use crate::security;
use crate::storage::{DbConnectionDto, SaveDbConnectionInput};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RedisDbInfo {
    pub index: u32,
    pub key_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RedisKeySummary {
    pub key: String,
    pub key_type: String,
    pub ttl: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RedisKeyDetail {
    pub key: String,
    pub key_type: String,
    pub ttl: i64,
    pub string_value: Option<String>,
    pub hash_entries: Vec<(String, String)>,
    pub list_items: Vec<String>,
    pub set_members: Vec<String>,
    pub zset_members: Vec<(String, f64)>,
}

fn enc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn build_redis_url(
    host: &str,
    port: u16,
    username: &str,
    password: &str,
    db_index: u32,
    ssl_mode: &str,
) -> String {
    let p = if port == 0 { 6379 } else { port };
    let is_tls = ssl_mode == "require" || ssl_mode == "insecure";
    let scheme = if is_tls { "rediss" } else { "redis" };
    let auth = if !username.trim().is_empty() && !password.is_empty() {
        format!("{}:{}@", enc(username.trim()), enc(password))
    } else if !password.is_empty() {
        format!(":{}@", enc(password))
    } else {
        String::new()
    };
    let frag = if ssl_mode == "insecure" { "#insecure" } else { "" };
    format!("{scheme}://{auth}{host}:{p}/{db_index}{frag}")
}

async fn open_conn(conn: &DbConnectionDto, db_index: u32) -> Result<redis::aio::MultiplexedConnection, String> {
    let pw = security::load_secret(&format!("db:{}", conn.id)).unwrap_or_default();
    let url = build_redis_url(&conn.host, conn.port, &conn.username, &pw, db_index, &conn.ssl_mode);
    let client = redis::Client::open(url).map_err(|e| format!("Redis 连接配置无效: {e}"))?;
    tokio::time::timeout(Duration::from_secs(8), client.get_multiplexed_async_connection())
        .await
        .map_err(|_| "Redis 连接超时（8 秒）".to_string())?
        .map_err(|e| format!("Redis 连接失败: {e}"))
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
    let db_idx = input.database_name.trim().parse::<u32>().unwrap_or(0);
    let url = build_redis_url(&input.host, input.port, &input.username, &pw, db_idx, &input.ssl_mode);
    let tls_label = match input.ssl_mode.as_str() {
        "require" => " [TLS]",
        "insecure" => " [TLS·跳过校验]",
        _ => "",
    };
    let started = Instant::now();
    let client = redis::Client::open(url).map_err(|e| format!("Redis 配置无效: {e}"))?;
    let mut c = tokio::time::timeout(Duration::from_secs(8), client.get_multiplexed_async_connection())
        .await
        .map_err(|_| "Redis 连接超时（8 秒）".to_string())?
        .map_err(|e| format!("Redis 连接失败: {e}"))?;
    let pong: String = redis::cmd("PING")
        .query_async(&mut c)
        .await
        .map_err(|e| format!("Redis PING 失败: {e}"))?;
    let info: String = redis::cmd("INFO")
        .arg("server")
        .query_async(&mut c)
        .await
        .unwrap_or_default();
    let ver = info
        .lines()
        .find_map(|l| l.strip_prefix("redis_version:"))
        .unwrap_or("unknown")
        .trim();
    Ok(format!("Redis{tls_label} 连接成功！{pong} · v{ver}（{} ms）", started.elapsed().as_millis()))
}

pub async fn list_db_counts(conn: &DbConnectionDto) -> Result<Vec<RedisDbInfo>, String> {
    let mut c = open_conn(conn, 0).await?;
    let info: String = redis::cmd("INFO")
        .arg("keyspace")
        .query_async(&mut c)
        .await
        .unwrap_or_default();
    let mut counts: HashMap<u32, i64> = HashMap::new();
    for line in info.lines() {
        let l = line.trim();
        if let Some(rest) = l.strip_prefix("db") {
            if let Some((idx_s, kvs)) = rest.split_once(':') {
                if let Ok(idx) = idx_s.parse::<u32>() {
                    let keys = kvs
                        .split(',')
                        .find_map(|kv| kv.strip_prefix("keys="))
                        .and_then(|v| v.parse::<i64>().ok())
                        .unwrap_or(0);
                    counts.insert(idx, keys);
                }
            }
        }
    }
    let max_idx = counts.keys().copied().max().unwrap_or(15).max(15);
    Ok((0..=max_idx)
        .map(|i| RedisDbInfo {
            index: i,
            key_count: *counts.get(&i).unwrap_or(&0),
        })
        .collect())
}

pub async fn scan_keys(
    conn: &DbConnectionDto,
    db_index: u32,
    pattern: &str,
    limit: usize,
) -> Result<Vec<RedisKeySummary>, String> {
    let mut c = open_conn(conn, db_index).await?;
    let pat = if pattern.trim().is_empty() { "*" } else { pattern.trim() };
    let cap = limit.clamp(10, 500);
    let mut cursor: u64 = 0;
    let mut found: Vec<String> = Vec::new();
    let mut rounds = 0;

    while found.len() < cap && rounds < 20 {
        rounds += 1;
        let (next_cursor, batch): (u64, Vec<String>) = redis::cmd("SCAN")
            .arg(cursor)
            .arg("MATCH")
            .arg(pat)
            .arg("COUNT")
            .arg(200)
            .query_async(&mut c)
            .await
            .map_err(|e| format!("SCAN 失败: {e}"))?;
        for k in batch {
            if !found.contains(&k) {
                found.push(k);
                if found.len() >= cap {
                    break;
                }
            }
        }
        if next_cursor == 0 {
            break;
        }
        cursor = next_cursor;
    }

    found.sort();
    let mut pipe = redis::pipe();
    for k in &found {
        pipe.cmd("TYPE").arg(k).cmd("TTL").arg(k);
    }
    let meta: Vec<Value> = pipe.query_async(&mut c).await.unwrap_or_default();
    let mut out = Vec::with_capacity(found.len());
    for (i, k) in found.into_iter().enumerate() {
        let ktype = meta
            .get(i * 2)
            .map(format_value_compact)
            .unwrap_or_else(|| "string".to_string());
        let ttl = meta
            .get(i * 2 + 1)
            .and_then(|v| match v {
                Value::Int(n) => Some(*n),
                _ => None,
            })
            .unwrap_or(-1);
        out.push(RedisKeySummary { key: k, key_type: ktype, ttl });
    }
    Ok(out)
}

pub async fn get_key_detail(
    conn: &DbConnectionDto,
    db_index: u32,
    key: &str,
) -> Result<RedisKeyDetail, String> {
    let mut c = open_conn(conn, db_index).await?;
    let ktype: String = redis::cmd("TYPE")
        .arg(key)
        .query_async(&mut c)
        .await
        .map_err(|e| e.to_string())?;
    let ttl: i64 = c.ttl(key).await.unwrap_or(-1);

    let mut detail = RedisKeyDetail {
        key: key.to_string(),
        key_type: ktype.clone(),
        ttl,
        string_value: None,
        hash_entries: vec![],
        list_items: vec![],
        set_members: vec![],
        zset_members: vec![],
    };

    match ktype.as_str() {
        "string" => {
            let val: Option<String> = c.get(key).await.map_err(|e| e.to_string())?;
            detail.string_value = Some(val.unwrap_or_default());
        }
        "hash" => {
            let map: HashMap<String, String> = c.hgetall(key).await.map_err(|e| e.to_string())?;
            let mut entries: Vec<(String, String)> = map.into_iter().collect();
            entries.sort_by(|a, b| a.0.cmp(&b.0));
            detail.hash_entries = entries;
        }
        "list" => {
            detail.list_items = c.lrange(key, 0, 499).await.map_err(|e| e.to_string())?;
        }
        "set" => {
            let mut members: Vec<String> = c.smembers(key).await.map_err(|e| e.to_string())?;
            members.sort();
            detail.set_members = members;
        }
        "zset" => {
            detail.zset_members = c.zrange_withscores(key, 0, 499).await.map_err(|e| e.to_string())?;
        }
        "none" => {
            return Err("Key 不存在或已过期".to_string());
        }
        other => {
            detail.string_value = Some(format!("<暂未可视化支持的类型: {other}，可使用命令控制台操作>"));
        }
    }
    Ok(detail)
}

pub async fn set_string_key(
    conn: &DbConnectionDto,
    db_index: u32,
    key: &str,
    value: &str,
    ttl_secs: Option<i64>,
) -> Result<(), String> {
    if conn.read_only {
        return Err("只读连接不允许修改 Redis Key".to_string());
    }
    let mut c = open_conn(conn, db_index).await?;
    match ttl_secs {
        Some(t) if t > 0 => {
            let _: () = c.set_ex(key, value, t as u64).await.map_err(|e| e.to_string())?;
        }
        _ => {
            let _: () = c.set(key, value).await.map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub async fn delete_key(conn: &DbConnectionDto, db_index: u32, key: &str) -> Result<(), String> {
    if conn.read_only {
        return Err("只读连接不允许删除 Redis Key".to_string());
    }
    let mut c = open_conn(conn, db_index).await?;
    let _: () = c.del(key).await.map_err(|e| e.to_string())?;
    Ok(())
}

pub async fn set_key_ttl(conn: &DbConnectionDto, db_index: u32, key: &str, ttl_secs: i64) -> Result<(), String> {
    if conn.read_only {
        return Err("只读连接不允许修改 TTL".to_string());
    }
    let mut c = open_conn(conn, db_index).await?;
    if ttl_secs < 0 {
        let _: () = c.persist(key).await.map_err(|e| e.to_string())?;
    } else {
        let _: () = c.expire(key, ttl_secs).await.map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub async fn edit_collection_item(
    conn: &DbConnectionDto,
    db_index: u32,
    key: &str,
    op: &str,
    field: &str,
    value: &str,
) -> Result<(), String> {
    if conn.read_only {
        return Err("只读连接不允许修改 Redis 集合数据".to_string());
    }
    let mut c = open_conn(conn, db_index).await?;
    match op {
        "hset" => {
            let _: () = c.hset(key, field, value).await.map_err(|e| e.to_string())?;
        }
        "hdel" => {
            let _: () = c.hdel(key, field).await.map_err(|e| e.to_string())?;
        }
        "rpush" => {
            let _: () = c.rpush(key, value).await.map_err(|e| e.to_string())?;
        }
        "lrem" => {
            let _: () = c.lrem(key, 1, value).await.map_err(|e| e.to_string())?;
        }
        "sadd" => {
            let _: () = c.sadd(key, value).await.map_err(|e| e.to_string())?;
        }
        "srem" => {
            let _: () = c.srem(key, value).await.map_err(|e| e.to_string())?;
        }
        "zadd" => {
            let score = value.parse::<f64>().map_err(|_| "ZSet 分数必须是数字".to_string())?;
            let _: () = c.zadd(key, field, score).await.map_err(|e| e.to_string())?;
        }
        "zrem" => {
            let _: () = c.zrem(key, field).await.map_err(|e| e.to_string())?;
        }
        other => return Err(format!("不支持的 Redis 操作: {other}")),
    }
    Ok(())
}

fn tokenize_command(raw: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut buf = String::new();
    let mut in_single = false;
    let mut in_double = false;
    let mut chars = raw.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '\'' if !in_double => in_single = !in_single,
            '"' if !in_single => in_double = !in_double,
            '\\' if in_double => {
                if let Some(n) = chars.next() {
                    buf.push(n);
                }
            }
            c if c.is_whitespace() && !in_single && !in_double => {
                if !buf.is_empty() {
                    args.push(std::mem::take(&mut buf));
                }
            }
            c => buf.push(c),
        }
    }
    if !buf.is_empty() {
        args.push(buf);
    }
    args
}

fn format_value_compact(v: &Value) -> String {
    match v {
        Value::Nil => "(nil)".to_string(),
        Value::Int(i) => i.to_string(),
        Value::BulkString(b) => String::from_utf8_lossy(b).to_string(),
        Value::SimpleString(s) => s.clone(),
        Value::Okay => "OK".to_string(),
        Value::Double(d) => d.to_string(),
        Value::Boolean(b) => b.to_string(),
        other => format!("{other:?}"),
    }
}

fn format_value_pretty(v: &Value, indent: usize) -> String {
    let pad = "  ".repeat(indent);
    match v {
        Value::Nil => "(nil)".to_string(),
        Value::Int(i) => format!("(integer) {i}"),
        Value::Double(d) => format!("(double) {d}"),
        Value::Boolean(b) => format!("(bool) {b}"),
        Value::Okay => "OK".to_string(),
        Value::SimpleString(s) => s.clone(),
        Value::BulkString(b) => format!("\"{}\"", String::from_utf8_lossy(b)),
        Value::VerbatimString { text, .. } => text.clone(),
        Value::Array(items) => {
            if items.is_empty() {
                return "(empty array)".to_string();
            }
            items
                .iter()
                .enumerate()
                .map(|(i, item)| format!("{pad}{}) {}", i + 1, format_value_pretty(item, indent + 1)))
                .collect::<Vec<_>>()
                .join("\n")
        }
        Value::Map(entries) => {
            if entries.is_empty() {
                return "(empty map)".to_string();
            }
            entries
                .iter()
                .map(|(k, val)| format!("{pad}{} => {}", format_value_compact(k), format_value_pretty(val, indent + 1)))
                .collect::<Vec<_>>()
                .join("\n")
        }
        other => format!("{other:?}"),
    }
}

pub async fn exec_command(conn: &DbConnectionDto, db_index: u32, raw_cmd: &str) -> Result<String, String> {
    let args = tokenize_command(raw_cmd.trim());
    if args.is_empty() {
        return Ok(String::new());
    }
    let name = args[0].to_uppercase();
    if conn.read_only {
        let is_read = matches!(
            name.as_str(),
            "PING" | "GET" | "MGET" | "EXISTS" | "TYPE" | "TTL" | "PTTL" | "SCAN" | "KEYS"
                | "HGET" | "HGETALL" | "HKEYS" | "HVALS" | "HLEN" | "LRANGE" | "LLEN"
                | "SMEMBERS" | "SCARD" | "ZRANGE" | "ZREVRANGE" | "ZCARD" | "ZSCORE"
                | "INFO" | "DBSIZE" | "CONFIG"
        );
        if !is_read {
            return Err(format!("只读连接已拦截 Redis 写入命令: {name}"));
        }
    }
    let mut c = open_conn(conn, db_index).await?;
    let mut cmd = redis::cmd(&name);
    for a in &args[1..] {
        cmd.arg(a);
    }
    let val: Value = cmd.query_async(&mut c).await.map_err(|e| format!("Redis 错误: {e}"))?;
    Ok(format_value_pretty(&val, 0))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RedisBigKeyItem {
    pub key: String,
    pub key_type: String,
    pub ttl: i64,
    pub bytes: i64,
}

pub async fn batch_delete_prefix(
    conn: &DbConnectionDto,
    db_index: u32,
    pattern: &str,
    dry_run: bool,
) -> Result<Vec<String>, String> {
    if !dry_run && conn.read_only {
        return Err("只读连接不允许批量删除 Redis Key".to_string());
    }
    let pat = pattern.trim();
    if pat.is_empty() || pat == "*" {
        return Err("安全限制：批量删除请填写具体前缀模式（如 cache:temp:*），不允许直接匹配 *".to_string());
    }
    let mut c = open_conn(conn, db_index).await?;
    let mut cursor: u64 = 0;
    let mut matched: Vec<String> = Vec::new();
    let mut rounds = 0;
    while matched.len() < 500 && rounds < 30 {
        rounds += 1;
        let (next, batch): (u64, Vec<String>) = redis::cmd("SCAN")
            .arg(cursor)
            .arg("MATCH")
            .arg(pat)
            .arg("COUNT")
            .arg(200)
            .query_async(&mut c)
            .await
            .map_err(|e| format!("SCAN 失败: {e}"))?;
        for k in batch {
            if !matched.contains(&k) {
                matched.push(k);
                if matched.len() >= 500 {
                    break;
                }
            }
        }
        if next == 0 {
            break;
        }
        cursor = next;
    }
    if !dry_run && !matched.is_empty() {
        let mut pipe = redis::pipe();
        for k in &matched {
            pipe.cmd("UNLINK").arg(k);
        }
        let _: Vec<Value> = pipe.query_async(&mut c).await.map_err(|e| format!("批量删除失败: {e}"))?;
    }
    matched.sort();
    Ok(matched)
}

pub async fn scan_big_keys(
    conn: &DbConnectionDto,
    db_index: u32,
    pattern: &str,
    limit: usize,
) -> Result<Vec<RedisBigKeyItem>, String> {
    let mut c = open_conn(conn, db_index).await?;
    let pat = if pattern.trim().is_empty() { "*" } else { pattern.trim() };
    let cap = limit.clamp(20, 300);
    let mut cursor: u64 = 0;
    let mut found: Vec<String> = Vec::new();
    let mut rounds = 0;
    while found.len() < cap && rounds < 15 {
        rounds += 1;
        let (next, batch): (u64, Vec<String>) = redis::cmd("SCAN")
            .arg(cursor)
            .arg("MATCH")
            .arg(pat)
            .arg("COUNT")
            .arg(200)
            .query_async(&mut c)
            .await
            .map_err(|e| format!("SCAN 失败: {e}"))?;
        for k in batch {
            if !found.contains(&k) {
                found.push(k);
                if found.len() >= cap {
                    break;
                }
            }
        }
        if next == 0 {
            break;
        }
        cursor = next;
    }

    let mut pipe = redis::pipe();
    for k in &found {
        pipe.cmd("TYPE").arg(k).cmd("TTL").arg(k).cmd("MEMORY").arg("USAGE").arg(k);
    }
    let meta: Vec<Value> = pipe.query_async(&mut c).await.unwrap_or_default();
    let mut out = Vec::with_capacity(found.len());
    for (i, k) in found.into_iter().enumerate() {
        let key_type = meta.get(i * 3).map(format_value_compact).unwrap_or_else(|| "string".into());
        let ttl = meta
            .get(i * 3 + 1)
            .and_then(|v| match v { Value::Int(n) => Some(*n), _ => None })
            .unwrap_or(-1);
        let bytes = meta
            .get(i * 3 + 2)
            .and_then(|v| match v { Value::Int(n) => Some(*n), _ => None })
            .unwrap_or(0);
        out.push(RedisBigKeyItem { key: k, key_type, ttl, bytes });
    }
    out.sort_by(|a, b| b.bytes.cmp(&a.bytes));
    Ok(out)
}
