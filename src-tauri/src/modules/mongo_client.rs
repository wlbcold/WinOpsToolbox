use std::time::{Duration, Instant};

use futures_util::TryStreamExt;
use mongodb::bson::{self, doc, Bson, Document};
use mongodb::options::{ClientOptions, FindOptions, Tls, TlsOptions};
use mongodb::Client;
use serde::Serialize;
use serde_json::Value as JsonValue;

use crate::security;
use crate::storage::{DbConnectionDto, SaveDbConnectionInput};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MongoDbInfo {
    pub name: String,
    pub size_on_disk: u64,
    pub empty: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MongoCollectionInfo {
    pub name: String,
    pub doc_count: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MongoFindResult {
    pub docs: Vec<JsonValue>,
    pub total: u64,
    pub latency_ms: u64,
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

fn build_mongo_uri(host: &str, port: u16, username: &str, password: &str, default_db: &str) -> String {
    let h = host.trim();
    if h.starts_with("mongodb://") || h.starts_with("mongodb+srv://") {
        return h.to_string();
    }
    let p = if port == 0 { 27017 } else { port };
    let auth = if !username.trim().is_empty() {
        if !password.is_empty() {
            format!("{}:{}@", enc(username.trim()), enc(password))
        } else {
            format!("{}@", enc(username.trim()))
        }
    } else {
        String::new()
    };
    let db_part = if default_db.trim().is_empty() {
        String::new()
    } else {
        format!("/{}", enc(default_db.trim()))
    };
    let auth_src = if !username.trim().is_empty() {
        "?authSource=admin"
    } else {
        ""
    };
    format!("mongodb://{auth}{h}:{p}{db_part}{auth_src}")
}

async fn open_client_raw(
    host: &str,
    port: u16,
    username: &str,
    password: &str,
    default_db: &str,
    ssl_mode: &str,
) -> Result<Client, String> {
    let uri = build_mongo_uri(host, port, username, password, default_db);
    let mut opts = ClientOptions::parse(&uri)
        .await
        .map_err(|e| format!("MongoDB URI 解析失败: {e}"))?;
    opts.connect_timeout = Some(Duration::from_secs(8));
    opts.server_selection_timeout = Some(Duration::from_secs(8));
    match ssl_mode {
        "require" => {
            opts.tls = Some(Tls::Enabled(TlsOptions::default()));
        }
        "insecure" => {
            opts.tls = Some(Tls::Enabled(
                TlsOptions::builder().allow_invalid_certificates(true).build(),
            ));
        }
        _ => {}
    }
    Client::with_options(opts).map_err(|e| format!("创建 MongoDB 客户端失败: {e}"))
}

async fn open_client(conn: &DbConnectionDto) -> Result<Client, String> {
    let pw = security::load_secret(&format!("db:{}", conn.id)).unwrap_or_default();
    open_client_raw(&conn.host, conn.port, &conn.username, &pw, &conn.database_name, &conn.ssl_mode).await
}

fn parse_json_doc(raw: &str, label: &str) -> Result<Document, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "{}" {
        return Ok(doc! {});
    }
    let val: JsonValue = serde_json::from_str(trimmed).map_err(|e| format!("{label} JSON 格式无效: {e}"))?;
    let b: Bson = val.try_into().map_err(|e| format!("{label} 转 BSON 失败: {e}"))?;
    match b {
        Bson::Document(d) => Ok(d),
        _ => Err(format!("{label} 必须是 JSON 对象（以 {{ 开头）")),
    }
}

fn parse_id_value(id_json: &JsonValue) -> Result<Bson, String> {
    id_json.clone().try_into().map_err(|e| format!("_id 解析失败: {e}"))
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
    let started = Instant::now();
    let client = open_client_raw(
        &input.host,
        input.port,
        &input.username,
        &pw,
        &input.database_name,
        &input.ssl_mode,
    )
    .await?;
    let admin = client.database("admin");
    admin
        .run_command(doc! { "ping": 1 }, None)
        .await
        .map_err(|e| format!("MongoDB PING 失败: {e}"))?;
    let ver = admin
        .run_command(doc! { "buildInfo": 1 }, None)
        .await
        .ok()
        .and_then(|d| d.get_str("version").ok().map(|s| s.to_string()))
        .unwrap_or_else(|| "unknown".into());
    Ok(format!("MongoDB 连接成功！v{ver}（{} ms）", started.elapsed().as_millis()))
}

pub async fn list_databases(conn: &DbConnectionDto) -> Result<Vec<MongoDbInfo>, String> {
    let client = open_client(conn).await?;
    let specs = client
        .list_databases(None, None)
        .await
        .map_err(|e| format!("查询 MongoDB 数据库列表失败: {e}"))?;
    Ok(specs
        .into_iter()
        .map(|s| MongoDbInfo {
            name: s.name,
            size_on_disk: s.size_on_disk,
            empty: s.empty,
        })
        .collect())
}

pub async fn list_collections(conn: &DbConnectionDto, db_name: &str) -> Result<Vec<MongoCollectionInfo>, String> {
    let client = open_client(conn).await?;
    let db = client.database(db_name);
    let mut names = db
        .list_collection_names(None)
        .await
        .map_err(|e| format!("查询集合列表失败: {e}"))?;
    names.sort();
    let mut out = Vec::with_capacity(names.len());
    for name in names {
        let cnt = db.collection::<Document>(&name).estimated_document_count(None).await.unwrap_or(0);
        out.push(MongoCollectionInfo { name, doc_count: cnt });
    }
    Ok(out)
}

pub async fn find_docs(
    conn: &DbConnectionDto,
    db_name: &str,
    collection: &str,
    filter_json: &str,
    sort_json: &str,
    skip: u64,
    limit: i64,
) -> Result<MongoFindResult, String> {
    let started = Instant::now();
    let filter = parse_json_doc(filter_json, "筛选条件")?;
    let sort = parse_json_doc(sort_json, "排序条件")?;
    let client = open_client(conn).await?;
    let coll = client.database(db_name).collection::<Document>(collection);

    let total = coll.count_documents(filter.clone(), None).await.unwrap_or(0);
    let opts = FindOptions::builder()
        .sort(if sort.is_empty() { None } else { Some(sort) })
        .skip(skip)
        .limit(limit.clamp(1, 500))
        .build();
    let cursor = coll
        .find(filter, opts)
        .await
        .map_err(|e| format!("查询文档失败: {e}"))?;
    let docs: Vec<Document> = cursor.try_collect().await.map_err(|e| format!("读取文档失败: {e}"))?;
    let json_docs: Vec<JsonValue> = docs
        .into_iter()
        .map(|d| Bson::Document(d).into_relaxed_extjson())
        .collect();
    Ok(MongoFindResult {
        docs: json_docs,
        total,
        latency_ms: started.elapsed().as_millis() as u64,
    })
}

pub async fn insert_doc(
    conn: &DbConnectionDto,
    db_name: &str,
    collection: &str,
    doc_json: &str,
) -> Result<String, String> {
    if conn.read_only {
        return Err("只读连接不允许插入 MongoDB 文档".to_string());
    }
    let doc = parse_json_doc(doc_json, "文档内容")?;
    let client = open_client(conn).await?;
    let res = client
        .database(db_name)
        .collection::<Document>(collection)
        .insert_one(doc, None)
        .await
        .map_err(|e| format!("插入文档失败: {e}"))?;
    Ok(bson::Bson::into_relaxed_extjson(res.inserted_id).to_string())
}

pub async fn update_doc(
    conn: &DbConnectionDto,
    db_name: &str,
    collection: &str,
    id_json: &str,
    new_doc_json: &str,
) -> Result<u64, String> {
    if conn.read_only {
        return Err("只读连接不允许修改 MongoDB 文档".to_string());
    }
    let id_val: JsonValue = serde_json::from_str(id_json).map_err(|e| format!("_id JSON 无效: {e}"))?;
    let id_bson = parse_id_value(&id_val)?;
    let mut doc = parse_json_doc(new_doc_json, "文档内容")?;
    doc.remove("_id");
    let client = open_client(conn).await?;
    let res = client
        .database(db_name)
        .collection::<Document>(collection)
        .replace_one(doc! { "_id": id_bson }, doc, None)
        .await
        .map_err(|e| format!("更新文档失败: {e}"))?;
    Ok(res.modified_count)
}

pub async fn delete_doc(
    conn: &DbConnectionDto,
    db_name: &str,
    collection: &str,
    id_json: &str,
) -> Result<u64, String> {
    if conn.read_only {
        return Err("只读连接不允许删除 MongoDB 文档".to_string());
    }
    let id_val: JsonValue = serde_json::from_str(id_json).map_err(|e| format!("_id JSON 无效: {e}"))?;
    let id_bson = parse_id_value(&id_val)?;
    let client = open_client(conn).await?;
    let res = client
        .database(db_name)
        .collection::<Document>(collection)
        .delete_one(doc! { "_id": id_bson }, None)
        .await
        .map_err(|e| format!("删除文档失败: {e}"))?;
    Ok(res.deleted_count)
}

pub async fn drop_collection(conn: &DbConnectionDto, db_name: &str, collection: &str) -> Result<(), String> {
    if conn.read_only {
        return Err("只读连接不允许删除集合".to_string());
    }
    let client = open_client(conn).await?;
    client
        .database(db_name)
        .collection::<Document>(collection)
        .drop(None)
        .await
        .map_err(|e| format!("删除集合失败: {e}"))
}

pub async fn run_command(conn: &DbConnectionDto, db_name: &str, cmd_json: &str) -> Result<JsonValue, String> {
    let cmd_doc = parse_json_doc(cmd_json, "命令")?;
    if conn.read_only {
        let first_key = cmd_doc.keys().next().map(|s| s.to_lowercase()).unwrap_or_default();
        let allowed = matches!(
            first_key.as_str(),
            "ping" | "find" | "count" | "distinct" | "aggregate" | "listcollections"
                | "listdatabases" | "dbstats" | "collstats" | "serverstatus" | "buildinfo" | "listindexes"
        );
        if !allowed {
            return Err(format!("只读连接已拦截 MongoDB 命令: {first_key}"));
        }
    }
    let client = open_client(conn).await?;
    let res = client
        .database(db_name)
        .run_command(cmd_doc, None)
        .await
        .map_err(|e| format!("MongoDB 命令失败: {e}"))?;
    Ok(Bson::Document(res).into_relaxed_extjson())
}
