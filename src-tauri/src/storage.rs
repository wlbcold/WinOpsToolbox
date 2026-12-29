use std::collections::HashMap;
use std::path::Path;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::core::{now_iso, AppPathsInfo};
use crate::security;

const SCHEMA_VERSION: i64 = 4;

pub fn init_database(paths: &AppPathsInfo) -> anyhow::Result<Connection> {
    let db_path = Path::new(&paths.db_path);
    if db_path.exists() {
        // Check version and back up before upgrading
        if let Ok(existing) = Connection::open(db_path) {
            let ver: i64 = existing
                .query_row("PRAGMA user_version;", [], |r| r.get(0))
                .unwrap_or(0);
            if ver < SCHEMA_VERSION {
                let bak = Path::new(&paths.backups_dir)
                    .join(format!("winops.db.bak-v{ver}-{}", chrono::Local::now().format("%Y%m%d%H%M%S")));
                let _ = std::fs::copy(db_path, bak);
            }
        }
    }

    let conn = Connection::open(db_path)?;
    let prev_ver: i64 = conn
        .query_row("PRAGMA user_version;", [], |r| r.get(0))
        .unwrap_or(0);

    if prev_ver < 2 {
        // Upgrade db_schema_cache to composite primary key (connection_id, database_name)
        let _ = conn.execute("DROP TABLE IF EXISTS db_schema_cache;", []);
    }

    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;

        CREATE TABLE IF NOT EXISTS app_setting (
            setting_key TEXT PRIMARY KEY,
            setting_value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS server_profile (
            id TEXT PRIMARY KEY,
            group_name TEXT NOT NULL DEFAULT '默认分组',
            name TEXT NOT NULL,
            env_tag TEXT NOT NULL DEFAULT 'DEV',
            host TEXT NOT NULL,
            port INTEGER NOT NULL DEFAULT 22,
            username TEXT NOT NULL DEFAULT 'root',
            auth_type TEXT NOT NULL DEFAULT 'password',
            key_path TEXT NOT NULL DEFAULT '',
            credential_ref TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS known_host (
            host TEXT NOT NULL,
            port INTEGER NOT NULL,
            key_type TEXT NOT NULL,
            fingerprint TEXT NOT NULL,
            first_seen_at TEXT NOT NULL,
            verified_at TEXT NOT NULL,
            PRIMARY KEY (host, port)
        );

        CREATE TABLE IF NOT EXISTS command_favorite (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            command TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            risk_level TEXT NOT NULL DEFAULT 'readonly'
        );

        CREATE TABLE IF NOT EXISTS db_connection (
            id TEXT PRIMARY KEY,
            group_name TEXT NOT NULL DEFAULT '默认分组',
            name TEXT NOT NULL,
            env_tag TEXT NOT NULL DEFAULT 'DEV',
            db_type TEXT NOT NULL,
            host TEXT NOT NULL DEFAULT '127.0.0.1',
            port INTEGER NOT NULL DEFAULT 3306,
            database_name TEXT NOT NULL DEFAULT '',
            username TEXT NOT NULL DEFAULT '',
            ssl_mode TEXT NOT NULL DEFAULT 'preferred',
            read_only INTEGER NOT NULL DEFAULT 0,
            default_limit INTEGER NOT NULL DEFAULT 1000,
            credential_ref TEXT NOT NULL DEFAULT '',
            ssh_server_id TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS db_schema_cache (
            connection_id TEXT NOT NULL,
            database_name TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            synced_at TEXT NOT NULL,
            PRIMARY KEY (connection_id, database_name)
        );

        CREATE TABLE IF NOT EXISTS sql_draft (
            id TEXT PRIMARY KEY,
            connection_id TEXT NOT NULL,
            database_name TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sql_favorite (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            db_type TEXT NOT NULL,
            sql_text TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sql_history (
            id TEXT PRIMARY KEY,
            connection_id TEXT NOT NULL,
            database_name TEXT NOT NULL DEFAULT '',
            sql_text TEXT NOT NULL,
            duration_ms INTEGER NOT NULL,
            row_count INTEGER NOT NULL,
            status TEXT NOT NULL,
            error_msg TEXT NOT NULL DEFAULT '',
            executed_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS operation_log (
            id TEXT PRIMARY KEY,
            module TEXT NOT NULL,
            env_tag TEXT NOT NULL DEFAULT '',
            risk_level TEXT NOT NULL DEFAULT 'info',
            operation TEXT NOT NULL,
            target TEXT NOT NULL,
            result TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS hosts_profile (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            content TEXT NOT NULL DEFAULT '',
            enabled INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS api_env (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            vars_json TEXT NOT NULL DEFAULT '{}',
            is_active INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS api_request (
            id TEXT PRIMARY KEY,
            collection_name TEXT NOT NULL DEFAULT '默认集合',
            name TEXT NOT NULL,
            method TEXT NOT NULL DEFAULT 'GET',
            url TEXT NOT NULL DEFAULT '',
            params_json TEXT NOT NULL DEFAULT '[]',
            headers_json TEXT NOT NULL DEFAULT '[]',
            auth_type TEXT NOT NULL DEFAULT 'none',
            auth_token TEXT NOT NULL DEFAULT '',
            auth_user TEXT NOT NULL DEFAULT '',
            auth_pass TEXT NOT NULL DEFAULT '',
            body_type TEXT NOT NULL DEFAULT 'raw',
            body TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS api_history (
            id TEXT PRIMARY KEY,
            method TEXT NOT NULL,
            url TEXT NOT NULL,
            status_code INTEGER,
            latency_ms INTEGER NOT NULL DEFAULT 0,
            request_json TEXT NOT NULL DEFAULT '{}',
            executed_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ai_message (
            id TEXT PRIMARY KEY,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            sql_blocks_json TEXT NOT NULL DEFAULT '[]',
            tool_calls_json TEXT NOT NULL DEFAULT '[]',
            action_cards_json TEXT NOT NULL DEFAULT '[]',
            model TEXT NOT NULL DEFAULT '',
            latency_ms INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        PRAGMA user_version = 4;
        ",
    )?;

    // Safe additive migration for v2 -> v3: add jump_server_id to server_profile
    let has_jump: bool = conn
        .prepare("PRAGMA table_info(server_profile)")
        .and_then(|mut s| {
            let names: Vec<String> = s
                .query_map([], |r| r.get::<_, String>(1))?
                .flatten()
                .collect();
            Ok(names.iter().any(|n| n == "jump_server_id"))
        })
        .unwrap_or(false);
    if !has_jump {
        let _ = conn.execute(
            "ALTER TABLE server_profile ADD COLUMN jump_server_id TEXT NOT NULL DEFAULT ''",
            [],
        );
    }

    // Prune overly old history rows so local SQLite stays lean
    let _ = conn.execute(
        "DELETE FROM sql_history WHERE id NOT IN (SELECT id FROM sql_history ORDER BY executed_at DESC LIMIT 1000)",
        [],
    );
    let _ = conn.execute(
        "DELETE FROM operation_log WHERE id NOT IN (SELECT id FROM operation_log ORDER BY created_at DESC LIMIT 1500)",
        [],
    );

    Ok(conn)
}

pub fn record_op_log(
    conn: &Connection,
    module: &str,
    env_tag: &str,
    risk_level: &str,
    operation: &str,
    target: &str,
    result: &str,
) {
    let safe_target = security::redact_sensitive(target);
    let _ = conn.execute(
        "INSERT INTO operation_log (id, module, env_tag, risk_level, operation, target, result, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            Uuid::new_v4().to_string(),
            module,
            env_tag,
            risk_level,
            operation,
            safe_target,
            result,
            now_iso(),
        ],
    );
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationLogItem {
    pub id: String,
    pub module: String,
    pub env_tag: String,
    pub risk_level: String,
    pub operation: String,
    pub target: String,
    pub result: String,
    pub created_at: String,
}

pub fn get_settings(conn: &Connection) -> Result<HashMap<String, String>, String> {
    let mut stmt = conn
        .prepare("SELECT setting_key, setting_value FROM app_setting")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| e.to_string())?;
    let mut map = HashMap::new();
    for r in rows.flatten() {
        map.insert(r.0, r.1);
    }
    Ok(map)
}

pub fn save_setting(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO app_setting (setting_key, setting_value, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = excluded.updated_at",
        params![key, value, now_iso()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn list_operation_logs(conn: &Connection, limit: i64) -> Result<Vec<OperationLogItem>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, module, env_tag, risk_level, operation, target, result, created_at
             FROM operation_log ORDER BY created_at DESC LIMIT ?1",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![limit.max(1).min(500)], |r| {
            Ok(OperationLogItem {
                id: r.get(0)?,
                module: r.get(1)?,
                env_tag: r.get(2)?,
                risk_level: r.get(3)?,
                operation: r.get(4)?,
                target: r.get(5)?,
                result: r.get(6)?,
                created_at: r.get(7)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerProfileDto {
    pub id: String,
    pub group_name: String,
    pub name: String,
    pub env_tag: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_type: String,
    pub key_path: String,
    pub has_password: bool,
    pub notes: String,
    #[serde(default)]
    pub jump_server_id: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveServerInput {
    pub id: Option<String>,
    pub group_name: String,
    pub name: String,
    pub env_tag: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_type: String,
    pub key_path: String,
    pub password: Option<String>,
    pub notes: String,
    #[serde(default)]
    pub jump_server_id: String,
}

pub fn list_servers(conn: &Connection) -> Result<Vec<ServerProfileDto>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, group_name, name, env_tag, host, port, username, auth_type, key_path, credential_ref, notes, COALESCE(jump_server_id, ''), updated_at
             FROM server_profile ORDER BY group_name, name",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let cred_ref: String = r.get(9)?;
            Ok(ServerProfileDto {
                id: r.get(0)?,
                group_name: r.get(1)?,
                name: r.get(2)?,
                env_tag: r.get(3)?,
                host: r.get(4)?,
                port: r.get::<_, i64>(5)? as u16,
                username: r.get(6)?,
                auth_type: r.get(7)?,
                key_path: r.get(8)?,
                has_password: !cred_ref.is_empty() && security::has_secret(&cred_ref),
                notes: r.get(10)?,
                jump_server_id: r.get(11)?,
                updated_at: r.get(12)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

pub fn save_server(conn: &Connection, input: SaveServerInput) -> Result<ServerProfileDto, String> {
    let id = input.id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let cred_ref = format!("ssh:{id}");
    if let Some(pw) = &input.password {
        if !pw.is_empty() {
            security::store_secret(&cred_ref, pw)?;
        }
    }
    let updated_at = now_iso();
    conn.execute(
        "INSERT INTO server_profile (id, group_name, name, env_tag, host, port, username, auth_type, key_path, credential_ref, notes, jump_server_id, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
         ON CONFLICT(id) DO UPDATE SET
           group_name=excluded.group_name,
           name=excluded.name,
           env_tag=excluded.env_tag,
           host=excluded.host,
           port=excluded.port,
           username=excluded.username,
           auth_type=excluded.auth_type,
           key_path=excluded.key_path,
           credential_ref=excluded.credential_ref,
           notes=excluded.notes,
           jump_server_id=excluded.jump_server_id,
           updated_at=excluded.updated_at",
        params![
            id,
            input.group_name,
            input.name,
            input.env_tag,
            input.host,
            input.port as i64,
            input.username,
            input.auth_type,
            input.key_path,
            cred_ref,
            input.notes,
            input.jump_server_id,
            updated_at,
        ],
    )
    .map_err(|e| e.to_string())?;

    record_op_log(conn, "SSH", &input.env_tag, "info", "保存服务器", &format!("{} ({})", input.name, input.host), "ok");
    Ok(ServerProfileDto {
        id,
        group_name: input.group_name,
        name: input.name,
        env_tag: input.env_tag,
        host: input.host,
        port: input.port,
        username: input.username,
        auth_type: input.auth_type,
        key_path: input.key_path,
        has_password: security::has_secret(&cred_ref),
        notes: input.notes,
        jump_server_id: input.jump_server_id,
        updated_at,
    })
}

pub fn delete_server(conn: &Connection, id: &str) -> Result<(), String> {
    security::delete_secret(&format!("ssh:{id}"));
    conn.execute("DELETE FROM server_profile WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    record_op_log(conn, "SSH", "", "warning", "删除服务器", id, "ok");
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownHostRecord {
    pub host: String,
    pub port: u16,
    pub key_type: String,
    pub fingerprint: String,
    pub first_seen_at: String,
    pub verified_at: String,
}

pub fn list_known_hosts(conn: &Connection) -> Result<Vec<KnownHostRecord>, String> {
    let mut stmt = conn
        .prepare("SELECT host, port, key_type, fingerprint, first_seen_at, verified_at FROM known_host ORDER BY verified_at DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(KnownHostRecord {
                host: r.get(0)?,
                port: r.get::<_, i64>(1)? as u16,
                key_type: r.get(2)?,
                fingerprint: r.get(3)?,
                first_seen_at: r.get(4)?,
                verified_at: r.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

pub fn remove_known_host(conn: &Connection, host: &str, port: u16) -> Result<(), String> {
    conn.execute(
        "DELETE FROM known_host WHERE host = ?1 AND port = ?2",
        params![host, port as i64],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandFavorite {
    pub id: String,
    pub name: String,
    pub command: String,
    pub description: String,
    pub risk_level: String,
}

pub fn list_command_favorites(conn: &Connection) -> Result<Vec<CommandFavorite>, String> {
    let mut stmt = conn
        .prepare("SELECT id, name, command, description, risk_level FROM command_favorite ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(CommandFavorite {
                id: r.get(0)?,
                name: r.get(1)?,
                command: r.get(2)?,
                description: r.get(3)?,
                risk_level: r.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

pub fn save_command_favorite(
    conn: &Connection,
    id: Option<String>,
    name: String,
    command: String,
    description: String,
    risk_level: String,
) -> Result<CommandFavorite, String> {
    let fid = id.unwrap_or_else(|| Uuid::new_v4().to_string());
    conn.execute(
        "INSERT INTO command_favorite (id, name, command, description, risk_level)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, command=excluded.command, description=excluded.description, risk_level=excluded.risk_level",
        params![fid, name, command, description, risk_level],
    )
    .map_err(|e| e.to_string())?;
    Ok(CommandFavorite { id: fid, name, command, description, risk_level })
}

pub fn delete_command_favorite(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM command_favorite WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

// DB Connection CRUD
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbConnectionDto {
    pub id: String,
    pub group_name: String,
    pub name: String,
    pub env_tag: String,
    pub db_type: String,
    pub host: String,
    pub port: u16,
    pub database_name: String,
    pub username: String,
    pub ssl_mode: String,
    pub read_only: bool,
    pub default_limit: i64,
    pub has_password: bool,
    pub ssh_server_id: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDbConnectionInput {
    pub id: Option<String>,
    pub group_name: String,
    pub name: String,
    pub env_tag: String,
    pub db_type: String,
    pub host: String,
    pub port: u16,
    pub database_name: String,
    pub username: String,
    pub password: Option<String>,
    pub ssl_mode: String,
    pub read_only: bool,
    pub default_limit: i64,
    pub ssh_server_id: String,
}

pub fn get_db_connection(conn: &Connection, id: &str) -> Result<DbConnectionDto, String> {
    conn.query_row(
        "SELECT id, group_name, name, env_tag, db_type, host, port, database_name, username, ssl_mode, read_only, default_limit, credential_ref, ssh_server_id, updated_at
         FROM db_connection WHERE id = ?1",
        params![id],
        |r| {
            let cred_ref: String = r.get(12)?;
            Ok(DbConnectionDto {
                id: r.get(0)?,
                group_name: r.get(1)?,
                name: r.get(2)?,
                env_tag: r.get(3)?,
                db_type: r.get(4)?,
                host: r.get(5)?,
                port: r.get::<_, i64>(6)? as u16,
                database_name: r.get(7)?,
                username: r.get(8)?,
                ssl_mode: r.get(9)?,
                read_only: r.get::<_, i64>(10)? != 0,
                default_limit: r.get(11)?,
                has_password: !cred_ref.is_empty() && security::has_secret(&cred_ref),
                ssh_server_id: r.get(13)?,
                updated_at: r.get(14)?,
            })
        },
    )
    .map_err(|e| format!("找不到数据库连接: {e}"))
}

pub fn list_db_connections(conn: &Connection) -> Result<Vec<DbConnectionDto>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, group_name, name, env_tag, db_type, host, port, database_name, username, ssl_mode, read_only, default_limit, credential_ref, ssh_server_id, updated_at
             FROM db_connection ORDER BY group_name, name",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let cred_ref: String = r.get(12)?;
            Ok(DbConnectionDto {
                id: r.get(0)?,
                group_name: r.get(1)?,
                name: r.get(2)?,
                env_tag: r.get(3)?,
                db_type: r.get(4)?,
                host: r.get(5)?,
                port: r.get::<_, i64>(6)? as u16,
                database_name: r.get(7)?,
                username: r.get(8)?,
                ssl_mode: r.get(9)?,
                read_only: r.get::<_, i64>(10)? != 0,
                default_limit: r.get(11)?,
                has_password: !cred_ref.is_empty() && security::has_secret(&cred_ref),
                ssh_server_id: r.get(13)?,
                updated_at: r.get(14)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

pub fn save_db_connection(conn: &Connection, input: SaveDbConnectionInput) -> Result<DbConnectionDto, String> {
    let id = input.id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let cred_ref = format!("db:{id}");
    if let Some(pw) = &input.password {
        if !pw.is_empty() {
            security::store_secret(&cred_ref, pw)?;
        }
    }
    let updated_at = now_iso();
    conn.execute(
        "INSERT INTO db_connection (id, group_name, name, env_tag, db_type, host, port, database_name, username, ssl_mode, read_only, default_limit, credential_ref, ssh_server_id, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
         ON CONFLICT(id) DO UPDATE SET
           group_name=excluded.group_name,
           name=excluded.name,
           env_tag=excluded.env_tag,
           db_type=excluded.db_type,
           host=excluded.host,
           port=excluded.port,
           database_name=excluded.database_name,
           username=excluded.username,
           ssl_mode=excluded.ssl_mode,
           read_only=excluded.read_only,
           default_limit=excluded.default_limit,
           credential_ref=excluded.credential_ref,
           ssh_server_id=excluded.ssh_server_id,
           updated_at=excluded.updated_at",
        params![
            id,
            input.group_name,
            input.name,
            input.env_tag,
            input.db_type,
            input.host,
            input.port as i64,
            input.database_name,
            input.username,
            input.ssl_mode,
            if input.read_only { 1 } else { 0 },
            input.default_limit.max(10).min(50000),
            cred_ref,
            input.ssh_server_id,
            updated_at,
        ],
    )
    .map_err(|e| e.to_string())?;
    record_op_log(conn, "DB", &input.env_tag, "info", "保存连接", &format!("{} ({})", input.name, input.db_type), "ok");
    get_db_connection(conn, &id)
}

pub fn delete_db_connection(conn: &Connection, id: &str) -> Result<(), String> {
    security::delete_secret(&format!("db:{id}"));
    let _ = conn.execute("DELETE FROM db_schema_cache WHERE connection_id = ?1", params![id]);
    let _ = conn.execute("DELETE FROM sql_draft WHERE connection_id = ?1", params![id]);
    conn.execute("DELETE FROM db_connection WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    record_op_log(conn, "DB", "", "warning", "删除连接", id, "ok");
    Ok(())
}

// Drafts / Favorites / History
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlDraftDto {
    pub id: String,
    pub connection_id: String,
    pub database_name: String,
    pub title: String,
    pub content: String,
    pub updated_at: String,
}

pub fn list_sql_drafts(conn: &Connection, connection_id: Option<&str>) -> Result<Vec<SqlDraftDto>, String> {
    let sql = if connection_id.is_some() {
        "SELECT id, connection_id, database_name, title, content, updated_at FROM sql_draft WHERE connection_id = ?1 ORDER BY updated_at DESC"
    } else {
        "SELECT id, connection_id, database_name, title, content, updated_at FROM sql_draft ORDER BY updated_at DESC"
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let map_row = |r: &rusqlite::Row| {
        Ok(SqlDraftDto {
            id: r.get(0)?,
            connection_id: r.get(1)?,
            database_name: r.get(2)?,
            title: r.get(3)?,
            content: r.get(4)?,
            updated_at: r.get(5)?,
        })
    };
    let res: Vec<SqlDraftDto> = if let Some(cid) = connection_id {
        stmt.query_map(params![cid], |r| map_row(r)).map_err(|e| e.to_string())?.flatten().collect()
    } else {
        stmt.query_map([], |r| map_row(r)).map_err(|e| e.to_string())?.flatten().collect()
    };
    Ok(res)
}

pub fn save_sql_draft(
    conn: &Connection,
    id: String,
    connection_id: String,
    database_name: String,
    title: String,
    content: String,
) -> Result<SqlDraftDto, String> {
    let updated_at = now_iso();
    conn.execute(
        "INSERT INTO sql_draft (id, connection_id, database_name, title, content, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title, content=excluded.content, updated_at=excluded.updated_at",
        params![id, connection_id, database_name, title, content, updated_at],
    )
    .map_err(|e| e.to_string())?;
    Ok(SqlDraftDto { id, connection_id, database_name, title, content, updated_at })
}

pub fn delete_sql_draft(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM sql_draft WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlFavoriteDto {
    pub id: String,
    pub name: String,
    pub db_type: String,
    pub sql_text: String,
    pub description: String,
    pub created_at: String,
}

pub fn list_sql_favorites(conn: &Connection) -> Result<Vec<SqlFavoriteDto>, String> {
    let mut stmt = conn
        .prepare("SELECT id, name, db_type, sql_text, description, created_at FROM sql_favorite ORDER BY created_at DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(SqlFavoriteDto {
                id: r.get(0)?,
                name: r.get(1)?,
                db_type: r.get(2)?,
                sql_text: r.get(3)?,
                description: r.get(4)?,
                created_at: r.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

pub fn save_sql_favorite(
    conn: &Connection,
    id: Option<String>,
    name: String,
    db_type: String,
    sql_text: String,
    description: String,
) -> Result<SqlFavoriteDto, String> {
    let fid = id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let created_at = now_iso();
    conn.execute(
        "INSERT INTO sql_favorite (id, name, db_type, sql_text, description, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, db_type=excluded.db_type, sql_text=excluded.sql_text, description=excluded.description",
        params![fid, name, db_type, sql_text, description, created_at],
    )
    .map_err(|e| e.to_string())?;
    Ok(SqlFavoriteDto { id: fid, name, db_type, sql_text, description, created_at })
}

pub fn delete_sql_favorite(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM sql_favorite WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlHistoryItemDto {
    pub id: String,
    pub connection_id: String,
    pub database_name: String,
    pub sql_text: String,
    pub duration_ms: i64,
    pub row_count: i64,
    pub status: String,
    pub error_msg: String,
    pub executed_at: String,
}

pub fn record_sql_history(
    conn: &Connection,
    connection_id: &str,
    database_name: &str,
    sql_text: &str,
    duration_ms: i64,
    row_count: i64,
    status: &str,
    error_msg: &str,
) {
    let _ = conn.execute(
        "INSERT INTO sql_history (id, connection_id, database_name, sql_text, duration_ms, row_count, status, error_msg, executed_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            Uuid::new_v4().to_string(),
            connection_id,
            database_name,
            security::redact_sensitive(sql_text),
            duration_ms,
            row_count,
            status,
            error_msg,
            now_iso(),
        ],
    );
}

pub fn list_sql_history(
    conn: &Connection,
    connection_id: Option<&str>,
    limit: i64,
) -> Result<Vec<SqlHistoryItemDto>, String> {
    let lim = limit.max(1).min(300);
    let sql = if connection_id.is_some() {
        "SELECT id, connection_id, database_name, sql_text, duration_ms, row_count, status, error_msg, executed_at
         FROM sql_history WHERE connection_id = ?1 ORDER BY executed_at DESC LIMIT ?2"
    } else {
        "SELECT id, connection_id, database_name, sql_text, duration_ms, row_count, status, error_msg, executed_at
         FROM sql_history ORDER BY executed_at DESC LIMIT ?1"
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let map_row = |r: &rusqlite::Row| {
        Ok(SqlHistoryItemDto {
            id: r.get(0)?,
            connection_id: r.get(1)?,
            database_name: r.get(2)?,
            sql_text: r.get(3)?,
            duration_ms: r.get(4)?,
            row_count: r.get(5)?,
            status: r.get(6)?,
            error_msg: r.get(7)?,
            executed_at: r.get(8)?,
        })
    };
    let res: Vec<SqlHistoryItemDto> = if let Some(cid) = connection_id {
        stmt.query_map(params![cid, lim], map_row).map_err(|e| e.to_string())?.flatten().collect()
    } else {
        stmt.query_map(params![lim], map_row).map_err(|e| e.to_string())?.flatten().collect()
    };
    Ok(res)
}

pub fn cache_schema_json(conn: &Connection, connection_id: &str, db_name: &str, json: &str) {
    let _ = conn.execute(
        "INSERT INTO db_schema_cache (connection_id, database_name, payload_json, synced_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(connection_id, database_name) DO UPDATE SET payload_json=excluded.payload_json, synced_at=excluded.synced_at",
        params![connection_id, db_name, json, now_iso()],
    );
}

pub fn load_schema_cache(conn: &Connection, connection_id: &str, db_name: &str) -> Option<(String, String)> {
    conn.query_row(
        "SELECT payload_json, synced_at FROM db_schema_cache WHERE connection_id = ?1 AND database_name = ?2",
        params![connection_id, db_name],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .ok()
}

pub fn create_demo_sqlite_file(demo_path: &str) -> Result<(), String> {
    let demo = Connection::open(demo_path).map_err(|e| e.to_string())?;
    demo.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            email TEXT,
            department TEXT,
            role TEXT NOT NULL DEFAULT 'user',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS orders (
            order_id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            product_name TEXT NOT NULL,
            amount REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id)
        );

        CREATE TABLE IF NOT EXISTS server_nodes (
            node_id INTEGER PRIMARY KEY AUTOINCREMENT,
            hostname TEXT NOT NULL,
            ip_address TEXT NOT NULL,
            region TEXT,
            env TEXT NOT NULL DEFAULT 'DEV',
            cpu_cores INTEGER NOT NULL DEFAULT 4,
            mem_gb INTEGER NOT NULL DEFAULT 16
        );

        INSERT OR IGNORE INTO users (id, username, email, department, role) VALUES
            (1, 'alice', 'alice@winops.local', '基础架构', 'admin'),
            (2, 'bob', 'bob@winops.local', '数据平台', 'dba'),
            (3, 'carol', 'carol@winops.local', '安全合规', 'auditor'),
            (4, 'david', 'david@winops.local', '应用研发', 'dev'),
            (5, 'eve', 'eve@winops.local', '运维值班', 'sre');

        INSERT OR IGNORE INTO orders (order_id, user_id, product_name, amount, status) VALUES
            (101, 1, '云服务器 ECS-4C8G', 299.00, 'paid'),
            (102, 2, '对象存储 1TB 年包', 88.50, 'paid'),
            (103, 3, 'SSL 通配符证书', 420.00, 'pending'),
            (104, 1, '负载均衡 SLB', 156.00, 'paid'),
            (105, 4, '测试数据库 RDS-2C4G', 199.00, 'refunded'),
            (106, 5, '日志审计套餐', 120.00, 'paid');

        INSERT OR IGNORE INTO server_nodes (node_id, hostname, ip_address, region, env, cpu_cores, mem_gb) VALUES
            (1, 'app-prod-01', '10.10.1.11', '华东一区', 'PROD', 16, 64),
            (2, 'db-prod-01', '10.10.2.21', '华东一区', 'PROD', 32, 128),
            (3, 'app-test-01', '10.20.1.15', '华北二区', 'TEST', 8, 32),
            (4, 'dev-box-01', '192.168.10.8', '本地机房', 'DEV', 8, 16);
        ",
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

// ---------- Hosts Profiles ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostsProfileDto {
    pub id: String,
    pub name: String,
    pub content: String,
    pub enabled: bool,
    pub updated_at: String,
}

pub fn list_hosts_profiles(conn: &Connection) -> Result<Vec<HostsProfileDto>, String> {
    let mut stmt = conn
        .prepare("SELECT id, name, content, enabled, updated_at FROM hosts_profile ORDER BY updated_at DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(HostsProfileDto {
                id: r.get(0)?,
                name: r.get(1)?,
                content: r.get(2)?,
                enabled: r.get::<_, i64>(3)? != 0,
                updated_at: r.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

pub fn save_hosts_profile(
    conn: &Connection,
    id: Option<String>,
    name: String,
    content: String,
    enabled: bool,
) -> Result<HostsProfileDto, String> {
    let pid = id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let updated_at = now_iso();
    conn.execute(
        "INSERT INTO hosts_profile (id, name, content, enabled, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, content=excluded.content, enabled=excluded.enabled, updated_at=excluded.updated_at",
        params![pid, name, content, if enabled { 1 } else { 0 }, updated_at],
    )
    .map_err(|e| e.to_string())?;
    Ok(HostsProfileDto { id: pid, name, content, enabled, updated_at })
}

pub fn delete_hosts_profile(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM hosts_profile WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

// ---------- API Client SQLite Persistence ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiEnvDto {
    pub id: String,
    pub name: String,
    pub vars_json: String,
    pub is_active: bool,
    pub updated_at: String,
}

pub fn list_api_envs(conn: &Connection) -> Result<Vec<ApiEnvDto>, String> {
    let mut stmt = conn
        .prepare("SELECT id, name, vars_json, is_active, updated_at FROM api_env ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ApiEnvDto {
                id: r.get(0)?,
                name: r.get(1)?,
                vars_json: r.get(2)?,
                is_active: r.get::<_, i64>(3)? != 0,
                updated_at: r.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

pub fn save_api_env(
    conn: &Connection,
    id: Option<String>,
    name: String,
    vars_json: String,
    is_active: bool,
) -> Result<ApiEnvDto, String> {
    let eid = id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let updated_at = now_iso();
    if is_active {
        let _ = conn.execute("UPDATE api_env SET is_active = 0", []);
    }
    conn.execute(
        "INSERT INTO api_env (id, name, vars_json, is_active, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, vars_json=excluded.vars_json, is_active=excluded.is_active, updated_at=excluded.updated_at",
        params![eid, name, vars_json, if is_active { 1 } else { 0 }, updated_at],
    )
    .map_err(|e| e.to_string())?;
    Ok(ApiEnvDto { id: eid, name, vars_json, is_active, updated_at })
}

pub fn delete_api_env(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM api_env WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiRequestDto {
    pub id: String,
    pub collection_name: String,
    pub name: String,
    pub method: String,
    pub url: String,
    pub params_json: String,
    pub headers_json: String,
    pub auth_type: String,
    pub auth_token: String,
    pub auth_user: String,
    pub auth_pass: String,
    pub body_type: String,
    pub body: String,
    pub updated_at: String,
}

pub fn list_api_requests(conn: &Connection) -> Result<Vec<ApiRequestDto>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, collection_name, name, method, url, params_json, headers_json, auth_type, auth_token, auth_user, auth_pass, body_type, body, updated_at
             FROM api_request ORDER BY collection_name, name",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ApiRequestDto {
                id: r.get(0)?,
                collection_name: r.get(1)?,
                name: r.get(2)?,
                method: r.get(3)?,
                url: r.get(4)?,
                params_json: r.get(5)?,
                headers_json: r.get(6)?,
                auth_type: r.get(7)?,
                auth_token: r.get(8)?,
                auth_user: r.get(9)?,
                auth_pass: r.get(10)?,
                body_type: r.get(11)?,
                body: r.get(12)?,
                updated_at: r.get(13)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

pub fn save_api_request(conn: &Connection, mut req: ApiRequestDto) -> Result<ApiRequestDto, String> {
    if req.id.trim().is_empty() {
        req.id = Uuid::new_v4().to_string();
    }
    if req.collection_name.trim().is_empty() {
        req.collection_name = "默认集合".to_string();
    }
    req.updated_at = now_iso();
    conn.execute(
        "INSERT INTO api_request (id, collection_name, name, method, url, params_json, headers_json, auth_type, auth_token, auth_user, auth_pass, body_type, body, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
         ON CONFLICT(id) DO UPDATE SET
           collection_name=excluded.collection_name, name=excluded.name, method=excluded.method, url=excluded.url,
           params_json=excluded.params_json, headers_json=excluded.headers_json, auth_type=excluded.auth_type,
           auth_token=excluded.auth_token, auth_user=excluded.auth_user, auth_pass=excluded.auth_pass,
           body_type=excluded.body_type, body=excluded.body, updated_at=excluded.updated_at",
        params![
            req.id, req.collection_name, req.name, req.method, req.url,
            req.params_json, req.headers_json, req.auth_type, req.auth_token,
            req.auth_user, req.auth_pass, req.body_type, req.body, req.updated_at,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(req)
}

pub fn delete_api_request(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM api_request WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiHistoryDto {
    pub id: String,
    pub method: String,
    pub url: String,
    pub status_code: Option<u16>,
    pub latency_ms: i64,
    pub request_json: String,
    pub executed_at: String,
}

pub fn record_api_history(
    conn: &Connection,
    method: &str,
    url: &str,
    status_code: Option<u16>,
    latency_ms: i64,
    request_json: &str,
) {
    let _ = conn.execute(
        "INSERT INTO api_history (id, method, url, status_code, latency_ms, request_json, executed_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            Uuid::new_v4().to_string(),
            method,
            url,
            status_code.map(|s| s as i64),
            latency_ms,
            request_json,
            now_iso(),
        ],
    );
    let _ = conn.execute(
        "DELETE FROM api_history WHERE id NOT IN (SELECT id FROM api_history ORDER BY executed_at DESC LIMIT 120)",
        [],
    );
}

pub fn list_api_history(conn: &Connection, limit: i64) -> Result<Vec<ApiHistoryDto>, String> {
    let mut stmt = conn
        .prepare("SELECT id, method, url, status_code, latency_ms, request_json, executed_at FROM api_history ORDER BY executed_at DESC LIMIT ?1")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![limit.clamp(1, 200)], |r| {
            Ok(ApiHistoryDto {
                id: r.get(0)?,
                method: r.get(1)?,
                url: r.get(2)?,
                status_code: r.get::<_, Option<i64>>(3)?.map(|v| v as u16),
                latency_ms: r.get(4)?,
                request_json: r.get(5)?,
                executed_at: r.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

pub fn clear_api_history(conn: &Connection) -> Result<(), String> {
    conn.execute("DELETE FROM api_history", [])
        .map_err(|e| e.to_string())?;
    Ok(())
}

// AI Assistant Message Persistence
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiMessageDto {
    pub id: String,
    pub role: String,
    pub content: String,
    pub sql_blocks_json: String,
    pub tool_calls_json: String,
    pub action_cards_json: String,
    pub model: String,
    pub latency_ms: i64,
    pub created_at: String,
}

pub fn list_ai_messages(conn: &Connection, limit: i64) -> Result<Vec<AiMessageDto>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, role, content, sql_blocks_json, tool_calls_json, action_cards_json, model, latency_ms, created_at
             FROM ai_message
             ORDER BY created_at DESC
             LIMIT ?1",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![limit.clamp(1, 200)], |r| {
            Ok(AiMessageDto {
                id: r.get(0)?,
                role: r.get(1)?,
                content: r.get(2)?,
                sql_blocks_json: r.get(3)?,
                tool_calls_json: r.get(4)?,
                action_cards_json: r.get(5)?,
                model: r.get(6)?,
                latency_ms: r.get(7)?,
                created_at: r.get(8)?,
            })
        })
        .map_err(|e| e.to_string())?;
    let mut out: Vec<AiMessageDto> = rows.flatten().collect();
    out.reverse();
    Ok(out)
}

#[allow(clippy::too_many_arguments)]
pub fn save_ai_message(
    conn: &Connection,
    role: &str,
    content: &str,
    sql_blocks_json: &str,
    tool_calls_json: &str,
    action_cards_json: &str,
    model: &str,
    latency_ms: i64,
) -> Result<AiMessageDto, String> {
    let id = Uuid::new_v4().to_string();
    let created_at = now_iso();
    conn.execute(
        "INSERT INTO ai_message (id, role, content, sql_blocks_json, tool_calls_json, action_cards_json, model, latency_ms, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            id,
            role,
            content,
            sql_blocks_json,
            tool_calls_json,
            action_cards_json,
            model,
            latency_ms,
            created_at
        ],
    )
    .map_err(|e| e.to_string())?;
    let _ = conn.execute(
        "DELETE FROM ai_message WHERE id NOT IN (SELECT id FROM ai_message ORDER BY created_at DESC LIMIT 200)",
        [],
    );
    Ok(AiMessageDto {
        id,
        role: role.to_string(),
        content: content.to_string(),
        sql_blocks_json: sql_blocks_json.to_string(),
        tool_calls_json: tool_calls_json.to_string(),
        action_cards_json: action_cards_json.to_string(),
        model: model.to_string(),
        latency_ms,
        created_at,
    })
}

pub fn clear_ai_messages(conn: &Connection) -> Result<(), String> {
    conn.execute("DELETE FROM ai_message", [])
        .map_err(|e| e.to_string())?;
    Ok(())
}
