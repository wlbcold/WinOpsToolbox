use std::collections::HashMap;
use std::time::{Duration, Instant};

use regex::Regex;
use rusqlite::{params_from_iter, types::Value as SqliteValue, types::ValueRef, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use sqlx::mysql::{MySqlConnectOptions, MySqlPoolOptions, MySqlSslMode};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions, PgSslMode};
use sqlx::{Column, MySqlPool, PgPool, Row, TypeInfo, ValueRef as SqlxValueRef};

use crate::security;
use crate::storage::{DbConnectionDto, SaveDbConnectionInput};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseInfo {
    pub name: String,
    pub charset: String,
    pub collation: String,
    pub table_count: i64,
    pub is_system: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnMeta {
    pub name: String,
    pub data_type: String,
    pub is_primary_key: bool,
    pub nullable: bool,
    pub default_value: String,
    pub comment: String,
    #[serde(default)]
    pub extra: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexMeta {
    pub name: String,
    pub columns: Vec<String>,
    pub unique: bool,
    pub index_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForeignKeyMeta {
    pub name: String,
    pub column: String,
    pub ref_table: String,
    pub ref_column: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableMeta {
    pub schema_name: String,
    pub name: String,
    pub object_type: String, // "table" | "view"
    pub comment: String,
    pub row_estimate: Option<i64>,
    pub engine: String,
    pub ddl: String,
    pub columns: Vec<ColumnMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineMeta {
    pub name: String,
    pub routine_type: String, // "FUNCTION" | "PROCEDURE"
    pub return_type: String,
    pub comment: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseObjects {
    pub connection_id: String,
    pub database_name: String,
    pub tables: Vec<TableMeta>,
    pub views: Vec<TableMeta>,
    pub routines: Vec<RoutineMeta>,
    pub synced_at: String,
    pub from_cache: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableStructureDetail {
    pub database_name: String,
    pub table_name: String,
    pub object_type: String,
    pub engine: String,
    pub collation: String,
    pub comment: String,
    pub columns: Vec<ColumnMeta>,
    pub indexes: Vec<IndexMeta>,
    pub foreign_keys: Vec<ForeignKeyMeta>,
    pub ddl: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableDataResult {
    pub database_name: String,
    pub table_name: String,
    pub columns: Vec<ColumnMeta>,
    pub rows: Vec<Vec<JsonValue>>,
    pub total_count: i64,
    pub page: i64,
    pub page_size: i64,
    pub execution_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlRiskAssessment {
    pub level: String, // "safe" | "warning" | "danger" | "blocked"
    pub statement_type: String,
    pub reasons: Vec<String>,
    pub requires_target_confirm: bool,
    pub suggested_target: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlQueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<JsonValue>>,
    pub affected_rows: u64,
    pub execution_ms: u64,
    pub truncated: bool,
    pub statement_type: String,
    pub active_database: String,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowUpdateOp {
    pub pk: HashMap<String, JsonValue>,
    pub updates: HashMap<String, JsonValue>,
    #[serde(default)]
    pub match_limit_one: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowDeleteOp {
    pub pk: HashMap<String, JsonValue>,
    #[serde(default)]
    pub match_limit_one: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableEditBatch {
    pub inserts: Vec<HashMap<String, JsonValue>>,
    pub updates: Vec<RowUpdateOp>,
    pub deletes: Vec<RowDeleteOp>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyEditsResult {
    pub inserted: u64,
    pub updated: u64,
    pub deleted: u64,
    pub message: String,
}

// ---------- Identifier & SQL Helpers ----------

pub fn quote_ident(db_type: &str, name: &str) -> String {
    match db_type {
        "mysql" | "clickhouse" => format!("`{}`", name.replace('`', "``")),
        "sqlserver" => format!("[{}]", name.replace(']', "]]")),
        _ => format!("\"{}\"", name.replace('"', "\"\"")),
    }
}

fn ch_base_url(conn: &DbConnectionDto) -> String {
    let scheme = if conn.ssl_mode == "require" || conn.port == 8443 {
        "https"
    } else {
        "http"
    };
    let port = if conn.port == 0 { 8123 } else { conn.port };
    format!("{scheme}://{}:{port}", conn.host.trim())
}

fn ch_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())
}

async fn ch_exec_text(
    conn: &DbConnectionDto,
    pw: &str,
    database: Option<&str>,
    sql: &str,
) -> Result<String, String> {
    let client = ch_client()?;
    let mut url = format!("{}/", ch_base_url(conn));
    if let Some(db) = database.filter(|s| !s.trim().is_empty()) {
        url = format!("{url}?database={}", urlencoding_lite(db));
    }
    let mut req = client.post(&url).body(sql.to_string());
    if !conn.username.trim().is_empty() {
        req = req.header("X-ClickHouse-User", conn.username.trim());
    }
    if !pw.is_empty() {
        req = req.header("X-ClickHouse-Key", pw);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("ClickHouse HTTP 请求失败: {e}"))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("ClickHouse 错误 ({status}): {}", text.trim()));
    }
    Ok(text)
}

async fn ch_query_json_compact(
    conn: &DbConnectionDto,
    database: Option<&str>,
    sql: &str,
) -> Result<(Vec<String>, Vec<Vec<JsonValue>>), String> {
    let pw = security::load_secret(&format!("db:{}", conn.id)).unwrap_or_default();
    let trimmed = sql.trim().trim_end_matches(';');
    let final_sql = if Regex::new(r"(?i)\bFORMAT\s+\w+\s*$").unwrap().is_match(trimmed) {
        trimmed.to_string()
    } else {
        format!("{trimmed} FORMAT JSONCompact")
    };
    let text = ch_exec_text(conn, &pw, database, &final_sql).await?;
    let val: JsonValue = serde_json::from_str(&text)
        .map_err(|e| format!("解析 ClickHouse JSON 失败: {e}\n{text}"))?;
    let columns: Vec<String> = val
        .get("meta")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .map(|m| m.get("name").and_then(|n| n.as_str()).unwrap_or("col").to_string())
                .collect()
        })
        .unwrap_or_default();
    let rows: Vec<Vec<JsonValue>> = val
        .get("data")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .map(|r| r.as_array().cloned().unwrap_or_default())
                .collect()
        })
        .unwrap_or_default();
    Ok((columns, rows))
}

fn json_cell_str(v: &JsonValue) -> String {
    match v {
        JsonValue::Null => String::new(),
        JsonValue::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn urlencoding_lite(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn qualify_pg_table(table_name: &str) -> String {
    if let Some((schema, tbl)) = table_name.split_once('.') {
        format!("{}.{}", quote_ident("postgres", schema), quote_ident("postgres", tbl))
    } else {
        quote_ident("postgres", table_name)
    }
}

fn split_pg_table(table_name: &str) -> (&str, &str) {
    if let Some((s, t)) = table_name.split_once('.') {
        (s, t)
    } else {
        ("public", table_name)
    }
}

fn strip_comments(sql: &str) -> String {
    let re_line = Regex::new(r"--[^\n]*").unwrap();
    let re_block = Regex::new(r"(?s)/\*.*?\*/").unwrap();
    let no_block = re_block.replace_all(sql, " ");
    re_line.replace_all(&no_block, " ").trim().to_string()
}

pub fn split_sql_statements(sql: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut buf = String::new();
    let mut chars = sql.chars().peekable();
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    let mut in_line_comment = false;
    let mut in_block_comment = false;

    while let Some(ch) = chars.next() {
        let next = chars.peek().copied();
        if in_line_comment {
            buf.push(ch);
            if ch == '\n' {
                in_line_comment = false;
            }
            continue;
        }
        if in_block_comment {
            buf.push(ch);
            if ch == '*' && next == Some('/') {
                buf.push(chars.next().unwrap());
                in_block_comment = false;
            }
            continue;
        }
        if in_single {
            buf.push(ch);
            if ch == '\\' && next.is_some() {
                buf.push(chars.next().unwrap());
            } else if ch == '\'' && next == Some('\'') {
                buf.push(chars.next().unwrap());
            } else if ch == '\'' {
                in_single = false;
            }
            continue;
        }
        if in_double {
            buf.push(ch);
            if ch == '"' && next == Some('"') {
                buf.push(chars.next().unwrap());
            } else if ch == '"' {
                in_double = false;
            }
            continue;
        }
        if in_backtick {
            buf.push(ch);
            if ch == '`' {
                in_backtick = false;
            }
            continue;
        }

        if ch == '-' && next == Some('-') {
            buf.push(ch);
            buf.push(chars.next().unwrap());
            in_line_comment = true;
            continue;
        }
        if ch == '/' && next == Some('*') {
            buf.push(ch);
            buf.push(chars.next().unwrap());
            in_block_comment = true;
            continue;
        }
        if ch == '\'' {
            in_single = true;
            buf.push(ch);
            continue;
        }
        if ch == '"' {
            in_double = true;
            buf.push(ch);
            continue;
        }
        if ch == '`' {
            in_backtick = true;
            buf.push(ch);
            continue;
        }
        if ch == ';' {
            let trimmed = buf.trim().to_string();
            if !trimmed.is_empty() && !strip_comments(&trimmed).is_empty() {
                out.push(trimmed);
            }
            buf.clear();
            continue;
        }
        buf.push(ch);
    }

    let trimmed = buf.trim().to_string();
    if !trimmed.is_empty() && !strip_comments(&trimmed).is_empty() {
        out.push(trimmed);
    }
    out
}

fn parse_use_db(stmt: &str) -> Option<String> {
    let re = Regex::new(r"(?i)^\s*USE\s+[`\x22]?([^`\x22;\s]+)[`\x22]?\s*;?\s*$").unwrap();
    re.captures(stmt).and_then(|c| c.get(1).map(|m| m.as_str().to_string()))
}

fn first_keyword(sql: &str) -> String {
    strip_comments(sql)
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_uppercase()
        .trim_end_matches(';')
        .to_string()
}

pub fn assess_sql_risk(conn: &DbConnectionDto, sql: &str) -> SqlRiskAssessment {
    let stmts = split_sql_statements(sql);
    let mut worst_level = "safe";
    let mut first_type = String::new();
    let mut reasons = Vec::new();
    let mut requires_target_confirm = false;
    let mut suggested_target = String::new();

    for stmt in stmts {
        let clean = strip_comments(&stmt);
        let upper = clean.to_uppercase();
        let kw = first_keyword(&clean);
        if first_type.is_empty() {
            first_type = kw.clone();
        }
        let is_read = matches!(
            kw.as_str(),
            "SELECT" | "WITH" | "SHOW" | "DESCRIBE" | "DESC" | "EXPLAIN" | "PRAGMA" | "VALUES" | "USE"
        );
        if conn.read_only && !is_read {
            return SqlRiskAssessment {
                level: "blocked".to_string(),
                statement_type: kw,
                reasons: vec!["当前连接已开启「只读保护」，后端拒绝执行写入或结构变更语句。".to_string()],
                requires_target_confirm: false,
                suggested_target: String::new(),
            };
        }
        if kw == "DROP" {
            worst_level = "danger";
            requires_target_confirm = true;
            reasons.push("检测到 DROP 语句，可能永久删除数据库对象与数据。".to_string());
            if let Some(cap) = Regex::new(
                r"(?i)\bDROP\s+(?:TABLE|DATABASE|SCHEMA|VIEW)\s+(?:IF\s+EXISTS\s+)?[`\x22\[]?([A-Za-z0-9_$.]+)",
            )
            .unwrap()
            .captures(&clean)
            {
                suggested_target = cap.get(1).map(|m| m.as_str().to_string()).unwrap_or_default();
            }
        } else if kw == "TRUNCATE" {
            worst_level = "danger";
            requires_target_confirm = true;
            reasons.push("检测到 TRUNCATE 语句，将清空整张表且通常无法回滚。".to_string());
        } else if (kw == "DELETE" || kw == "UPDATE")
            && !Regex::new(r"(?i)\bWHERE\b").unwrap().is_match(&upper)
        {
            worst_level = "danger";
            requires_target_confirm = true;
            reasons.push(format!("检测到无 WHERE 条件的 {kw} 语句，将影响整张表！"));
        } else if kw == "ALTER" && worst_level == "safe" {
            worst_level = "warning";
            reasons.push("检测到 ALTER 结构变更语句。".to_string());
        } else if !is_read && conn.env_tag == "PROD" && worst_level == "safe" {
            worst_level = "warning";
            reasons.push(format!("当前处于生产环境（PROD），即将执行 {kw} 写操作。"));
        }
    }

    SqlRiskAssessment {
        level: worst_level.to_string(),
        statement_type: first_type,
        reasons,
        requires_target_confirm,
        suggested_target,
    }
}

fn should_apply_limit(sql: &str, stmt_type: &str) -> bool {
    if stmt_type != "SELECT" && stmt_type != "WITH" {
        return false;
    }
    let trimmed = sql.trim().trim_end_matches(';');
    !Regex::new(r"(?i)\bLIMIT\s+\d+").unwrap().is_match(trimmed)
}

fn validate_where_filter(filter: &str) -> Result<String, String> {
    let trimmed = filter.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.contains(';') || trimmed.contains("--") || trimmed.contains("/*") {
        return Err("筛选条件不允许包含分号或 SQL 注释".to_string());
    }
    Ok(trimmed.to_string())
}

// ---------- Connection Pool Helpers ----------

fn parse_mysql_opts(conn: &DbConnectionDto, password: &str, db_override: Option<&str>) -> MySqlConnectOptions {
    let ssl = match conn.ssl_mode.as_str() {
        "disable" => MySqlSslMode::Disabled,
        "require" => MySqlSslMode::Required,
        _ => MySqlSslMode::Preferred,
    };
    let mut opts = MySqlConnectOptions::new()
        .host(&conn.host)
        .port(if conn.port == 0 { 3306 } else { conn.port })
        .username(&conn.username)
        .password(password)
        .ssl_mode(ssl);

    let db = db_override
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            if conn.database_name.trim().is_empty() {
                None
            } else {
                Some(conn.database_name.as_str())
            }
        });
    if let Some(d) = db {
        opts = opts.database(d);
    }
    opts
}

fn parse_pg_opts(conn: &DbConnectionDto, password: &str, db_override: Option<&str>) -> PgConnectOptions {
    let ssl = match conn.ssl_mode.as_str() {
        "disable" => PgSslMode::Disable,
        "require" => PgSslMode::Require,
        _ => PgSslMode::Prefer,
    };
    let db = db_override
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            if conn.database_name.trim().is_empty() {
                None
            } else {
                Some(conn.database_name.as_str())
            }
        })
        .unwrap_or("postgres");
    PgConnectOptions::new()
        .host(&conn.host)
        .port(if conn.port == 0 { 5432 } else { conn.port })
        .username(&conn.username)
        .password(password)
        .database(db)
        .ssl_mode(ssl)
}

async fn connect_mysql(conn: &DbConnectionDto, db_override: Option<&str>) -> Result<MySqlPool, String> {
    let pw = security::load_secret(&format!("db:{}", conn.id)).unwrap_or_default();
    connect_mysql_with_pw(conn, &pw, db_override).await
}

async fn connect_mysql_with_pw(
    conn: &DbConnectionDto,
    pw: &str,
    db_override: Option<&str>,
) -> Result<MySqlPool, String> {
    MySqlPoolOptions::new()
        .max_connections(2)
        .acquire_timeout(Duration::from_secs(8))
        .connect_with(parse_mysql_opts(conn, pw, db_override))
        .await
        .map_err(|e| format!("MySQL 连接失败: {e}"))
}

async fn connect_pg(conn: &DbConnectionDto, db_override: Option<&str>) -> Result<PgPool, String> {
    let pw = security::load_secret(&format!("db:{}", conn.id)).unwrap_or_default();
    connect_pg_with_pw(conn, &pw, db_override).await
}

async fn connect_pg_with_pw(
    conn: &DbConnectionDto,
    pw: &str,
    db_override: Option<&str>,
) -> Result<PgPool, String> {
    PgPoolOptions::new()
        .max_connections(2)
        .acquire_timeout(Duration::from_secs(8))
        .connect_with(parse_pg_opts(conn, pw, db_override))
        .await
        .map_err(|e| format!("PostgreSQL 连接失败: {e}"))
}

// ---------- Value Conversion ----------

fn sqlite_val_to_json(val: ValueRef<'_>) -> JsonValue {
    match val {
        ValueRef::Null => JsonValue::Null,
        ValueRef::Integer(i) => JsonValue::from(i),
        ValueRef::Real(f) => serde_json::Number::from_f64(f)
            .map(JsonValue::Number)
            .unwrap_or(JsonValue::Null),
        ValueRef::Text(bytes) => JsonValue::String(String::from_utf8_lossy(bytes).to_string()),
        ValueRef::Blob(bytes) => JsonValue::String(format!("<BLOB {} bytes>", bytes.len())),
    }
}

fn json_to_sqlite_val(v: &JsonValue) -> SqliteValue {
    match v {
        JsonValue::Null => SqliteValue::Null,
        JsonValue::Bool(b) => SqliteValue::Integer(if *b { 1 } else { 0 }),
        JsonValue::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqliteValue::Integer(i)
            } else if let Some(f) = n.as_f64() {
                SqliteValue::Real(f)
            } else {
                SqliteValue::Text(n.to_string())
            }
        }
        JsonValue::String(s) => SqliteValue::Text(s.clone()),
        other => SqliteValue::Text(other.to_string()),
    }
}

fn json_to_sql_literal(db_type: &str, v: &JsonValue) -> String {
    match v {
        JsonValue::Null => "NULL".to_string(),
        JsonValue::Bool(b) => {
            if db_type == "postgres" {
                if *b { "TRUE".into() } else { "FALSE".into() }
            } else if *b {
                "1".into()
            } else {
                "0".into()
            }
        }
        JsonValue::Number(n) => n.to_string(),
        JsonValue::String(s) => format!("'{}'", s.replace('\'', "''")),
        other => format!("'{}'", other.to_string().replace('\'', "''")),
    }
}

fn get_str_mysql(row: &sqlx::mysql::MySqlRow, idx: usize) -> String {
    if let Ok(raw) = row.try_get_raw(idx) {
        if raw.is_null() {
            return String::new();
        }
    }
    if let Ok(v) = row.try_get::<String, _>(idx) {
        return v;
    }
    if let Ok(v) = row.try_get::<Option<String>, _>(idx) {
        return v.unwrap_or_default();
    }
    if let Ok(bytes) = row.try_get::<Vec<u8>, _>(idx) {
        return String::from_utf8_lossy(&bytes).to_string();
    }
    if let Ok(Some(bytes)) = row.try_get::<Option<Vec<u8>>, _>(idx) {
        return String::from_utf8_lossy(&bytes).to_string();
    }
    String::new()
}

fn mysql_cell(row: &sqlx::mysql::MySqlRow, idx: usize) -> JsonValue {
    let raw = match row.try_get_raw(idx) {
        Ok(v) => v,
        Err(_) => return JsonValue::Null,
    };
    if raw.is_null() {
        return JsonValue::Null;
    }
    let type_name = row.column(idx).type_info().name().to_uppercase();
    if type_name == "DATETIME" || type_name == "TIMESTAMP" {
        if let Ok(dt) = row.try_get::<chrono::NaiveDateTime, _>(idx) {
            return JsonValue::String(dt.format("%Y-%m-%d %H:%M:%S").to_string());
        }
        if let Ok(dt) = row.try_get::<chrono::DateTime<chrono::Utc>, _>(idx) {
            return JsonValue::String(dt.format("%Y-%m-%d %H:%M:%S").to_string());
        }
    }
    if type_name == "DATE" {
        if let Ok(d) = row.try_get::<chrono::NaiveDate, _>(idx) {
            return JsonValue::String(d.format("%Y-%m-%d").to_string());
        }
    }
    if type_name == "TIME" {
        if let Ok(t) = row.try_get::<chrono::NaiveTime, _>(idx) {
            return JsonValue::String(t.format("%H:%M:%S").to_string());
        }
    }
    if type_name.contains("DECIMAL") || type_name.contains("NUMERIC") {
        if let Ok(dec) = row.try_get::<rust_decimal::Decimal, _>(idx) {
            return JsonValue::String(dec.to_string());
        }
    }
    if type_name.contains("CHAR")
        || type_name.contains("TEXT")
        || type_name.contains("ENUM")
        || type_name.contains("SET")
        || type_name.contains("JSON")
    {
        if let Ok(v) = row.try_get::<String, _>(idx) {
            return JsonValue::String(v);
        }
    }
    if type_name == "TINYINT(1)" || type_name == "BOOLEAN" {
        if let Ok(v) = row.try_get::<bool, _>(idx) {
            return JsonValue::from(v);
        }
    }
    if type_name == "YEAR" {
        if let Ok(v) = row.try_get::<u16, _>(idx) {
            return JsonValue::from(v as i64);
        }
    }
    if let Ok(v) = row.try_get::<i64, _>(idx) {
        return JsonValue::from(v);
    }
    if let Ok(v) = row.try_get::<u64, _>(idx) {
        return JsonValue::from(v);
    }
    if let Ok(v) = row.try_get::<i32, _>(idx) {
        return JsonValue::from(v);
    }
    if let Ok(v) = row.try_get::<i16, _>(idx) {
        return JsonValue::from(v as i64);
    }
    if let Ok(v) = row.try_get::<i8, _>(idx) {
        return JsonValue::from(v as i64);
    }
    if let Ok(v) = row.try_get::<u8, _>(idx) {
        return JsonValue::from(v as i64);
    }
    if let Ok(v) = row.try_get::<f64, _>(idx) {
        return serde_json::Number::from_f64(v).map(JsonValue::Number).unwrap_or(JsonValue::Null);
    }
    if let Ok(v) = row.try_get::<f32, _>(idx) {
        return serde_json::Number::from_f64(v as f64).map(JsonValue::Number).unwrap_or(JsonValue::Null);
    }
    if let Ok(v) = row.try_get::<String, _>(idx) {
        return JsonValue::String(v);
    }
    if let Ok(v) = row.try_get::<Vec<u8>, _>(idx) {
        if type_name.contains("BIT") {
            let mut val: u64 = 0;
            for b in v {
                val = (val << 8) | (b as u64);
            }
            return JsonValue::from(val);
        }
        return match String::from_utf8(v) {
            Ok(s) => JsonValue::String(s),
            Err(e) => JsonValue::String(format!("<BLOB {} bytes>", e.as_bytes().len())),
        };
    }
    JsonValue::String(format!("<{type_name}>"))
}

fn pg_cell(row: &sqlx::postgres::PgRow, idx: usize) -> JsonValue {
    let raw = match row.try_get_raw(idx) {
        Ok(v) => v,
        Err(_) => return JsonValue::Null,
    };
    if raw.is_null() {
        return JsonValue::Null;
    }
    let t = row.column(idx).type_info().name().to_uppercase();
    if t.contains("TIMESTAMPTZ") {
        if let Ok(dt) = row.try_get::<chrono::DateTime<chrono::Utc>, _>(idx) {
            return JsonValue::String(dt.format("%Y-%m-%d %H:%M:%S %Z").to_string());
        }
    }
    if t.contains("TIMESTAMP") {
        if let Ok(dt) = row.try_get::<chrono::NaiveDateTime, _>(idx) {
            return JsonValue::String(dt.format("%Y-%m-%d %H:%M:%S").to_string());
        }
    }
    if t == "DATE" {
        if let Ok(d) = row.try_get::<chrono::NaiveDate, _>(idx) {
            return JsonValue::String(d.format("%Y-%m-%d").to_string());
        }
    }
    if t.contains("TIME") {
        if let Ok(tm) = row.try_get::<chrono::NaiveTime, _>(idx) {
            return JsonValue::String(tm.format("%H:%M:%S").to_string());
        }
    }
    if t.contains("NUMERIC") || t.contains("DECIMAL") {
        if let Ok(dec) = row.try_get::<rust_decimal::Decimal, _>(idx) {
            return JsonValue::String(dec.to_string());
        }
    }
    if let Ok(v) = row.try_get::<i64, _>(idx) {
        return JsonValue::from(v);
    }
    if let Ok(v) = row.try_get::<i32, _>(idx) {
        return JsonValue::from(v);
    }
    if let Ok(v) = row.try_get::<i16, _>(idx) {
        return JsonValue::from(v as i64);
    }
    if let Ok(v) = row.try_get::<f64, _>(idx) {
        return serde_json::Number::from_f64(v).map(JsonValue::Number).unwrap_or(JsonValue::Null);
    }
    if let Ok(v) = row.try_get::<bool, _>(idx) {
        return JsonValue::from(v);
    }
    if let Ok(v) = row.try_get::<String, _>(idx) {
        return JsonValue::String(v);
    }
    if let Ok(v) = row.try_get::<JsonValue, _>(idx) {
        return JsonValue::String(v.to_string());
    }
    JsonValue::String(format!("<{t}>"))
}

// ---------- Connection Testing ----------

pub async fn test_connection_raw(input: SaveDbConnectionInput) -> Result<String, String> {
    let existing_pw = if input.password.as_deref().unwrap_or("").is_empty() {
        input
            .id
            .as_deref()
            .and_then(|id| security::load_secret(&format!("db:{id}")))
            .unwrap_or_default()
    } else {
        input.password.clone().unwrap_or_default()
    };

    let dto = DbConnectionDto {
        id: input.id.unwrap_or_default(),
        group_name: input.group_name,
        name: input.name,
        env_tag: input.env_tag,
        db_type: input.db_type.clone(),
        host: input.host,
        port: input.port,
        database_name: input.database_name.clone(),
        username: input.username,
        ssl_mode: input.ssl_mode,
        read_only: input.read_only,
        default_limit: input.default_limit,
        has_password: !existing_pw.is_empty(),
        ssh_server_id: input.ssh_server_id,
        updated_at: String::new(),
    };

    let started = Instant::now();
    match dto.db_type.as_str() {
        "sqlite" => {
            if dto.database_name.trim().is_empty() {
                return Err("请填写 SQLite 文件路径".to_string());
            }
            let _ = Connection::open(&dto.database_name).map_err(|e| format!("SQLite 打开失败: {e}"))?;
            Ok(format!("SQLite 连接成功（{} ms）", started.elapsed().as_millis()))
        }
        "mysql" => {
            let pool = connect_mysql_with_pw(&dto, &existing_pw, None).await?;
            let ver: String = sqlx::query_scalar("SELECT VERSION()")
                .fetch_one(&pool)
                .await
                .unwrap_or_else(|_| "unknown".to_string());
            pool.close().await;
            Ok(format!("MySQL 连接成功！版本：{ver}（{} ms）", started.elapsed().as_millis()))
        }
        "postgres" => {
            let pool = connect_pg_with_pw(&dto, &existing_pw, None).await?;
            let ver: String = sqlx::query_scalar("SELECT version()")
                .fetch_one(&pool)
                .await
                .unwrap_or_else(|_| "unknown".to_string());
            let short = ver.split(',').next().unwrap_or(&ver);
            pool.close().await;
            Ok(format!("PostgreSQL 连接成功！{short}（{} ms）", started.elapsed().as_millis()))
        }
        "clickhouse" => {
            let ver = ch_exec_text(&dto, &existing_pw, None, "SELECT version()").await?;
            Ok(format!(
                "ClickHouse 连接成功！v{}（{} ms）",
                ver.trim(),
                started.elapsed().as_millis()
            ))
        }
        "redis" => {
            let input_ref = SaveDbConnectionInput {
                id: if dto.id.is_empty() { None } else { Some(dto.id) },
                group_name: dto.group_name,
                name: dto.name,
                env_tag: dto.env_tag,
                db_type: dto.db_type,
                host: dto.host,
                port: dto.port,
                database_name: dto.database_name,
                username: dto.username,
                password: Some(existing_pw),
                ssl_mode: dto.ssl_mode,
                read_only: dto.read_only,
                default_limit: dto.default_limit,
                ssh_server_id: dto.ssh_server_id,
            };
            crate::modules::redis_client::test_connection_raw(&input_ref).await
        }
        "mqtt" => {
            let input_ref = SaveDbConnectionInput {
                id: if dto.id.is_empty() { None } else { Some(dto.id) },
                group_name: dto.group_name,
                name: dto.name,
                env_tag: dto.env_tag,
                db_type: dto.db_type,
                host: dto.host,
                port: dto.port,
                database_name: dto.database_name,
                username: dto.username,
                password: Some(existing_pw),
                ssl_mode: dto.ssl_mode,
                read_only: dto.read_only,
                default_limit: dto.default_limit,
                ssh_server_id: dto.ssh_server_id,
            };
            crate::modules::mqtt_client::test_connection_raw(&input_ref).await
        }
        "sqlserver" => {
            let input_ref = SaveDbConnectionInput {
                id: if dto.id.is_empty() { None } else { Some(dto.id) },
                group_name: dto.group_name,
                name: dto.name,
                env_tag: dto.env_tag,
                db_type: dto.db_type,
                host: dto.host,
                port: dto.port,
                database_name: dto.database_name,
                username: dto.username,
                password: Some(existing_pw),
                ssl_mode: dto.ssl_mode,
                read_only: dto.read_only,
                default_limit: dto.default_limit,
                ssh_server_id: dto.ssh_server_id,
            };
            crate::modules::mssql_client::test_connection_raw(&input_ref).await
        }
        "mongodb" => {
            let input_ref = SaveDbConnectionInput {
                id: if dto.id.is_empty() { None } else { Some(dto.id) },
                group_name: dto.group_name,
                name: dto.name,
                env_tag: dto.env_tag,
                db_type: dto.db_type,
                host: dto.host,
                port: dto.port,
                database_name: dto.database_name,
                username: dto.username,
                password: Some(existing_pw),
                ssl_mode: dto.ssl_mode,
                read_only: dto.read_only,
                default_limit: dto.default_limit,
                ssh_server_id: dto.ssh_server_id,
            };
            crate::modules::mongo_client::test_connection_raw(&input_ref).await
        }
        "kafka" => {
            let input_ref = SaveDbConnectionInput {
                id: if dto.id.is_empty() { None } else { Some(dto.id) },
                group_name: dto.group_name,
                name: dto.name,
                env_tag: dto.env_tag,
                db_type: dto.db_type,
                host: dto.host,
                port: dto.port,
                database_name: dto.database_name,
                username: dto.username,
                password: Some(existing_pw),
                ssl_mode: dto.ssl_mode,
                read_only: dto.read_only,
                default_limit: dto.default_limit,
                ssh_server_id: dto.ssh_server_id,
            };
            crate::modules::kafka_client::test_connection_raw(&input_ref).await
        }
        other => Err(format!("不支持的数据库类型: {other}")),
    }
}

#[allow(dead_code)]
pub async fn test_connection(conn: &DbConnectionDto) -> Result<String, String> {
    let pw = security::load_secret(&format!("db:{}", conn.id)).unwrap_or_default();
    let input = SaveDbConnectionInput {
        id: Some(conn.id.clone()),
        group_name: conn.group_name.clone(),
        name: conn.name.clone(),
        env_tag: conn.env_tag.clone(),
        db_type: conn.db_type.clone(),
        host: conn.host.clone(),
        port: conn.port,
        database_name: conn.database_name.clone(),
        username: conn.username.clone(),
        password: Some(pw),
        ssl_mode: conn.ssl_mode.clone(),
        read_only: conn.read_only,
        default_limit: conn.default_limit,
        ssh_server_id: conn.ssh_server_id.clone(),
    };
    test_connection_raw(input).await
}

// ---------- List Databases (Navicat Level 2) ----------

pub async fn list_databases(conn: &DbConnectionDto) -> Result<Vec<DatabaseInfo>, String> {
    match conn.db_type.as_str() {
        "sqlite" => {
            let tables = introspect_sqlite(&conn.database_name).unwrap_or_default();
            Ok(vec![DatabaseInfo {
                name: "main".to_string(),
                charset: "UTF-8".to_string(),
                collation: "BINARY".to_string(),
                table_count: tables.len() as i64,
                is_system: false,
            }])
        }
        "mysql" => {
            let pool = connect_mysql(conn, None).await?;
            let schema_rows = sqlx::query(
                "SELECT CAST(s.SCHEMA_NAME AS CHAR), CAST(s.DEFAULT_CHARACTER_SET_NAME AS CHAR),
                        CAST(s.DEFAULT_COLLATION_NAME AS CHAR),
                        CAST(COALESCE(t.cnt, 0) AS SIGNED)
                 FROM information_schema.SCHEMATA s
                 LEFT JOIN (
                     SELECT TABLE_SCHEMA, COUNT(*) AS cnt
                     FROM information_schema.TABLES
                     GROUP BY TABLE_SCHEMA
                 ) t ON t.TABLE_SCHEMA = s.SCHEMA_NAME
                 ORDER BY s.SCHEMA_NAME",
            )
            .fetch_all(&pool)
            .await
            .map_err(|e| format!("查询数据库列表失败: {e}"))?;

            let mut list: Vec<DatabaseInfo> = schema_rows
                .into_iter()
                .map(|r| {
                    let name = get_str_mysql(&r, 0);
                    let is_system = matches!(
                        name.as_str(),
                        "information_schema" | "mysql" | "performance_schema" | "sys"
                    );
                    DatabaseInfo {
                        name,
                        charset: get_str_mysql(&r, 1),
                        collation: get_str_mysql(&r, 2),
                        table_count: r.try_get::<i64, _>(3).unwrap_or(0),
                        is_system,
                    }
                })
                .collect();
            pool.close().await;
            list.sort_by(|a, b| a.is_system.cmp(&b.is_system).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
            Ok(list)
        }
        "postgres" => {
            let pool = connect_pg(conn, None).await?;
            let rows = sqlx::query(
                "SELECT datname, pg_encoding_to_char(encoding), datcollate
                 FROM pg_database
                 WHERE datistemplate = false
                 ORDER BY datname",
            )
            .fetch_all(&pool)
            .await
            .map_err(|e| format!("查询数据库列表失败: {e}"))?;
            let mut list: Vec<DatabaseInfo> = rows
                .into_iter()
                .map(|r| {
                    let name: String = r.try_get(0).unwrap_or_default();
                    let is_system = matches!(name.as_str(), "postgres");
                    DatabaseInfo {
                        name,
                        charset: r.try_get(1).unwrap_or_default(),
                        collation: r.try_get(2).unwrap_or_default(),
                        table_count: -1,
                        is_system,
                    }
                })
                .collect();
            pool.close().await;
            list.sort_by(|a, b| a.is_system.cmp(&b.is_system).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
            Ok(list)
        }
        "clickhouse" => {
            let (_, rows) = ch_query_json_compact(
                conn,
                None,
                "SELECT name, engine FROM system.databases ORDER BY name",
            )
            .await?;
            let (_, cnt_rows) = ch_query_json_compact(
                conn,
                None,
                "SELECT database, count() FROM system.tables GROUP BY database",
            )
            .await
            .unwrap_or_default();
            let mut cnt_map: HashMap<String, i64> = HashMap::new();
            for r in cnt_rows {
                if r.len() >= 2 {
                    let db = json_cell_str(&r[0]);
                    let c = json_cell_str(&r[1]).parse::<i64>().unwrap_or(0);
                    cnt_map.insert(db, c);
                }
            }
            let mut list: Vec<DatabaseInfo> = rows
                .into_iter()
                .filter_map(|r| {
                    let name = json_cell_str(r.first()?);
                    let engine = r.get(1).map(json_cell_str).unwrap_or_default();
                    let is_system = matches!(name.as_str(), "system" | "INFORMATION_SCHEMA" | "information_schema");
                    let table_count = *cnt_map.get(&name).unwrap_or(&0);
                    Some(DatabaseInfo {
                        name,
                        charset: "UTF-8".to_string(),
                        collation: engine,
                        table_count,
                        is_system,
                    })
                })
                .collect();
            list.sort_by(|a, b| a.is_system.cmp(&b.is_system).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
            Ok(list)
        }
        "sqlserver" => crate::modules::mssql_client::list_databases(conn).await,
        "redis" | "mqtt" | "mongodb" | "kafka" => Ok(vec![]),
        other => Err(format!("不支持的数据库类型: {other}")),
    }
}

// ---------- Introspect Objects (Navicat Level 3/4) ----------

pub fn introspect_sqlite(path: &str) -> Result<Vec<TableMeta>, String> {
    let conn = Connection::open(path).map_err(|e| format!("打开 SQLite 文件失败: {e}"))?;
    let mut stmt = conn
        .prepare(
            "SELECT name, type, COALESCE(sql, '') FROM sqlite_master
             WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'
             ORDER BY type, name",
        )
        .map_err(|e| e.to_string())?;

    let items: Vec<(String, String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(|e| e.to_string())?
        .flatten()
        .collect();

    let mut tables = Vec::new();
    for (name, obj_type, ddl) in items {
        let safe_name = name.replace('"', "\"\"");
        let mut col_stmt = conn
            .prepare(&format!("PRAGMA table_info(\"{safe_name}\")"))
            .map_err(|e| e.to_string())?;
        let columns: Vec<ColumnMeta> = col_stmt
            .query_map([], |r| {
                Ok(ColumnMeta {
                    name: r.get(1)?,
                    data_type: r.get::<_, Option<String>>(2)?.unwrap_or_else(|| "ANY".to_string()),
                    nullable: r.get::<_, i64>(3)? == 0,
                    default_value: r.get::<_, Option<String>>(4)?.unwrap_or_default(),
                    is_primary_key: r.get::<_, i64>(5)? > 0,
                    comment: String::new(),
                    extra: String::new(),
                })
            })
            .map_err(|e| e.to_string())?
            .flatten()
            .collect();

        let row_estimate = if obj_type == "table" {
            conn.query_row(&format!("SELECT COUNT(*) FROM \"{safe_name}\""), [], |r| r.get::<_, i64>(0)).ok()
        } else {
            None
        };

        tables.push(TableMeta {
            schema_name: "main".to_string(),
            name,
            object_type: obj_type,
            comment: String::new(),
            row_estimate,
            engine: "SQLite".to_string(),
            ddl,
            columns,
        });
    }
    Ok(tables)
}

pub async fn introspect_database_objects(
    conn: &DbConnectionDto,
    database_name: &str,
) -> Result<(Vec<TableMeta>, Vec<TableMeta>, Vec<RoutineMeta>), String> {
    match conn.db_type.as_str() {
        "sqlite" => {
            let path = conn.database_name.clone();
            let all = tokio::task::spawn_blocking(move || introspect_sqlite(&path))
                .await
                .map_err(|e| e.to_string())??;
            let (views, tables): (Vec<_>, Vec<_>) =
                all.into_iter().partition(|t| t.object_type == "view");
            Ok((tables, views, vec![]))
        }
        "mysql" => {
            let pool = connect_mysql(conn, Some(database_name)).await?;
            let tbl_rows = sqlx::query(
                "SELECT CAST(TABLE_SCHEMA AS CHAR), CAST(TABLE_NAME AS CHAR), CAST(TABLE_TYPE AS CHAR),
                        CAST(COALESCE(TABLE_COMMENT, '') AS CHAR),
                        CAST(COALESCE(TABLE_ROWS, 0) AS SIGNED), CAST(COALESCE(ENGINE, '') AS CHAR)
                 FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = ?
                 ORDER BY TABLE_NAME",
            )
            .bind(database_name)
            .fetch_all(&pool)
            .await
            .map_err(|e| format!("查询表列表失败: {e}"))?;

            let col_rows = sqlx::query(
                "SELECT CAST(TABLE_NAME AS CHAR), CAST(COLUMN_NAME AS CHAR), CAST(COLUMN_TYPE AS CHAR),
                        CAST(IS_NULLABLE AS CHAR), CAST(COALESCE(COLUMN_KEY, '') AS CHAR),
                        CAST(COALESCE(COLUMN_DEFAULT, '') AS CHAR), CAST(COALESCE(COLUMN_COMMENT, '') AS CHAR),
                        CAST(COALESCE(EXTRA, '') AS CHAR)
                 FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = ?
                 ORDER BY TABLE_NAME, ORDINAL_POSITION",
            )
            .bind(database_name)
            .fetch_all(&pool)
            .await
            .map_err(|e| format!("查询字段列表失败: {e}"))?;

            let routine_rows = sqlx::query(
                "SELECT CAST(ROUTINE_NAME AS CHAR), CAST(ROUTINE_TYPE AS CHAR),
                        CAST(COALESCE(DTD_IDENTIFIER, '') AS CHAR), CAST(COALESCE(ROUTINE_COMMENT, '') AS CHAR)
                 FROM information_schema.ROUTINES
                 WHERE ROUTINE_SCHEMA = ?
                 ORDER BY ROUTINE_TYPE, ROUTINE_NAME",
            )
            .bind(database_name)
            .fetch_all(&pool)
            .await
            .unwrap_or_default();

            let mut cols_map: HashMap<String, Vec<ColumnMeta>> = HashMap::new();
            for r in col_rows {
                let tname = get_str_mysql(&r, 0);
                let col_key = get_str_mysql(&r, 4).to_uppercase();
                let is_nullable = get_str_mysql(&r, 3).to_uppercase() == "YES";
                cols_map.entry(tname).or_default().push(ColumnMeta {
                    name: get_str_mysql(&r, 1),
                    data_type: get_str_mysql(&r, 2),
                    nullable: is_nullable,
                    is_primary_key: col_key == "PRI",
                    default_value: get_str_mysql(&r, 5),
                    comment: get_str_mysql(&r, 6),
                    extra: get_str_mysql(&r, 7),
                });
            }

            let mut tables = Vec::new();
            let mut views = Vec::new();
            for r in tbl_rows {
                let schema = get_str_mysql(&r, 0);
                let name = get_str_mysql(&r, 1);
                let ttype = get_str_mysql(&r, 2);
                let comment = get_str_mysql(&r, 3);
                let rows_est: i64 = r.try_get(4).unwrap_or(0);
                let engine = get_str_mysql(&r, 5);
                let is_view = ttype.to_uppercase().contains("VIEW");
                let meta = TableMeta {
                    schema_name: schema,
                    name: name.clone(),
                    object_type: if is_view { "view".into() } else { "table".into() },
                    comment,
                    row_estimate: if is_view { None } else { Some(rows_est) },
                    engine,
                    ddl: String::new(),
                    columns: cols_map.remove(&name).unwrap_or_default(),
                };
                if is_view {
                    views.push(meta);
                } else {
                    tables.push(meta);
                }
            }

            let routines: Vec<RoutineMeta> = routine_rows
                .into_iter()
                .map(|r| RoutineMeta {
                    name: get_str_mysql(&r, 0),
                    routine_type: get_str_mysql(&r, 1),
                    return_type: get_str_mysql(&r, 2),
                    comment: get_str_mysql(&r, 3),
                })
                .collect();

            pool.close().await;
            Ok((tables, views, routines))
        }
        "postgres" => {
            let pool = connect_pg(conn, Some(database_name)).await?;
            let tbl_rows = sqlx::query(
                "SELECT table_schema, table_name, table_type
                 FROM information_schema.tables
                 WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
                 ORDER BY CASE WHEN table_schema = 'public' THEN 0 ELSE 1 END, table_schema, table_name",
            )
            .fetch_all(&pool)
            .await
            .map_err(|e| format!("查询表列表失败: {e}"))?;

            let col_rows = sqlx::query(
                "SELECT table_schema, table_name, column_name, data_type, is_nullable, COALESCE(column_default, '')
                 FROM information_schema.columns
                 WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
                 ORDER BY table_schema, table_name, ordinal_position",
            )
            .fetch_all(&pool)
            .await
            .map_err(|e| format!("查询字段列表失败: {e}"))?;

            let desc_rows = sqlx::query(
                "SELECT n.nspname, c.relname, COALESCE(a.attname, ''), COALESCE(d.description, '')
                 FROM pg_catalog.pg_description d
                 JOIN pg_catalog.pg_class c ON c.oid = d.objoid
                 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                 LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.objsubid
                 WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')",
            )
            .fetch_all(&pool)
            .await
            .unwrap_or_default();

            let mut tbl_comments: HashMap<(String, String), String> = HashMap::new();
            let mut col_comments: HashMap<(String, String, String), String> = HashMap::new();
            for r in desc_rows {
                let s: String = r.try_get(0).unwrap_or_default();
                let t: String = r.try_get(1).unwrap_or_default();
                let c: String = r.try_get(2).unwrap_or_default();
                let d: String = r.try_get(3).unwrap_or_default();
                if c.is_empty() {
                    tbl_comments.insert((s, t), d);
                } else {
                    col_comments.insert((s, t, c), d);
                }
            }

            let pk_rows = sqlx::query(
                "SELECT tc.table_schema, tc.table_name, kcu.column_name
                 FROM information_schema.table_constraints tc
                 JOIN information_schema.key_column_usage kcu
                   ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
                 WHERE tc.constraint_type = 'PRIMARY KEY'",
            )
            .fetch_all(&pool)
            .await
            .unwrap_or_default();

            let mut pk_set = std::collections::HashSet::new();
            for r in pk_rows {
                let s: String = r.try_get(0).unwrap_or_default();
                let t: String = r.try_get(1).unwrap_or_default();
                let c: String = r.try_get(2).unwrap_or_default();
                pk_set.insert((s, t, c));
            }

            let routine_rows = sqlx::query(
                "SELECT routine_name, routine_type, COALESCE(data_type, '')
                 FROM information_schema.routines
                 WHERE routine_schema NOT IN ('pg_catalog', 'information_schema')
                 ORDER BY routine_name",
            )
            .fetch_all(&pool)
            .await
            .unwrap_or_default();

            let mut cols_map: HashMap<(String, String), Vec<ColumnMeta>> = HashMap::new();
            for r in col_rows {
                let s: String = r.try_get(0).unwrap_or_default();
                let t: String = r.try_get(1).unwrap_or_default();
                let c: String = r.try_get(2).unwrap_or_default();
                let is_pk = pk_set.contains(&(s.clone(), t.clone(), c.clone()));
                let comment = col_comments.remove(&(s.clone(), t.clone(), c.clone())).unwrap_or_default();
                cols_map.entry((s, t)).or_default().push(ColumnMeta {
                    name: c,
                    data_type: r.try_get(3).unwrap_or_default(),
                    nullable: r.try_get::<String, _>(4).unwrap_or_default() == "YES",
                    is_primary_key: is_pk,
                    default_value: r.try_get(5).unwrap_or_default(),
                    comment,
                    extra: String::new(),
                });
            }

            let mut tables = Vec::new();
            let mut views = Vec::new();
            for r in tbl_rows {
                let s: String = r.try_get(0).unwrap_or_default();
                let t: String = r.try_get(1).unwrap_or_default();
                let tt: String = r.try_get(2).unwrap_or_default();
                let display_name = if s == "public" { t.clone() } else { format!("{s}.{t}") };
                let is_view = tt.to_uppercase().contains("VIEW");
                let comment = tbl_comments.remove(&(s.clone(), t.clone())).unwrap_or_default();
                let meta = TableMeta {
                    schema_name: s.clone(),
                    name: display_name,
                    object_type: if is_view { "view".into() } else { "table".into() },
                    comment,
                    row_estimate: None,
                    engine: "PostgreSQL".to_string(),
                    ddl: String::new(),
                    columns: cols_map.remove(&(s, t)).unwrap_or_default(),
                };
                if is_view {
                    views.push(meta);
                } else {
                    tables.push(meta);
                }
            }

            let routines: Vec<RoutineMeta> = routine_rows
                .into_iter()
                .map(|r| RoutineMeta {
                    name: r.try_get(0).unwrap_or_default(),
                    routine_type: r.try_get(1).unwrap_or_default(),
                    return_type: r.try_get(2).unwrap_or_default(),
                    comment: String::new(),
                })
                .collect();

            pool.close().await;
            Ok((tables, views, routines))
        }
        "clickhouse" => {
            let safe_db = database_name.replace('\'', "''");
            let (_, tbl_rows) = ch_query_json_compact(
                conn,
                Some(database_name),
                &format!(
                    "SELECT name, engine, total_rows, comment FROM system.tables WHERE database = '{safe_db}' ORDER BY name"
                ),
            )
            .await?;
            let (_, col_rows) = ch_query_json_compact(
                conn,
                Some(database_name),
                &format!(
                    "SELECT table, name, type, default_expression, comment, is_in_primary_key FROM system.columns WHERE database = '{safe_db}' ORDER BY table, position"
                ),
            )
            .await
            .unwrap_or_default();
            let mut cols_map: HashMap<String, Vec<ColumnMeta>> = HashMap::new();
            for r in col_rows {
                if r.len() < 6 {
                    continue;
                }
                let tname = json_cell_str(&r[0]);
                let dtype = json_cell_str(&r[2]);
                let nullable = dtype.starts_with("Nullable(");
                let is_pk = json_cell_str(&r[5]) == "1";
                cols_map.entry(tname).or_default().push(ColumnMeta {
                    name: json_cell_str(&r[1]),
                    data_type: dtype,
                    nullable,
                    is_primary_key: is_pk,
                    default_value: json_cell_str(&r[3]),
                    comment: json_cell_str(&r[4]),
                    extra: String::new(),
                });
            }
            let mut tables = Vec::new();
            let mut views = Vec::new();
            for r in tbl_rows {
                if r.len() < 4 {
                    continue;
                }
                let name = json_cell_str(&r[0]);
                let engine = json_cell_str(&r[1]);
                let row_est = json_cell_str(&r[2]).parse::<i64>().ok();
                let comment = json_cell_str(&r[3]);
                let is_view = engine.to_uppercase().contains("VIEW");
                let meta = TableMeta {
                    schema_name: database_name.to_string(),
                    name: name.clone(),
                    object_type: if is_view { "view".into() } else { "table".into() },
                    comment,
                    row_estimate: row_est,
                    engine,
                    ddl: String::new(),
                    columns: cols_map.remove(&name).unwrap_or_default(),
                };
                if is_view {
                    views.push(meta);
                } else {
                    tables.push(meta);
                }
            }
            Ok((tables, views, vec![]))
        }
        "sqlserver" => crate::modules::mssql_client::introspect_database_objects(conn, database_name).await,
        other => Err(format!("不支持的数据库类型: {other}")),
    }
}

// ---------- Table Structure Detail (Design Table Tab) ----------

pub async fn get_table_structure(
    conn: &DbConnectionDto,
    database_name: &str,
    table_name: &str,
) -> Result<TableStructureDetail, String> {
    match conn.db_type.as_str() {
        "sqlite" => {
            let path = conn.database_name.clone();
            let tname = table_name.to_string();
            let dbname = database_name.to_string();
            tokio::task::spawn_blocking(move || {
                let c = Connection::open(&path).map_err(|e| e.to_string())?;
                let safe = tname.replace('"', "\"\"");
                let (obj_type, ddl): (String, String) = c
                    .query_row(
                        "SELECT type, COALESCE(sql, '') FROM sqlite_master WHERE name = ?1",
                        [&tname],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .unwrap_or_else(|_| ("table".into(), String::new()));

                let mut col_stmt = c.prepare(&format!("PRAGMA table_info(\"{safe}\")")).map_err(|e| e.to_string())?;
                let columns: Vec<ColumnMeta> = col_stmt
                    .query_map([], |r| {
                        Ok(ColumnMeta {
                            name: r.get(1)?,
                            data_type: r.get::<_, Option<String>>(2)?.unwrap_or_else(|| "ANY".into()),
                            nullable: r.get::<_, i64>(3)? == 0,
                            default_value: r.get::<_, Option<String>>(4)?.unwrap_or_default(),
                            is_primary_key: r.get::<_, i64>(5)? > 0,
                            comment: String::new(),
                            extra: String::new(),
                        })
                    })
                    .map_err(|e| e.to_string())?
                    .flatten()
                    .collect();

                let mut idx_list_stmt = c.prepare(&format!("PRAGMA index_list(\"{safe}\")")).map_err(|e| e.to_string())?;
                let raw_idxs: Vec<(String, bool, String)> = idx_list_stmt
                    .query_map([], |r| {
                        Ok((
                            r.get::<_, String>(1)?,
                            r.get::<_, i64>(2)? != 0,
                            r.get::<_, String>(3)?,
                        ))
                    })
                    .map_err(|e| e.to_string())?
                    .flatten()
                    .collect();
                let mut indexes = Vec::new();
                for (iname, unique, origin) in raw_idxs {
                    let safe_i = iname.replace('"', "\"\"");
                    let mut cols = Vec::new();
                    if let Ok(mut ist) = c.prepare(&format!("PRAGMA index_info(\"{safe_i}\")")) {
                        if let Ok(iter) = ist.query_map([], |r| r.get::<_, String>(2)) {
                            cols = iter.flatten().collect();
                        }
                    }
                    indexes.push(IndexMeta {
                        name: iname,
                        columns: cols,
                        unique,
                        index_type: origin,
                    });
                }

                let mut fk_stmt = c.prepare(&format!("PRAGMA foreign_key_list(\"{safe}\")")).map_err(|e| e.to_string())?;
                let foreign_keys: Vec<ForeignKeyMeta> = fk_stmt
                    .query_map([], |r| {
                        Ok(ForeignKeyMeta {
                            name: format!("fk_{}", r.get::<_, i64>(0)?),
                            column: r.get(3)?,
                            ref_table: r.get(2)?,
                            ref_column: r.get(4)?,
                        })
                    })
                    .map_err(|e| e.to_string())?
                    .flatten()
                    .collect();

                Ok(TableStructureDetail {
                    database_name: dbname,
                    table_name: tname,
                    object_type: obj_type,
                    engine: "SQLite".into(),
                    collation: "BINARY".into(),
                    comment: String::new(),
                    columns,
                    indexes,
                    foreign_keys,
                    ddl,
                })
            })
            .await
            .map_err(|e| e.to_string())?
        }
        "mysql" => {
            let pool = connect_mysql(conn, Some(database_name)).await?;
            let meta_row = sqlx::query(
                "SELECT CAST(TABLE_TYPE AS CHAR), CAST(COALESCE(ENGINE, '') AS CHAR),
                        CAST(COALESCE(TABLE_COLLATION, '') AS CHAR), CAST(COALESCE(TABLE_COMMENT, '') AS CHAR)
                 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?",
            )
            .bind(database_name)
            .bind(table_name)
            .fetch_optional(&pool)
            .await
            .map_err(|e| e.to_string())?;
            let (obj_type, engine, collation, comment) = meta_row
                .map(|r| {
                    let tt = get_str_mysql(&r, 0);
                    (
                        if tt.to_uppercase().contains("VIEW") { "view".into() } else { "table".into() },
                        get_str_mysql(&r, 1),
                        get_str_mysql(&r, 2),
                        get_str_mysql(&r, 3),
                    )
                })
                .unwrap_or_else(|| ("table".into(), String::new(), String::new(), String::new()));

            let col_rows = sqlx::query(
                "SELECT CAST(COLUMN_NAME AS CHAR), CAST(COLUMN_TYPE AS CHAR), CAST(IS_NULLABLE AS CHAR),
                        CAST(COALESCE(COLUMN_KEY, '') AS CHAR), CAST(COALESCE(COLUMN_DEFAULT, '') AS CHAR),
                        CAST(COALESCE(COLUMN_COMMENT, '') AS CHAR), CAST(COALESCE(EXTRA, '') AS CHAR)
                 FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
                 ORDER BY ORDINAL_POSITION",
            )
            .bind(database_name)
            .bind(table_name)
            .fetch_all(&pool)
            .await
            .map_err(|e| e.to_string())?;
            let columns: Vec<ColumnMeta> = col_rows
                .into_iter()
                .map(|r| ColumnMeta {
                    name: get_str_mysql(&r, 0),
                    data_type: get_str_mysql(&r, 1),
                    nullable: get_str_mysql(&r, 2).to_uppercase() == "YES",
                    is_primary_key: get_str_mysql(&r, 3).to_uppercase() == "PRI",
                    default_value: get_str_mysql(&r, 4),
                    comment: get_str_mysql(&r, 5),
                    extra: get_str_mysql(&r, 6),
                })
                .collect();

            let idx_rows = sqlx::query(
                "SELECT CAST(INDEX_NAME AS CHAR), CAST(NON_UNIQUE AS SIGNED),
                        CAST(COLUMN_NAME AS CHAR), CAST(COALESCE(INDEX_TYPE, '') AS CHAR)
                 FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
                 ORDER BY INDEX_NAME, SEQ_IN_INDEX",
            )
            .bind(database_name)
            .bind(table_name)
            .fetch_all(&pool)
            .await
            .unwrap_or_default();
            let mut idx_map: HashMap<String, IndexMeta> = HashMap::new();
            for r in idx_rows {
                let name = get_str_mysql(&r, 0);
                let non_uniq: i64 = r.try_get(1).unwrap_or(1);
                let col = get_str_mysql(&r, 2);
                let itype = get_str_mysql(&r, 3);
                let entry = idx_map.entry(name.clone()).or_insert(IndexMeta {
                    name,
                    columns: Vec::new(),
                    unique: non_uniq == 0,
                    index_type: itype,
                });
                entry.columns.push(col);
            }
            let mut indexes: Vec<IndexMeta> = idx_map.into_values().collect();
            indexes.sort_by(|a, b| a.name.cmp(&b.name));

            let fk_rows = sqlx::query(
                "SELECT CAST(CONSTRAINT_NAME AS CHAR), CAST(COLUMN_NAME AS CHAR),
                        CAST(REFERENCED_TABLE_NAME AS CHAR), CAST(REFERENCED_COLUMN_NAME AS CHAR)
                 FROM information_schema.KEY_COLUMN_USAGE
                 WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL",
            )
            .bind(database_name)
            .bind(table_name)
            .fetch_all(&pool)
            .await
            .unwrap_or_default();
            let foreign_keys: Vec<ForeignKeyMeta> = fk_rows
                .into_iter()
                .map(|r| ForeignKeyMeta {
                    name: get_str_mysql(&r, 0),
                    column: get_str_mysql(&r, 1),
                    ref_table: get_str_mysql(&r, 2),
                    ref_column: get_str_mysql(&r, 3),
                })
                .collect();

            let q_db = quote_ident("mysql", database_name);
            let q_tbl = quote_ident("mysql", table_name);
            let ddl_sql = if obj_type == "view" {
                format!("SHOW CREATE VIEW {q_db}.{q_tbl}")
            } else {
                format!("SHOW CREATE TABLE {q_db}.{q_tbl}")
            };
            let ddl = sqlx::query(&ddl_sql)
                .fetch_optional(&pool)
                .await
                .ok()
                .flatten()
                .map(|r| get_str_mysql(&r, 1))
                .unwrap_or_default();

            pool.close().await;
            Ok(TableStructureDetail {
                database_name: database_name.to_string(),
                table_name: table_name.to_string(),
                object_type: obj_type,
                engine,
                collation,
                comment,
                columns,
                indexes,
                foreign_keys,
                ddl,
            })
        }
        "postgres" => {
            let pool = connect_pg(conn, Some(database_name)).await?;
            let (schema, tbl) = split_pg_table(table_name);
            let col_rows = sqlx::query(
                "SELECT column_name, data_type, is_nullable, COALESCE(column_default, '')
                 FROM information_schema.columns
                 WHERE table_schema = $1 AND table_name = $2
                 ORDER BY ordinal_position",
            )
            .bind(schema)
            .bind(tbl)
            .fetch_all(&pool)
            .await
            .map_err(|e| e.to_string())?;

            let desc_rows = sqlx::query(
                "SELECT COALESCE(a.attname, ''), COALESCE(d.description, '')
                 FROM pg_catalog.pg_description d
                 JOIN pg_catalog.pg_class c ON c.oid = d.objoid
                 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                 LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.objsubid
                 WHERE n.nspname = $1 AND c.relname = $2",
            )
            .bind(schema)
            .bind(tbl)
            .fetch_all(&pool)
            .await
            .unwrap_or_default();
            let mut pg_tbl_comment = String::new();
            let mut pg_col_comments: HashMap<String, String> = HashMap::new();
            for r in desc_rows {
                let cn: String = r.try_get(0).unwrap_or_default();
                let ds: String = r.try_get(1).unwrap_or_default();
                if cn.is_empty() {
                    pg_tbl_comment = ds;
                } else {
                    pg_col_comments.insert(cn, ds);
                }
            }

            let pk_rows = sqlx::query(
                "SELECT kcu.column_name
                 FROM information_schema.table_constraints tc
                 JOIN information_schema.key_column_usage kcu
                   ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
                 WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = $1 AND tc.table_name = $2",
            )
            .bind(schema)
            .bind(tbl)
            .fetch_all(&pool)
            .await
            .unwrap_or_default();
            let pks: std::collections::HashSet<String> =
                pk_rows.into_iter().filter_map(|r| r.try_get(0).ok()).collect();

            let columns: Vec<ColumnMeta> = col_rows
                .into_iter()
                .map(|r| {
                    let name: String = r.try_get(0).unwrap_or_default();
                    ColumnMeta {
                        is_primary_key: pks.contains(&name),
                        comment: pg_col_comments.remove(&name).unwrap_or_default(),
                        name,
                        data_type: r.try_get(1).unwrap_or_default(),
                        nullable: r.try_get::<String, _>(2).unwrap_or_default() == "YES",
                        default_value: r.try_get(3).unwrap_or_default(),
                        extra: String::new(),
                    }
                })
                .collect();

            let idx_rows = sqlx::query(
                "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = $2",
            )
            .bind(schema)
            .bind(tbl)
            .fetch_all(&pool)
            .await
            .unwrap_or_default();
            let indexes: Vec<IndexMeta> = idx_rows
                .into_iter()
                .map(|r| {
                    let name: String = r.try_get(0).unwrap_or_default();
                    let def: String = r.try_get(1).unwrap_or_default();
                    IndexMeta {
                        name,
                        columns: vec![def.clone()],
                        unique: def.to_uppercase().contains("UNIQUE"),
                        index_type: "BTREE".into(),
                    }
                })
                .collect();

            let col_lines: Vec<String> = columns
                .iter()
                .map(|c| {
                    let mut line = format!("  \"{}\" {}", c.name, c.data_type);
                    if !c.nullable {
                        line.push_str(" NOT NULL");
                    }
                    if !c.default_value.is_empty() {
                        line.push_str(&format!(" DEFAULT {}", c.default_value));
                    }
                    line
                })
                .collect();
            let ddl = format!("CREATE TABLE \"{schema}\".\"{tbl}\" (\n{}\n);", col_lines.join(",\n"));

            pool.close().await;
            Ok(TableStructureDetail {
                database_name: database_name.to_string(),
                table_name: table_name.to_string(),
                object_type: "table".into(),
                engine: "PostgreSQL".into(),
                collation: String::new(),
                comment: pg_tbl_comment,
                columns,
                indexes,
                foreign_keys: vec![],
                ddl,
            })
        }
        "clickhouse" => {
            let safe_db = database_name.replace('\'', "''");
            let safe_tbl = table_name.replace('\'', "''");
            let (_, col_rows) = ch_query_json_compact(
                conn,
                Some(database_name),
                &format!(
                    "SELECT name, type, default_expression, comment, is_in_primary_key FROM system.columns WHERE database = '{safe_db}' AND table = '{safe_tbl}' ORDER BY position"
                ),
            )
            .await?;
            let columns: Vec<ColumnMeta> = col_rows
                .into_iter()
                .filter(|r| r.len() >= 5)
                .map(|r| {
                    let dt = json_cell_str(&r[1]);
                    ColumnMeta {
                        name: json_cell_str(&r[0]),
                        nullable: dt.starts_with("Nullable("),
                        data_type: dt,
                        default_value: json_cell_str(&r[2]),
                        comment: json_cell_str(&r[3]),
                        is_primary_key: json_cell_str(&r[4]) == "1",
                        extra: String::new(),
                    }
                })
                .collect();
            let pw = security::load_secret(&format!("db:{}", conn.id)).unwrap_or_default();
            let ddl = ch_exec_text(
                conn,
                &pw,
                Some(database_name),
                &format!("SHOW CREATE TABLE {}.{}", quote_ident("clickhouse", database_name), quote_ident("clickhouse", table_name)),
            )
            .await
            .unwrap_or_default();
            let meta = ch_query_json_compact(
                conn,
                Some(database_name),
                &format!("SELECT engine, comment FROM system.tables WHERE database = '{safe_db}' AND name = '{safe_tbl}'"),
            )
            .await
            .ok();
            let (engine, comment) = meta
                .and_then(|(_, rows)| rows.into_iter().next())
                .map(|r| (r.first().map(json_cell_str).unwrap_or_default(), r.get(1).map(json_cell_str).unwrap_or_default()))
                .unwrap_or_default();
            Ok(TableStructureDetail {
                database_name: database_name.to_string(),
                table_name: table_name.to_string(),
                object_type: if engine.to_uppercase().contains("VIEW") { "view".into() } else { "table".into() },
                engine,
                collation: String::new(),
                comment,
                columns,
                indexes: vec![],
                foreign_keys: vec![],
                ddl,
            })
        }
        "sqlserver" => crate::modules::mssql_client::get_table_structure(conn, database_name, table_name).await,
        other => Err(format!("不支持的数据库类型: {other}")),
    }
}

// ---------- Paginated Table Data Grid ----------

pub async fn get_table_data(
    conn: &DbConnectionDto,
    database_name: &str,
    table_name: &str,
    page: i64,
    page_size: i64,
    order_by: Option<&str>,
    order_dir: Option<&str>,
    where_filter: Option<&str>,
) -> Result<TableDataResult, String> {
    let pg = page.max(1);
    let ps = page_size.clamp(10, 2000);
    let offset = (pg - 1) * ps;
    let dir = if order_dir.unwrap_or("ASC").eq_ignore_ascii_case("DESC") {
        "DESC"
    } else {
        "ASC"
    };
    let safe_where = validate_where_filter(where_filter.unwrap_or(""))?;
    let where_clause = if safe_where.is_empty() {
        String::new()
    } else {
        format!(" WHERE {safe_where}")
    };

    let structure = get_table_structure(conn, database_name, table_name).await?;
    let order_clause = match order_by.filter(|s| !s.trim().is_empty()) {
        Some(col) if structure.columns.iter().any(|c| c.name == col) => {
            format!(" ORDER BY {} {dir}", quote_ident(&conn.db_type, col))
        }
        _ => String::new(),
    };

    let started = Instant::now();
    match conn.db_type.as_str() {
        "sqlite" => {
            let path = conn.database_name.clone();
            let q_tbl = quote_ident("sqlite", table_name);
            let count_sql = format!("SELECT COUNT(*) FROM {q_tbl}{where_clause}");
            let data_sql = format!("SELECT * FROM {q_tbl}{where_clause}{order_clause} LIMIT {ps} OFFSET {offset}");
            let (total_count, rows) = tokio::task::spawn_blocking(move || -> Result<(i64, Vec<Vec<JsonValue>>), String> {
                let c = Connection::open(&path).map_err(|e| e.to_string())?;
                let total: i64 = c.query_row(&count_sql, [], |r| r.get(0)).map_err(|e| e.to_string())?;
                let mut stmt = c.prepare(&data_sql).map_err(|e| format!("查询失败: {e}"))?;
                let cols = stmt.column_count();
                let mut iter = stmt.query([]).map_err(|e| e.to_string())?;
                let mut rows = Vec::new();
                while let Some(row) = iter.next().map_err(|e| e.to_string())? {
                    let mut vals = Vec::with_capacity(cols);
                    for i in 0..cols {
                        vals.push(sqlite_val_to_json(row.get_ref(i).map_err(|e| e.to_string())?));
                    }
                    rows.push(vals);
                }
                Ok((total, rows))
            })
            .await
            .map_err(|e| e.to_string())??;

            Ok(TableDataResult {
                database_name: database_name.to_string(),
                table_name: table_name.to_string(),
                columns: structure.columns,
                rows,
                total_count,
                page: pg,
                page_size: ps,
                execution_ms: started.elapsed().as_millis() as u64,
            })
        }
        "mysql" => {
            let pool = connect_mysql(conn, Some(database_name)).await?;
            let q_tbl = format!("{}.{}", quote_ident("mysql", database_name), quote_ident("mysql", table_name));
            let count_sql = format!("SELECT COUNT(*) FROM {q_tbl}{where_clause}");
            let data_sql = format!("SELECT * FROM {q_tbl}{where_clause}{order_clause} LIMIT {ps} OFFSET {offset}");
            let total_count: i64 = sqlx::query_scalar(&count_sql)
                .fetch_one(&pool)
                .await
                .map_err(|e| format!("统计行数失败: {e}"))?;
            let fetched = sqlx::query(&data_sql)
                .fetch_all(&pool)
                .await
                .map_err(|e| format!("读取表数据失败: {e}"))?;
            let col_count = fetched.first().map(|r| r.columns().len()).unwrap_or(structure.columns.len());
            let mut rows = Vec::with_capacity(fetched.len());
            for r in fetched {
                let mut vals = Vec::with_capacity(col_count);
                for i in 0..col_count {
                    vals.push(mysql_cell(&r, i));
                }
                rows.push(vals);
            }
            pool.close().await;
            Ok(TableDataResult {
                database_name: database_name.to_string(),
                table_name: table_name.to_string(),
                columns: structure.columns,
                rows,
                total_count,
                page: pg,
                page_size: ps,
                execution_ms: started.elapsed().as_millis() as u64,
            })
        }
        "postgres" => {
            let pool = connect_pg(conn, Some(database_name)).await?;
            let q_tbl = qualify_pg_table(table_name);
            let count_sql = format!("SELECT COUNT(*) FROM {q_tbl}{where_clause}");
            let data_sql = format!("SELECT * FROM {q_tbl}{where_clause}{order_clause} LIMIT {ps} OFFSET {offset}");
            let total_count: i64 = sqlx::query_scalar(&count_sql)
                .fetch_one(&pool)
                .await
                .map_err(|e| format!("统计行数失败: {e}"))?;
            let fetched = sqlx::query(&data_sql)
                .fetch_all(&pool)
                .await
                .map_err(|e| format!("读取表数据失败: {e}"))?;
            let col_count = fetched.first().map(|r| r.columns().len()).unwrap_or(structure.columns.len());
            let mut rows = Vec::with_capacity(fetched.len());
            for r in fetched {
                let mut vals = Vec::with_capacity(col_count);
                for i in 0..col_count {
                    vals.push(pg_cell(&r, i));
                }
                rows.push(vals);
            }
            pool.close().await;
            Ok(TableDataResult {
                database_name: database_name.to_string(),
                table_name: table_name.to_string(),
                columns: structure.columns,
                rows,
                total_count,
                page: pg,
                page_size: ps,
                execution_ms: started.elapsed().as_millis() as u64,
            })
        }
        "clickhouse" => {
            let q_tbl = format!("{}.{}", quote_ident("clickhouse", database_name), quote_ident("clickhouse", table_name));
            let (_, cnt_rows) = ch_query_json_compact(conn, Some(database_name), &format!("SELECT count() FROM {q_tbl}{where_clause}")).await?;
            let total_count = cnt_rows
                .first()
                .and_then(|r| r.first())
                .map(json_cell_str)
                .and_then(|s| s.parse::<i64>().ok())
                .unwrap_or(0);
            let data_sql = format!("SELECT * FROM {q_tbl}{where_clause}{order_clause} LIMIT {ps} OFFSET {offset}");
            let (_, rows) = ch_query_json_compact(conn, Some(database_name), &data_sql).await?;
            Ok(TableDataResult {
                database_name: database_name.to_string(),
                table_name: table_name.to_string(),
                columns: structure.columns,
                rows,
                total_count,
                page: pg,
                page_size: ps,
                execution_ms: started.elapsed().as_millis() as u64,
            })
        }
        "sqlserver" => {
            crate::modules::mssql_client::get_table_data(
                conn,
                database_name,
                table_name,
                structure,
                pg,
                ps,
                &order_clause,
                &where_clause,
            )
            .await
        }
        other => Err(format!("不支持的数据库类型: {other}")),
    }
}

// ---------- Transactional Inline Table Edits ----------

fn build_where_pairs_sql(db_type: &str, pk: &HashMap<String, JsonValue>) -> String {
    pk.iter()
        .map(|(k, v)| {
            let qk = quote_ident(db_type, k);
            if v.is_null() {
                format!("{qk} IS NULL")
            } else {
                format!("{qk} = {}", json_to_sql_literal(db_type, v))
            }
        })
        .collect::<Vec<_>>()
        .join(" AND ")
}

pub async fn apply_table_edits(
    conn: &DbConnectionDto,
    database_name: &str,
    table_name: &str,
    batch: TableEditBatch,
) -> Result<ApplyEditsResult, String> {
    if conn.read_only {
        return Err("当前连接处于「只读保护」模式，无法提交数据修改。".to_string());
    }

    match conn.db_type.as_str() {
        "sqlite" => {
            let path = conn.database_name.clone();
            let q_tbl = quote_ident("sqlite", table_name);
            tokio::task::spawn_blocking(move || -> Result<ApplyEditsResult, String> {
                let mut c = Connection::open(&path).map_err(|e| e.to_string())?;
                let tx = c.transaction().map_err(|e| e.to_string())?;
                let (mut ins_cnt, mut upd_cnt, mut del_cnt) = (0u64, 0u64, 0u64);

                for row in batch.inserts {
                    if row.is_empty() {
                        continue;
                    }
                    let cols: Vec<String> = row.keys().cloned().collect();
                    let col_sql = cols.iter().map(|k| quote_ident("sqlite", k)).collect::<Vec<_>>().join(", ");
                    let ph_sql = (0..cols.len()).map(|_| "?").collect::<Vec<_>>().join(", ");
                    let vals: Vec<SqliteValue> = cols.iter().map(|k| json_to_sqlite_val(&row[k])).collect();
                    tx.execute(&format!("INSERT INTO {q_tbl} ({col_sql}) VALUES ({ph_sql})"), params_from_iter(vals))
                        .map_err(|e| format!("插入失败: {e}"))?;
                    ins_cnt += 1;
                }

                for op in batch.updates {
                    if op.pk.is_empty() || op.updates.is_empty() {
                        return Err("更新记录缺少定位条件".to_string());
                    }
                    let set_cols: Vec<String> = op.updates.keys().cloned().collect();
                    let set_sql = set_cols.iter().map(|k| format!("{} = ?", quote_ident("sqlite", k))).collect::<Vec<_>>().join(", ");
                    let mut where_parts = Vec::new();
                    let mut vals: Vec<SqliteValue> = set_cols.iter().map(|k| json_to_sqlite_val(&op.updates[k])).collect();
                    for (k, v) in &op.pk {
                        if v.is_null() {
                            where_parts.push(format!("{} IS NULL", quote_ident("sqlite", k)));
                        } else {
                            where_parts.push(format!("{} = ?", quote_ident("sqlite", k)));
                            vals.push(json_to_sqlite_val(v));
                        }
                    }
                    let where_sql = where_parts.join(" AND ");
                    let sql = if op.match_limit_one {
                        format!("UPDATE {q_tbl} SET {set_sql} WHERE rowid = (SELECT rowid FROM {q_tbl} WHERE {where_sql} LIMIT 1)")
                    } else {
                        format!("UPDATE {q_tbl} SET {set_sql} WHERE {where_sql}")
                    };
                    tx.execute(&sql, params_from_iter(vals))
                        .map_err(|e| format!("更新失败: {e}"))?;
                    upd_cnt += 1;
                }

                for del in batch.deletes {
                    if del.pk.is_empty() {
                        return Err("删除记录缺少定位条件".to_string());
                    }
                    let mut where_parts = Vec::new();
                    let mut vals: Vec<SqliteValue> = Vec::new();
                    for (k, v) in &del.pk {
                        if v.is_null() {
                            where_parts.push(format!("{} IS NULL", quote_ident("sqlite", k)));
                        } else {
                            where_parts.push(format!("{} = ?", quote_ident("sqlite", k)));
                            vals.push(json_to_sqlite_val(v));
                        }
                    }
                    let where_sql = where_parts.join(" AND ");
                    let sql = if del.match_limit_one {
                        format!("DELETE FROM {q_tbl} WHERE rowid = (SELECT rowid FROM {q_tbl} WHERE {where_sql} LIMIT 1)")
                    } else {
                        format!("DELETE FROM {q_tbl} WHERE {where_sql}")
                    };
                    tx.execute(&sql, params_from_iter(vals))
                        .map_err(|e| format!("删除失败: {e}"))?;
                    del_cnt += 1;
                }

                tx.commit().map_err(|e| format!("提交事务失败: {e}"))?;
                Ok(ApplyEditsResult {
                    inserted: ins_cnt,
                    updated: upd_cnt,
                    deleted: del_cnt,
                    message: format!("已提交：新增 {ins_cnt}、更新 {upd_cnt}、删除 {del_cnt}"),
                })
            })
            .await
            .map_err(|e| e.to_string())?
        }
        "mysql" => {
            let pool = connect_mysql(conn, Some(database_name)).await?;
            let q_tbl = format!("{}.{}", quote_ident("mysql", database_name), quote_ident("mysql", table_name));
            let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
            let (mut ins_cnt, mut upd_cnt, mut del_cnt) = (0u64, 0u64, 0u64);

            for row in batch.inserts {
                if row.is_empty() {
                    continue;
                }
                let cols: Vec<String> = row.keys().cloned().collect();
                let col_sql = cols.iter().map(|k| quote_ident("mysql", k)).collect::<Vec<_>>().join(", ");
                let val_sql = cols.iter().map(|k| json_to_sql_literal("mysql", &row[k])).collect::<Vec<_>>().join(", ");
                sqlx::query(&format!("INSERT INTO {q_tbl} ({col_sql}) VALUES ({val_sql})"))
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| format!("插入失败: {e}"))?;
                ins_cnt += 1;
            }
            for op in batch.updates {
                if op.pk.is_empty() || op.updates.is_empty() {
                    return Err("更新记录缺少定位条件".to_string());
                }
                let set_sql = op.updates.iter().map(|(k, v)| format!("{} = {}", quote_ident("mysql", k), json_to_sql_literal("mysql", v))).collect::<Vec<_>>().join(", ");
                let where_sql = build_where_pairs_sql("mysql", &op.pk);
                let lim = if op.match_limit_one { " LIMIT 1" } else { "" };
                sqlx::query(&format!("UPDATE {q_tbl} SET {set_sql} WHERE {where_sql}{lim}"))
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| format!("更新失败: {e}"))?;
                upd_cnt += 1;
            }
            for del in batch.deletes {
                if del.pk.is_empty() {
                    return Err("删除记录缺少定位条件".to_string());
                }
                let where_sql = build_where_pairs_sql("mysql", &del.pk);
                let lim = if del.match_limit_one { " LIMIT 1" } else { "" };
                sqlx::query(&format!("DELETE FROM {q_tbl} WHERE {where_sql}{lim}"))
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| format!("删除失败: {e}"))?;
                del_cnt += 1;
            }
            tx.commit().await.map_err(|e| format!("提交事务失败: {e}"))?;
            pool.close().await;
            Ok(ApplyEditsResult {
                inserted: ins_cnt,
                updated: upd_cnt,
                deleted: del_cnt,
                message: format!("已提交：新增 {ins_cnt}、更新 {upd_cnt}、删除 {del_cnt}"),
            })
        }
        "postgres" => {
            let pool = connect_pg(conn, Some(database_name)).await?;
            let q_tbl = qualify_pg_table(table_name);
            let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
            let (mut ins_cnt, mut upd_cnt, mut del_cnt) = (0u64, 0u64, 0u64);

            for row in batch.inserts {
                if row.is_empty() {
                    continue;
                }
                let cols: Vec<String> = row.keys().cloned().collect();
                let col_sql = cols.iter().map(|k| quote_ident("postgres", k)).collect::<Vec<_>>().join(", ");
                let val_sql = cols.iter().map(|k| json_to_sql_literal("postgres", &row[k])).collect::<Vec<_>>().join(", ");
                sqlx::query(&format!("INSERT INTO {q_tbl} ({col_sql}) VALUES ({val_sql})"))
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| format!("插入失败: {e}"))?;
                ins_cnt += 1;
            }
            for op in batch.updates {
                if op.pk.is_empty() || op.updates.is_empty() {
                    return Err("更新记录缺少定位条件".to_string());
                }
                let set_sql = op.updates.iter().map(|(k, v)| format!("{} = {}", quote_ident("postgres", k), json_to_sql_literal("postgres", v))).collect::<Vec<_>>().join(", ");
                let where_sql = build_where_pairs_sql("postgres", &op.pk);
                let sql = if op.match_limit_one {
                    format!("UPDATE {q_tbl} SET {set_sql} WHERE ctid = (SELECT ctid FROM {q_tbl} WHERE {where_sql} LIMIT 1)")
                } else {
                    format!("UPDATE {q_tbl} SET {set_sql} WHERE {where_sql}")
                };
                sqlx::query(&sql)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| format!("更新失败: {e}"))?;
                upd_cnt += 1;
            }
            for del in batch.deletes {
                if del.pk.is_empty() {
                    return Err("删除记录缺少定位条件".to_string());
                }
                let where_sql = build_where_pairs_sql("postgres", &del.pk);
                let sql = if del.match_limit_one {
                    format!("DELETE FROM {q_tbl} WHERE ctid = (SELECT ctid FROM {q_tbl} WHERE {where_sql} LIMIT 1)")
                } else {
                    format!("DELETE FROM {q_tbl} WHERE {where_sql}")
                };
                sqlx::query(&sql)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| format!("删除失败: {e}"))?;
                del_cnt += 1;
            }
            tx.commit().await.map_err(|e| format!("提交事务失败: {e}"))?;
            pool.close().await;
            Ok(ApplyEditsResult {
                inserted: ins_cnt,
                updated: upd_cnt,
                deleted: del_cnt,
                message: format!("已提交：新增 {ins_cnt}、更新 {upd_cnt}、删除 {del_cnt}"),
            })
        }
        "sqlserver" => {
            crate::modules::mssql_client::apply_table_edits(conn, database_name, table_name, batch).await
        }
        other => Err(format!("不支持的数据库类型: {other}")),
    }
}

pub async fn copy_table(
    conn: &DbConnectionDto,
    database_name: &str,
    table_name: &str,
    new_name: &str,
    with_data: bool,
) -> Result<String, String> {
    if conn.read_only {
        return Err("只读连接不允许复制表".to_string());
    }
    let sql = match conn.db_type.as_str() {
        "mysql" => {
            let src = format!("{}.{}", quote_ident("mysql", database_name), quote_ident("mysql", table_name));
            let dst = format!("{}.{}", quote_ident("mysql", database_name), quote_ident("mysql", new_name));
            if with_data {
                format!("CREATE TABLE {dst} LIKE {src}; INSERT INTO {dst} SELECT * FROM {src};")
            } else {
                format!("CREATE TABLE {dst} LIKE {src};")
            }
        }
        "postgres" => {
            let src = qualify_pg_table(table_name);
            let dst = quote_ident("postgres", new_name);
            if with_data {
                format!("CREATE TABLE {dst} AS TABLE {src};")
            } else {
                format!("CREATE TABLE {dst} (LIKE {src} INCLUDING ALL);")
            }
        }
        "sqlite" => {
            let src = quote_ident("sqlite", table_name);
            let dst = quote_ident("sqlite", new_name);
            if with_data {
                format!("CREATE TABLE {dst} AS SELECT * FROM {src};")
            } else {
                format!("CREATE TABLE {dst} AS SELECT * FROM {src} WHERE 1 = 0;")
            }
        }
        "sqlserver" => crate::modules::mssql_client::copy_table_sql(table_name, new_name, with_data),
        _ => return Err("不支持的数据库类型".to_string()),
    };
    let _ = execute_query(conn, Some(database_name), &sql, 100).await?;
    Ok(format!("已复制为 {new_name}"))
}

pub async fn rename_table(
    conn: &DbConnectionDto,
    database_name: &str,
    old_name: &str,
    new_name: &str,
) -> Result<String, String> {
    if conn.read_only {
        return Err("只读连接不允许重命名表".to_string());
    }
    let sql = match conn.db_type.as_str() {
        "mysql" => format!(
            "RENAME TABLE {}.{} TO {}.{}",
            quote_ident("mysql", database_name),
            quote_ident("mysql", old_name),
            quote_ident("mysql", database_name),
            quote_ident("mysql", new_name),
        ),
        "postgres" => format!(
            "ALTER TABLE {} RENAME TO {}",
            qualify_pg_table(old_name),
            quote_ident("postgres", new_name),
        ),
        "sqlite" => format!(
            "ALTER TABLE {} RENAME TO {}",
            quote_ident("sqlite", old_name),
            quote_ident("sqlite", new_name),
        ),
        "sqlserver" => crate::modules::mssql_client::rename_table_sql(old_name, new_name),
        _ => return Err("不支持的数据库类型".to_string()),
    };
    let _ = execute_query(conn, Some(database_name), &sql, 100).await?;
    Ok(format!("已重命名为 {new_name}"))
}

pub async fn exec_ddl_statements(
    conn: &DbConnectionDto,
    database_name: &str,
    statements: Vec<String>,
) -> Result<String, String> {
    if conn.read_only {
        return Err("只读连接不允许修改表结构".to_string());
    }
    if statements.is_empty() {
        return Ok("没有需要执行的变更".to_string());
    }
    let joined = statements
        .iter()
        .map(|s| {
            let t = s.trim();
            if t.ends_with(';') { t.to_string() } else { format!("{t};") }
        })
        .collect::<Vec<_>>()
        .join("\n");
    let _ = execute_query(conn, Some(database_name), &joined, 100).await?;
    Ok(format!("表结构变更已执行（共 {} 条 DDL）", statements.len()))
}

// ---------- DDL Operations ----------

pub async fn create_database(
    conn: &DbConnectionDto,
    name: &str,
    charset: &str,
    collation: &str,
) -> Result<String, String> {
    if conn.read_only {
        return Err("只读连接不允许创建数据库".to_string());
    }
    match conn.db_type.as_str() {
        "mysql" => {
            let pool = connect_mysql(conn, None).await?;
            let q = quote_ident("mysql", name);
            let cs = if charset.is_empty() { "utf8mb4" } else { charset };
            let co = if collation.is_empty() { "utf8mb4_unicode_ci" } else { collation };
            sqlx::query(&format!("CREATE DATABASE {q} DEFAULT CHARACTER SET {cs} COLLATE {co}"))
                .execute(&pool)
                .await
                .map_err(|e| format!("创建数据库失败: {e}"))?;
            pool.close().await;
            Ok(format!("数据库 {name} 创建成功"))
        }
        "postgres" => {
            let pool = connect_pg(conn, None).await?;
            let q = quote_ident("postgres", name);
            sqlx::query(&format!("CREATE DATABASE {q}"))
                .execute(&pool)
                .await
                .map_err(|e| format!("创建数据库失败: {e}"))?;
            pool.close().await;
            Ok(format!("数据库 {name} 创建成功"))
        }
        "clickhouse" => {
            let pw = security::load_secret(&format!("db:{}", conn.id)).unwrap_or_default();
            ch_exec_text(conn, &pw, None, &format!("CREATE DATABASE IF NOT EXISTS {}", quote_ident("clickhouse", name))).await?;
            Ok(format!("数据库 {name} 创建成功"))
        }
        "sqlserver" => crate::modules::mssql_client::create_database(conn, name).await,
        _ => Err("该数据库类型不支持 CREATE DATABASE".to_string()),
    }
}

pub async fn drop_database(conn: &DbConnectionDto, name: &str) -> Result<String, String> {
    if conn.read_only {
        return Err("只读连接不允许删除数据库".to_string());
    }
    match conn.db_type.as_str() {
        "mysql" => {
            let pool = connect_mysql(conn, None).await?;
            let q = quote_ident("mysql", name);
            sqlx::query(&format!("DROP DATABASE {q}"))
                .execute(&pool)
                .await
                .map_err(|e| format!("删除数据库失败: {e}"))?;
            pool.close().await;
            Ok(format!("数据库 {name} 已删除"))
        }
        "postgres" => {
            let pool = connect_pg(conn, None).await?;
            let q = quote_ident("postgres", name);
            sqlx::query(&format!("DROP DATABASE {q}"))
                .execute(&pool)
                .await
                .map_err(|e| format!("删除数据库失败: {e}"))?;
            pool.close().await;
            Ok(format!("数据库 {name} 已删除"))
        }
        "clickhouse" => {
            let pw = security::load_secret(&format!("db:{}", conn.id)).unwrap_or_default();
            ch_exec_text(conn, &pw, None, &format!("DROP DATABASE {}", quote_ident("clickhouse", name))).await?;
            Ok(format!("数据库 {name} 已删除"))
        }
        "sqlserver" => crate::modules::mssql_client::drop_database(conn, name).await,
        _ => Err("该数据库类型不支持 DROP DATABASE".to_string()),
    }
}

pub async fn table_ddl_action(
    conn: &DbConnectionDto,
    database_name: &str,
    table_name: &str,
    action: &str, // "truncate" | "drop"
    is_view: bool,
) -> Result<String, String> {
    if conn.read_only {
        return Err("只读连接不允许执行清空或删除表操作".to_string());
    }
    let sql = match (conn.db_type.as_str(), action, is_view) {
        ("sqlite", "truncate", false) => format!("DELETE FROM {}", quote_ident("sqlite", table_name)),
        ("sqlite", "drop", false) => format!("DROP TABLE {}", quote_ident("sqlite", table_name)),
        ("sqlite", "drop", true) => format!("DROP VIEW {}", quote_ident("sqlite", table_name)),
        ("mysql", "truncate", false) => {
            format!("TRUNCATE TABLE {}.{}", quote_ident("mysql", database_name), quote_ident("mysql", table_name))
        }
        ("mysql", "drop", false) => {
            format!("DROP TABLE {}.{}", quote_ident("mysql", database_name), quote_ident("mysql", table_name))
        }
        ("mysql", "drop", true) => {
            format!("DROP VIEW {}.{}", quote_ident("mysql", database_name), quote_ident("mysql", table_name))
        }
        ("postgres", "truncate", false) => format!("TRUNCATE TABLE {}", qualify_pg_table(table_name)),
        ("postgres", "drop", false) => format!("DROP TABLE {}", qualify_pg_table(table_name)),
        ("postgres", "drop", true) => format!("DROP VIEW {}", qualify_pg_table(table_name)),
        ("clickhouse", "truncate", false) => format!("TRUNCATE TABLE {}.{}", quote_ident("clickhouse", database_name), quote_ident("clickhouse", table_name)),
        ("clickhouse", "drop", false) => format!("DROP TABLE {}.{}", quote_ident("clickhouse", database_name), quote_ident("clickhouse", table_name)),
        ("clickhouse", "drop", true) => format!("DROP VIEW {}.{}", quote_ident("clickhouse", database_name), quote_ident("clickhouse", table_name)),
        ("sqlserver", "truncate", false) => format!("TRUNCATE TABLE {}", quote_ident("sqlserver", table_name)),
        ("sqlserver", "drop", false) => format!("DROP TABLE {}", quote_ident("sqlserver", table_name)),
        ("sqlserver", "drop", true) => format!("DROP VIEW {}", quote_ident("sqlserver", table_name)),
        _ => return Err("不支持的对象操作".to_string()),
    };
    let _ = execute_query(conn, Some(database_name), &sql, 100).await?;
    Ok(format!("{table_name} 已执行 {action}"))
}

// ---------- SQL Execution (Supports Multi-Statement + USE db) ----------

pub fn execute_sqlite(path: &str, sql: &str, limit: i64, read_only: bool) -> Result<SqlQueryResult, String> {
    let flags = if read_only {
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY
    } else {
        rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_CREATE
    };
    let conn = Connection::open_with_flags(path, flags)
        .map_err(|e| format!("打开 SQLite 失败: {e}"))?;
    let stmts = split_sql_statements(sql);
    if stmts.is_empty() {
        return Err("没有可执行的 SQL 语句".to_string());
    }

    let started = Instant::now();
    let max_rows = limit.clamp(10, 50_000) as usize;
    let mut last_result = SqlQueryResult {
        columns: vec![],
        rows: vec![],
        affected_rows: 0,
        execution_ms: 0,
        truncated: false,
        statement_type: String::new(),
        active_database: "main".to_string(),
        message: "执行完成".to_string(),
    };

    for s in stmts {
        let stmt_type = first_keyword(&s);
        let is_query = matches!(stmt_type.as_str(), "SELECT" | "WITH" | "PRAGMA" | "EXPLAIN" | "VALUES");
        if is_query {
            let mut final_sql = s.trim().trim_end_matches(';').to_string();
            if should_apply_limit(&final_sql, &stmt_type) {
                final_sql = format!("{final_sql} LIMIT {}", max_rows + 1);
            }
            let mut stmt = conn.prepare(&final_sql).map_err(|e| format!("SQL 语法错误: {e}"))?;
            let col_count = stmt.column_count();
            let columns: Vec<String> = (0..col_count)
                .map(|i| stmt.column_name(i).unwrap_or("col").to_string())
                .collect();
            let mut rows_iter = stmt.query([]).map_err(|e| format!("执行查询失败: {e}"))?;
            let mut rows = Vec::new();
            let mut truncated = false;
            while let Some(row) = rows_iter.next().map_err(|e| e.to_string())? {
                if rows.len() >= max_rows {
                    truncated = true;
                    break;
                }
                let mut vals = Vec::with_capacity(col_count);
                for i in 0..col_count {
                    vals.push(sqlite_val_to_json(row.get_ref(i).map_err(|e| e.to_string())?));
                }
                rows.push(vals);
            }
            let count = rows.len() as u64;
            last_result = SqlQueryResult {
                columns,
                rows,
                affected_rows: count,
                execution_ms: started.elapsed().as_millis() as u64,
                truncated,
                statement_type: stmt_type,
                active_database: "main".to_string(),
                message: format!("查询成功，返回 {count} 行"),
            };
        } else {
            let affected = conn.execute(&s, []).map_err(|e| format!("执行失败: {e}"))?;
            last_result = SqlQueryResult {
                columns: vec![],
                rows: vec![],
                affected_rows: affected as u64,
                execution_ms: started.elapsed().as_millis() as u64,
                truncated: false,
                statement_type: stmt_type,
                active_database: "main".to_string(),
                message: "执行成功".to_string(),
            };
        }
    }
    Ok(last_result)
}

pub async fn execute_query(
    conn: &DbConnectionDto,
    target_db: Option<&str>,
    sql: &str,
    limit: i64,
) -> Result<SqlQueryResult, String> {
    if conn.db_type == "sqlite" {
        let path = conn.database_name.clone();
        let q = sql.to_string();
        let ro = conn.read_only;
        return tokio::task::spawn_blocking(move || execute_sqlite(&path, &q, limit, ro))
            .await
            .map_err(|e| e.to_string())?;
    }

    let stmts = split_sql_statements(sql);
    if stmts.is_empty() {
        return Err("没有可执行的 SQL 语句".to_string());
    }
    let max_rows = limit.clamp(10, 50_000) as usize;
    let started = Instant::now();
    let mut active_db = target_db
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| conn.database_name.clone());

    match conn.db_type.as_str() {
        "mysql" => {
            let mut pool = connect_mysql(conn, if active_db.is_empty() { None } else { Some(&active_db) }).await?;
            let mut last = SqlQueryResult {
                columns: vec![],
                rows: vec![],
                affected_rows: 0,
                execution_ms: 0,
                truncated: false,
                statement_type: String::new(),
                active_database: active_db.clone(),
                message: "执行成功".to_string(),
            };

            for s in stmts {
                if let Some(new_db) = parse_use_db(&s) {
                    pool.close().await;
                    pool = connect_mysql(conn, Some(&new_db)).await?;
                    active_db = new_db;
                    last = SqlQueryResult {
                        columns: vec![],
                        rows: vec![],
                        affected_rows: 0,
                        execution_ms: started.elapsed().as_millis() as u64,
                        truncated: false,
                        statement_type: "USE".to_string(),
                        active_database: active_db.clone(),
                        message: format!("已切换数据库至 {active_db}"),
                    };
                    continue;
                }

                let stmt_type = first_keyword(&s);
                let is_query = matches!(
                    stmt_type.as_str(),
                    "SELECT" | "WITH" | "SHOW" | "DESCRIBE" | "DESC" | "EXPLAIN" | "VALUES"
                );
                if is_query {
                    let mut final_sql = s.trim().trim_end_matches(';').to_string();
                    if should_apply_limit(&final_sql, &stmt_type) {
                        final_sql = format!("{final_sql} LIMIT {}", max_rows + 1);
                    }
                    let fetched = sqlx::query(&final_sql)
                        .fetch_all(&pool)
                        .await
                        .map_err(|e| format!("执行失败: {e}"))?;
                    let columns: Vec<String> = fetched
                        .first()
                        .map(|r| r.columns().iter().map(|c| c.name().to_string()).collect())
                        .unwrap_or_default();
                    let truncated = fetched.len() > max_rows;
                    let mut rows = Vec::new();
                    for r in fetched.into_iter().take(max_rows) {
                        let mut vals = Vec::with_capacity(columns.len());
                        for i in 0..columns.len() {
                            vals.push(mysql_cell(&r, i));
                        }
                        rows.push(vals);
                    }
                    let count = rows.len() as u64;
                    last = SqlQueryResult {
                        columns,
                        rows,
                        affected_rows: count,
                        execution_ms: started.elapsed().as_millis() as u64,
                        truncated,
                        statement_type: stmt_type,
                        active_database: active_db.clone(),
                        message: format!("查询成功，返回 {count} 行"),
                    };
                } else {
                    let done = sqlx::query(&s)
                        .execute(&pool)
                        .await
                        .map_err(|e| format!("执行失败: {e}"))?;
                    last = SqlQueryResult {
                        columns: vec![],
                        rows: vec![],
                        affected_rows: done.rows_affected(),
                        execution_ms: started.elapsed().as_millis() as u64,
                        truncated: false,
                        statement_type: stmt_type,
                        active_database: active_db.clone(),
                        message: "执行成功".to_string(),
                    };
                }
            }
            pool.close().await;
            Ok(last)
        }
        "postgres" => {
            let pool = connect_pg(conn, if active_db.is_empty() { None } else { Some(&active_db) }).await?;
            let mut last = SqlQueryResult {
                columns: vec![],
                rows: vec![],
                affected_rows: 0,
                execution_ms: 0,
                truncated: false,
                statement_type: String::new(),
                active_database: if active_db.is_empty() { "postgres".into() } else { active_db.clone() },
                message: "执行成功".to_string(),
            };
            for s in stmts {
                let stmt_type = first_keyword(&s);
                let is_query = matches!(
                    stmt_type.as_str(),
                    "SELECT" | "WITH" | "SHOW" | "DESCRIBE" | "DESC" | "EXPLAIN" | "VALUES"
                );
                if is_query {
                    let mut final_sql = s.trim().trim_end_matches(';').to_string();
                    if should_apply_limit(&final_sql, &stmt_type) {
                        final_sql = format!("{final_sql} LIMIT {}", max_rows + 1);
                    }
                    let fetched = sqlx::query(&final_sql)
                        .fetch_all(&pool)
                        .await
                        .map_err(|e| format!("执行失败: {e}"))?;
                    let columns: Vec<String> = fetched
                        .first()
                        .map(|r| r.columns().iter().map(|c| c.name().to_string()).collect())
                        .unwrap_or_default();
                    let truncated = fetched.len() > max_rows;
                    let mut rows = Vec::new();
                    for r in fetched.into_iter().take(max_rows) {
                        let mut vals = Vec::with_capacity(columns.len());
                        for i in 0..columns.len() {
                            vals.push(pg_cell(&r, i));
                        }
                        rows.push(vals);
                    }
                    let count = rows.len() as u64;
                    last = SqlQueryResult {
                        columns,
                        rows,
                        affected_rows: count,
                        execution_ms: started.elapsed().as_millis() as u64,
                        truncated,
                        statement_type: stmt_type,
                        active_database: if active_db.is_empty() { "postgres".into() } else { active_db.clone() },
                        message: format!("查询成功，返回 {count} 行"),
                    };
                } else {
                    let done = sqlx::query(&s)
                        .execute(&pool)
                        .await
                        .map_err(|e| format!("执行失败: {e}"))?;
                    last = SqlQueryResult {
                        columns: vec![],
                        rows: vec![],
                        affected_rows: done.rows_affected(),
                        execution_ms: started.elapsed().as_millis() as u64,
                        truncated: false,
                        statement_type: stmt_type,
                        active_database: if active_db.is_empty() { "postgres".into() } else { active_db.clone() },
                        message: "执行成功".to_string(),
                    };
                }
            }
            pool.close().await;
            Ok(last)
        }
        "clickhouse" => {
            let pw = security::load_secret(&format!("db:{}", conn.id)).unwrap_or_default();
            let mut last = SqlQueryResult {
                columns: vec![],
                rows: vec![],
                affected_rows: 0,
                execution_ms: 0,
                truncated: false,
                statement_type: String::new(),
                active_database: active_db.clone(),
                message: "执行成功".to_string(),
            };
            for s in stmts {
                if let Some(new_db) = parse_use_db(&s) {
                    active_db = new_db;
                    last = SqlQueryResult {
                        columns: vec![],
                        rows: vec![],
                        affected_rows: 0,
                        execution_ms: started.elapsed().as_millis() as u64,
                        truncated: false,
                        statement_type: "USE".to_string(),
                        active_database: active_db.clone(),
                        message: format!("已切换数据库至 {active_db}"),
                    };
                    continue;
                }
                let stmt_type = first_keyword(&s);
                let is_query = matches!(
                    stmt_type.as_str(),
                    "SELECT" | "WITH" | "SHOW" | "DESCRIBE" | "DESC" | "EXPLAIN" | "EXISTS"
                );
                if is_query {
                    let mut final_sql = s.trim().trim_end_matches(';').to_string();
                    if should_apply_limit(&final_sql, &stmt_type) {
                        final_sql = format!("{final_sql} LIMIT {}", max_rows + 1);
                    }
                    let (columns, mut rows) = ch_query_json_compact(
                        conn,
                        if active_db.is_empty() { None } else { Some(&active_db) },
                        &final_sql,
                    )
                    .await?;
                    let truncated = rows.len() > max_rows;
                    if truncated {
                        rows.truncate(max_rows);
                    }
                    let count = rows.len() as u64;
                    last = SqlQueryResult {
                        columns,
                        rows,
                        affected_rows: count,
                        execution_ms: started.elapsed().as_millis() as u64,
                        truncated,
                        statement_type: stmt_type,
                        active_database: active_db.clone(),
                        message: format!("查询成功，返回 {count} 行"),
                    };
                } else {
                    ch_exec_text(
                        conn,
                        &pw,
                        if active_db.is_empty() { None } else { Some(&active_db) },
                        &s,
                    )
                    .await?;
                    last = SqlQueryResult {
                        columns: vec![],
                        rows: vec![],
                        affected_rows: 0,
                        execution_ms: started.elapsed().as_millis() as u64,
                        truncated: false,
                        statement_type: stmt_type,
                        active_database: active_db.clone(),
                        message: "执行成功".to_string(),
                    };
                }
            }
            Ok(last)
        }
        "sqlserver" => {
            crate::modules::mssql_client::execute_query(conn, &mut active_db, stmts, max_rows, started).await
        }
        other => Err(format!("不支持的远程数据库类型: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mock_conn(read_only: bool, env_tag: &str) -> DbConnectionDto {
        DbConnectionDto {
            id: "1".into(),
            group_name: "g".into(),
            name: "test".into(),
            env_tag: env_tag.into(),
            db_type: "mysql".into(),
            host: "127.0.0.1".into(),
            port: 3306,
            database_name: "".into(),
            username: "root".into(),
            ssl_mode: "".into(),
            read_only,
            default_limit: 1000,
            has_password: false,
            ssh_server_id: "".into(),
            updated_at: "".into(),
        }
    }

    #[test]
    fn blocks_write_on_readonly_connection() {
        let r = assess_sql_risk(&mock_conn(true, "DEV"), "DELETE FROM users WHERE id = 1");
        assert_eq!(r.level, "blocked");
    }

    #[test]
    fn flags_delete_without_where_as_danger() {
        let r = assess_sql_risk(&mock_conn(false, "DEV"), "DELETE FROM users;");
        assert_eq!(r.level, "danger");
        assert!(r.requires_target_confirm);
    }

    #[test]
    fn allows_select_as_safe() {
        let r = assess_sql_risk(&mock_conn(true, "PROD"), "SELECT * FROM users LIMIT 10;");
        assert_eq!(r.level, "safe");
    }

    #[test]
    fn splits_multi_statements_ignoring_quoted_semicolons() {
        let stmts = split_sql_statements("USE app_db; SELECT 'a;b' FROM users; /* c;d */ SELECT 2");
        assert_eq!(stmts.len(), 3);
        assert_eq!(parse_use_db(&stmts[0]).as_deref(), Some("app_db"));
    }

    #[test]
    fn quotes_identifiers_safely() {
        assert_eq!(quote_ident("mysql", "my`tbl"), "`my``tbl`");
        assert_eq!(quote_ident("postgres", "my\"tbl"), "\"my\"\"tbl\"");
    }
}
