mod core;
mod modules;
mod security;
mod storage;

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

use tauri::{AppHandle, Manager, State};

use crate::core::{hidden_command, now_iso, resolve_app_paths, AppPathsInfo, AppState, SysMonitorState};
use crate::modules::{ai, backup, database, docker, kafka_client, mongo_client, mqtt_client, network, ops_win, redis_client, ssh, system, tunnel};
use crate::storage::{
    ApiEnvDto, ApiHistoryDto, ApiRequestDto, CommandFavorite, DbConnectionDto, HostsProfileDto,
    KnownHostRecord, OperationLogItem, SaveDbConnectionInput, SaveServerInput, ServerProfileDto,
    SqlDraftDto, SqlFavoriteDto, SqlHistoryItemDto,
};

async fn resolve_db_dto(state: &AppState, connection_id: &str) -> Result<DbConnectionDto, String> {
    let mut dto = {
        let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
        storage::get_db_connection(&db, connection_id)?
    };
    if !dto.ssh_server_id.trim().is_empty() && dto.db_type != "sqlite" {
        let (eff_host, eff_port) =
            tunnel::ensure_db_tunnel(&state.paths.db_path, &state.tunnels, &dto).await?;
        dto.host = eff_host;
        dto.port = eff_port;
    }
    Ok(dto)
}

#[tauri::command]
fn get_app_paths(state: State<'_, AppState>) -> AppPathsInfo {
    state.paths.clone()
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Result<HashMap<String, String>, String> {
    let conn = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::get_settings(&conn)
}

#[tauri::command]
fn save_setting(state: State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    let conn = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::save_setting(&conn, &key, &value)
}

#[tauri::command]
fn list_operation_logs(state: State<'_, AppState>, limit: i64) -> Result<Vec<OperationLogItem>, String> {
    let conn = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::list_operation_logs(&conn, limit)
}

#[tauri::command]
fn backup_database(state: State<'_, AppState>) -> Result<String, String> {
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let dest = Path::new(&state.paths.backups_dir).join(format!("winops-{stamp}.db"));
    let conn = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
    std::fs::copy(&state.paths.db_path, &dest).map_err(|e| format!("备份失败: {e}"))?;
    let out = dest.to_string_lossy().to_string();
    storage::record_op_log(&conn, "SYSTEM", "", "info", "备份本地数据库", &out, "ok");
    Ok(out)
}

#[tauri::command]
fn open_path_in_explorer(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if p.is_file() {
        hidden_command("explorer").arg("/select,").arg(&path).spawn().map_err(|e| e.to_string())?;
    } else {
        hidden_command("explorer").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn restart_as_admin(app: AppHandle) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let script = format!(
        "Start-Process -FilePath '{}' -Verb RunAs",
        exe.to_string_lossy().replace('\'', "''")
    );
    hidden_command("powershell")
        .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script])
        .spawn()
        .map_err(|e| format!("启动提权失败: {e}"))?;
    app.exit(0);
    Ok(())
}

// System commands
#[tauri::command]
fn get_system_snapshot(state: State<'_, AppState>) -> Result<system::SystemSnapshot, String> {
    let mut mon = state.monitor.lock().map_err(|_| "监控锁异常".to_string())?;
    Ok(system::sample_snapshot(&mut mon))
}

#[tauri::command]
fn list_processes(state: State<'_, AppState>) -> Result<Vec<system::ProcessInfo>, String> {
    let mut mon = state.monitor.lock().map_err(|_| "监控锁异常".to_string())?;
    Ok(system::list_processes(&mut mon))
}

#[tauri::command]
fn kill_process(state: State<'_, AppState>, pid: u32) -> Result<String, String> {
    let res = {
        let mut mon = state.monitor.lock().map_err(|_| "监控锁异常".to_string())?;
        system::kill_process(&mut mon, pid)
    };
    if let Ok(conn) = state.db.lock() {
        storage::record_op_log(
            &conn,
            "SYSTEM",
            "",
            "danger",
            "结束进程",
            &format!("PID {pid}"),
            if res.is_ok() { "ok" } else { "error" },
        );
    }
    res
}

#[tauri::command]
async fn list_services() -> Result<Vec<system::ServiceInfo>, String> {
    tokio::task::spawn_blocking(system::list_windows_services)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn control_service(
    state: State<'_, AppState>,
    name: String,
    action: String,
) -> Result<String, String> {
    let n = name.clone();
    let a = action.clone();
    let res = tokio::task::spawn_blocking(move || system::control_windows_service(&n, &a))
        .await
        .map_err(|e| e.to_string())?;
    if let Ok(conn) = state.db.lock() {
        storage::record_op_log(
            &conn,
            "SERVICE",
            "",
            if action == "stop" { "warning" } else { "info" },
            &format!("服务操作 {action}"),
            &name,
            if res.is_ok() { "ok" } else { "error" },
        );
    }
    res
}

#[tauri::command]
fn list_ports(state: State<'_, AppState>) -> Result<Vec<system::PortInfo>, String> {
    let mut mon = state.monitor.lock().map_err(|_| "监控锁异常".to_string())?;
    system::list_ports(&mut mon)
}

// Database commands
#[tauri::command]
fn list_db_connections(state: State<'_, AppState>) -> Result<Vec<DbConnectionDto>, String> {
    let conn = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::list_db_connections(&conn)
}

#[tauri::command]
fn save_db_connection(state: State<'_, AppState>, conn: SaveDbConnectionInput) -> Result<DbConnectionDto, String> {
    if let Some(ref id) = conn.id {
        state.tunnels.close_for_conn(id);
    }
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::save_db_connection(&db, conn)
}

#[tauri::command]
fn delete_db_connection(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.tunnels.close_for_conn(&id);
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::delete_db_connection(&db, &id)
}

#[tauri::command]
fn close_db_tunnel(state: State<'_, AppState>, connection_id: String) -> Result<(), String> {
    state.tunnels.close_for_conn(&connection_id);
    Ok(())
}

#[tauri::command]
fn create_demo_sqlite_db(state: State<'_, AppState>) -> Result<DbConnectionDto, String> {
    storage::create_demo_sqlite_file(&state.paths.demo_db_path)?;
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    let existing = storage::list_db_connections(&db)?;
    if let Some(found) = existing.into_iter().find(|c| c.database_name == state.paths.demo_db_path) {
        return Ok(found);
    }
    storage::save_db_connection(
        &db,
        SaveDbConnectionInput {
            id: None,
            group_name: "本地示例".to_string(),
            name: "WinOps 示例库".to_string(),
            env_tag: "DEV".to_string(),
            db_type: "sqlite".to_string(),
            host: String::new(),
            port: 0,
            database_name: state.paths.demo_db_path.clone(),
            username: String::new(),
            password: None,
            ssl_mode: "disable".to_string(),
            read_only: false,
            default_limit: 1000,
            ssh_server_id: String::new(),
        },
    )
}

#[tauri::command]
async fn test_db_connection(state: State<'_, AppState>, id: String) -> Result<String, String> {
    let dto = resolve_db_dto(&state, &id).await?;
    let pw = crate::security::load_secret(&format!("db:{id}")).unwrap_or_default();
    let input = SaveDbConnectionInput {
        id: Some(dto.id),
        group_name: dto.group_name,
        name: dto.name,
        env_tag: dto.env_tag,
        db_type: dto.db_type,
        host: dto.host,
        port: dto.port,
        database_name: dto.database_name,
        username: dto.username,
        password: Some(pw),
        ssl_mode: dto.ssl_mode,
        read_only: dto.read_only,
        default_limit: dto.default_limit,
        ssh_server_id: String::new(),
    };
    database::test_connection_raw(input).await
}

#[tauri::command]
async fn test_db_connection_raw(state: State<'_, AppState>, mut conn: SaveDbConnectionInput) -> Result<String, String> {
    if !conn.ssh_server_id.trim().is_empty() && conn.db_type != "sqlite" {
        let tmp_id = conn.id.clone().unwrap_or_else(|| format!("test-{}", uuid::Uuid::new_v4()));
        let tmp_dto = DbConnectionDto {
            id: tmp_id.clone(),
            group_name: conn.group_name.clone(),
            name: conn.name.clone(),
            env_tag: conn.env_tag.clone(),
            db_type: conn.db_type.clone(),
            host: conn.host.clone(),
            port: conn.port,
            database_name: conn.database_name.clone(),
            username: conn.username.clone(),
            ssl_mode: conn.ssl_mode.clone(),
            read_only: conn.read_only,
            default_limit: conn.default_limit,
            has_password: false,
            ssh_server_id: conn.ssh_server_id.clone(),
            updated_at: String::new(),
        };
        let (eff_host, eff_port) = tunnel::ensure_db_tunnel(&state.paths.db_path, &state.tunnels, &tmp_dto).await?;
        conn.host = eff_host;
        conn.port = eff_port;
        let res = database::test_connection_raw(conn).await;
        if tmp_id.starts_with("test-") {
            state.tunnels.close_for_conn(&tmp_id);
        }
        return res;
    }
    database::test_connection_raw(conn).await
}

#[tauri::command]
async fn list_databases(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<Vec<database::DatabaseInfo>, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    database::list_databases(&dto).await
}

#[tauri::command]
async fn list_db_objects(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    force_refresh: bool,
) -> Result<database::DatabaseObjects, String> {
    {
        let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
        if !force_refresh {
            if let Some((json, synced_at)) = storage::load_schema_cache(&db, &connection_id, &database_name) {
                if let Ok(mut cached) = serde_json::from_str::<database::DatabaseObjects>(&json) {
                    cached.synced_at = synced_at;
                    cached.from_cache = true;
                    return Ok(cached);
                }
            }
        }
    }
    let dto = resolve_db_dto(&state, &connection_id).await?;

    let (tables, views, routines) = database::introspect_database_objects(&dto, &database_name).await?;
    let objects = database::DatabaseObjects {
        connection_id: connection_id.clone(),
        database_name: database_name.clone(),
        tables,
        views,
        routines,
        synced_at: now_iso(),
        from_cache: false,
    };

    if let Ok(json) = serde_json::to_string(&objects) {
        if let Ok(db) = state.db.lock() {
            storage::cache_schema_json(&db, &connection_id, &database_name, &json);
        }
    }

    Ok(objects)
}

#[tauri::command]
async fn get_table_structure(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    table_name: String,
) -> Result<database::TableStructureDetail, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    database::get_table_structure(&dto, &database_name, &table_name).await
}

#[tauri::command]
async fn get_table_data(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    table_name: String,
    page: i64,
    page_size: i64,
    order_by: Option<String>,
    order_dir: Option<String>,
    where_filter: Option<String>,
) -> Result<database::TableDataResult, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    database::get_table_data(
        &dto,
        &database_name,
        &table_name,
        page,
        page_size,
        order_by.as_deref(),
        order_dir.as_deref(),
        where_filter.as_deref(),
    )
    .await
}

#[tauri::command]
async fn apply_table_edits(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    table_name: String,
    batch: database::TableEditBatch,
) -> Result<database::ApplyEditsResult, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    let res = database::apply_table_edits(&dto, &database_name, &table_name, batch).await;
    if let Ok(db) = state.db.lock() {
        storage::record_op_log(
            &db,
            "DB",
            &dto.env_tag,
            if dto.env_tag == "PROD" { "warning" } else { "info" },
            "编辑表数据",
            &format!("{database_name}.{table_name}"),
            if res.is_ok() { "ok" } else { "error" },
        );
    }
    res
}

#[tauri::command]
async fn create_database(
    state: State<'_, AppState>,
    connection_id: String,
    name: String,
    charset: String,
    collation: String,
) -> Result<String, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    let res = database::create_database(&dto, &name, &charset, &collation).await;
    if let Ok(db) = state.db.lock() {
        storage::record_op_log(&db, "DB", &dto.env_tag, "warning", "创建数据库", &name, if res.is_ok() { "ok" } else { "error" });
    }
    res
}

#[tauri::command]
async fn drop_database(
    state: State<'_, AppState>,
    connection_id: String,
    name: String,
) -> Result<String, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    let res = database::drop_database(&dto, &name).await;
    if let Ok(db) = state.db.lock() {
        storage::record_op_log(&db, "DB", &dto.env_tag, "danger", "删除数据库", &name, if res.is_ok() { "ok" } else { "error" });
    }
    res
}

#[tauri::command]
async fn copy_table(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    table_name: String,
    new_name: String,
    with_data: bool,
) -> Result<String, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    let res = database::copy_table(&dto, &database_name, &table_name, &new_name, with_data).await;
    if let Ok(db) = state.db.lock() {
        storage::record_op_log(&db, "DB", &dto.env_tag, "warning", "复制表", &format!("{table_name} -> {new_name}"), if res.is_ok() { "ok" } else { "error" });
    }
    res
}

#[tauri::command]
async fn rename_table(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    old_name: String,
    new_name: String,
) -> Result<String, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    let res = database::rename_table(&dto, &database_name, &old_name, &new_name).await;
    if let Ok(db) = state.db.lock() {
        storage::record_op_log(&db, "DB", &dto.env_tag, "warning", "重命名表", &format!("{old_name} -> {new_name}"), if res.is_ok() { "ok" } else { "error" });
    }
    res
}

#[tauri::command]
async fn exec_ddl_statements(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    statements: Vec<String>,
) -> Result<String, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    let res = database::exec_ddl_statements(&dto, &database_name, statements.clone()).await;
    if let Ok(db) = state.db.lock() {
        storage::record_op_log(
            &db,
            "DB",
            &dto.env_tag,
            if dto.env_tag == "PROD" { "danger" } else { "warning" },
            "变更表结构",
            &format!("{database_name} ({} DDL)", statements.len()),
            if res.is_ok() { "ok" } else { "error" },
        );
    }
    res
}

#[tauri::command]
async fn table_ddl_action(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    table_name: String,
    action: String,
    is_view: bool,
) -> Result<String, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    let res = database::table_ddl_action(&dto, &database_name, &table_name, &action, is_view).await;
    if let Ok(db) = state.db.lock() {
        storage::record_op_log(
            &db,
            "DB",
            &dto.env_tag,
            "danger",
            &format!("表操作 {action}"),
            &format!("{database_name}.{table_name}"),
            if res.is_ok() { "ok" } else { "error" },
        );
    }
    res
}

#[tauri::command]
fn assess_sql_risk(
    state: State<'_, AppState>,
    connection_id: String,
    sql: String,
) -> Result<database::SqlRiskAssessment, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    let dto = storage::get_db_connection(&db, &connection_id)?;
    Ok(database::assess_sql_risk(&dto, &sql))
}

#[tauri::command]
async fn execute_sql(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: Option<String>,
    sql: String,
    limit: i64,
    confirm_danger: bool,
) -> Result<database::SqlQueryResult, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;

    let risk = database::assess_sql_risk(&dto, &sql);
    if risk.level == "blocked" {
        return Err(risk.reasons.join("；"));
    }
    if risk.level == "danger" && !confirm_danger {
        return Err("高危 SQL 未经二次确认，后端已拒绝执行。".to_string());
    }

    let exec_res = database::execute_query(&dto, database_name.as_deref(), &sql, limit).await;

    if let Ok(db) = state.db.lock() {
        let log_db = database_name.as_deref().unwrap_or(&dto.database_name);
        match &exec_res {
            Ok(res) => {
                storage::record_sql_history(
                    &db,
                    &connection_id,
                    if res.active_database.is_empty() { log_db } else { &res.active_database },
                    &sql,
                    res.execution_ms as i64,
                    res.affected_rows as i64,
                    "ok",
                    "",
                );
                if risk.level != "safe" {
                    storage::record_op_log(&db, "DB", &dto.env_tag, &risk.level, &risk.statement_type, &dto.name, "ok");
                }
            }
            Err(err) => {
                storage::record_sql_history(&db, &connection_id, log_db, &sql, 0, 0, "error", err);
            }
        }
    }

    exec_res
}

#[tauri::command]
fn list_sql_drafts(state: State<'_, AppState>, connection_id: Option<String>) -> Result<Vec<SqlDraftDto>, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::list_sql_drafts(&db, connection_id.as_deref())
}

#[tauri::command]
fn save_sql_draft(
    state: State<'_, AppState>,
    draft: serde_json::Value,
) -> Result<SqlDraftDto, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    let id = draft.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let cid = draft.get("connectionId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let dbname = draft.get("databaseName").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let title = draft.get("title").and_then(|v| v.as_str()).unwrap_or("查询").to_string();
    let content = draft.get("content").and_then(|v| v.as_str()).unwrap_or("").to_string();
    storage::save_sql_draft(&db, id, cid, dbname, title, content)
}

#[tauri::command]
fn delete_sql_draft(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::delete_sql_draft(&db, &id)
}

#[tauri::command]
fn list_sql_favorites(state: State<'_, AppState>) -> Result<Vec<SqlFavoriteDto>, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::list_sql_favorites(&db)
}

#[tauri::command]
fn save_sql_favorite(state: State<'_, AppState>, fav: serde_json::Value) -> Result<SqlFavoriteDto, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    let id = fav.get("id").and_then(|v| v.as_str()).map(|s| s.to_string());
    let name = fav.get("name").and_then(|v| v.as_str()).unwrap_or("SQL").to_string();
    let db_type = fav.get("dbType").and_then(|v| v.as_str()).unwrap_or("sqlite").to_string();
    let sql_text = fav.get("sqlText").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let desc = fav.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string();
    storage::save_sql_favorite(&db, id, name, db_type, sql_text, desc)
}

#[tauri::command]
fn delete_sql_favorite(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::delete_sql_favorite(&db, &id)
}

#[tauri::command]
fn list_sql_history(
    state: State<'_, AppState>,
    connection_id: Option<String>,
    limit: i64,
) -> Result<Vec<SqlHistoryItemDto>, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::list_sql_history(&db, connection_id.as_deref(), limit)
}

#[tauri::command]
fn export_query_to_file(file_path: String, content: String) -> Result<(), String> {
    std::fs::write(&file_path, content).map_err(|e| format!("写入导出文件失败: {e}"))
}

// Redis commands
#[tauri::command]
async fn redis_list_dbs(state: State<'_, AppState>, connection_id: String) -> Result<Vec<redis_client::RedisDbInfo>, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    redis_client::list_db_counts(&dto).await
}

#[tauri::command]
async fn redis_scan_keys(
    state: State<'_, AppState>,
    connection_id: String,
    db_index: u32,
    pattern: String,
    limit: usize,
) -> Result<Vec<redis_client::RedisKeySummary>, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    redis_client::scan_keys(&dto, db_index, &pattern, limit).await
}

#[tauri::command]
async fn redis_batch_delete_prefix(
    state: State<'_, AppState>,
    connection_id: String,
    db_index: u32,
    pattern: String,
    dry_run: bool,
) -> Result<Vec<String>, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    redis_client::batch_delete_prefix(&dto, db_index, &pattern, dry_run).await
}

#[tauri::command]
async fn redis_scan_big_keys(
    state: State<'_, AppState>,
    connection_id: String,
    db_index: u32,
    pattern: String,
    limit: usize,
) -> Result<Vec<redis_client::RedisBigKeyItem>, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    redis_client::scan_big_keys(&dto, db_index, &pattern, limit).await
}

#[tauri::command]
async fn redis_get_key(
    state: State<'_, AppState>,
    connection_id: String,
    db_index: u32,
    key: String,
) -> Result<redis_client::RedisKeyDetail, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    redis_client::get_key_detail(&dto, db_index, &key).await
}

#[tauri::command]
async fn redis_set_string(
    state: State<'_, AppState>,
    connection_id: String,
    db_index: u32,
    key: String,
    value: String,
    ttl_secs: Option<i64>,
) -> Result<(), String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    redis_client::set_string_key(&dto, db_index, &key, &value, ttl_secs).await
}

#[tauri::command]
async fn redis_delete_key(
    state: State<'_, AppState>,
    connection_id: String,
    db_index: u32,
    key: String,
) -> Result<(), String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    redis_client::delete_key(&dto, db_index, &key).await
}

#[tauri::command]
async fn redis_set_ttl(
    state: State<'_, AppState>,
    connection_id: String,
    db_index: u32,
    key: String,
    ttl_secs: i64,
) -> Result<(), String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    redis_client::set_key_ttl(&dto, db_index, &key, ttl_secs).await
}

#[tauri::command]
async fn redis_edit_collection(
    state: State<'_, AppState>,
    connection_id: String,
    db_index: u32,
    key: String,
    op: String,
    field: String,
    value: String,
) -> Result<(), String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    redis_client::edit_collection_item(&dto, db_index, &key, &op, &field, &value).await
}

#[tauri::command]
async fn redis_exec_command(
    state: State<'_, AppState>,
    connection_id: String,
    db_index: u32,
    command: String,
) -> Result<String, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    redis_client::exec_command(&dto, db_index, &command).await
}

// MQTT commands
#[tauri::command]
async fn mqtt_connect(
    app: AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
    client_id: Option<String>,
) -> Result<(), String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    mqtt_client::connect(app, &state, &dto, client_id).await
}

#[tauri::command]
async fn mqtt_disconnect(state: State<'_, AppState>, connection_id: String) -> Result<(), String> {
    mqtt_client::disconnect(&state, &connection_id).await;
    Ok(())
}

#[tauri::command]
async fn mqtt_subscribe(
    state: State<'_, AppState>,
    connection_id: String,
    topic: String,
    qos: u8,
) -> Result<(), String> {
    mqtt_client::subscribe(&state, &connection_id, &topic, qos).await
}

#[tauri::command]
async fn mqtt_unsubscribe(
    state: State<'_, AppState>,
    connection_id: String,
    topic: String,
) -> Result<(), String> {
    mqtt_client::unsubscribe(&state, &connection_id, &topic).await
}

#[tauri::command]
async fn mqtt_publish(
    state: State<'_, AppState>,
    connection_id: String,
    topic: String,
    payload: String,
    qos: u8,
    retain: bool,
) -> Result<(), String> {
    let dto = {
        let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
        storage::get_db_connection(&db, &connection_id)?
    };
    mqtt_client::publish(&state, &dto, &topic, &payload, qos, retain).await
}

// MongoDB commands
#[tauri::command]
async fn mongo_list_dbs(state: State<'_, AppState>, connection_id: String) -> Result<Vec<mongo_client::MongoDbInfo>, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    mongo_client::list_databases(&dto).await
}

#[tauri::command]
async fn mongo_list_collections(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
) -> Result<Vec<mongo_client::MongoCollectionInfo>, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    mongo_client::list_collections(&dto, &database_name).await
}

#[tauri::command]
async fn mongo_find_docs(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    collection: String,
    filter_json: String,
    sort_json: String,
    skip: u64,
    limit: i64,
) -> Result<mongo_client::MongoFindResult, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    mongo_client::find_docs(&dto, &database_name, &collection, &filter_json, &sort_json, skip, limit).await
}

#[tauri::command]
async fn mongo_insert_doc(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    collection: String,
    doc_json: String,
) -> Result<String, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    mongo_client::insert_doc(&dto, &database_name, &collection, &doc_json).await
}

#[tauri::command]
async fn mongo_update_doc(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    collection: String,
    id_json: String,
    new_doc_json: String,
) -> Result<u64, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    mongo_client::update_doc(&dto, &database_name, &collection, &id_json, &new_doc_json).await
}

#[tauri::command]
async fn mongo_delete_doc(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    collection: String,
    id_json: String,
) -> Result<u64, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    mongo_client::delete_doc(&dto, &database_name, &collection, &id_json).await
}

#[tauri::command]
async fn mongo_drop_collection(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    collection: String,
) -> Result<(), String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    mongo_client::drop_collection(&dto, &database_name, &collection).await
}

#[tauri::command]
async fn mongo_run_command(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    cmd_json: String,
) -> Result<serde_json::Value, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    mongo_client::run_command(&dto, &database_name, &cmd_json).await
}

// Kafka commands
#[tauri::command]
async fn kafka_list_topics(
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<Vec<kafka_client::KafkaTopicInfo>, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    kafka_client::list_topics(&dto).await
}

#[tauri::command]
async fn kafka_topic_partitions(
    state: State<'_, AppState>,
    connection_id: String,
    topic: String,
) -> Result<Vec<kafka_client::KafkaPartitionInfo>, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    kafka_client::topic_partitions(&dto, &topic).await
}

#[tauri::command]
async fn kafka_fetch_messages(
    state: State<'_, AppState>,
    connection_id: String,
    topic: String,
    partition: i32,
    offset_mode: String,
    start_offset: i64,
    limit: usize,
) -> Result<Vec<kafka_client::KafkaMessageRecord>, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    kafka_client::fetch_messages(&dto, &topic, partition, &offset_mode, start_offset, limit).await
}

#[tauri::command]
async fn kafka_produce_message(
    state: State<'_, AppState>,
    connection_id: String,
    topic: String,
    partition: i32,
    key: String,
    value: String,
    headers: Vec<(String, String)>,
) -> Result<i64, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    kafka_client::produce_message(&dto, &topic, partition, &key, &value, headers).await
}

#[tauri::command]
async fn kafka_create_topic(
    state: State<'_, AppState>,
    connection_id: String,
    name: String,
    partitions: i32,
    replication_factor: i16,
) -> Result<(), String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    kafka_client::create_topic(&dto, &name, partitions, replication_factor).await
}

#[tauri::command]
async fn kafka_delete_topic(
    state: State<'_, AppState>,
    connection_id: String,
    name: String,
) -> Result<(), String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    kafka_client::delete_topic(&dto, &name).await
}

// SSH / SFTP commands
#[tauri::command]
fn list_servers(state: State<'_, AppState>) -> Result<Vec<ServerProfileDto>, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::list_servers(&db)
}

#[tauri::command]
fn save_server(state: State<'_, AppState>, server: SaveServerInput) -> Result<ServerProfileDto, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::save_server(&db, server)
}

#[tauri::command]
fn delete_server(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::delete_server(&db, &id)
}

#[tauri::command]
fn list_known_hosts(state: State<'_, AppState>) -> Result<Vec<KnownHostRecord>, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::list_known_hosts(&db)
}

#[tauri::command]
fn remove_known_host(state: State<'_, AppState>, host: String, port: u16) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::remove_known_host(&db, &host, port)
}

#[tauri::command]
fn list_command_favorites(state: State<'_, AppState>) -> Result<Vec<CommandFavorite>, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::list_command_favorites(&db)
}

#[tauri::command]
fn save_command_favorite(state: State<'_, AppState>, fav: serde_json::Value) -> Result<CommandFavorite, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    let id = fav.get("id").and_then(|v| v.as_str()).map(|s| s.to_string());
    let name = fav.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let command = fav.get("command").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let description = fav.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let risk_level = fav.get("riskLevel").and_then(|v| v.as_str()).unwrap_or("readonly").to_string();
    storage::save_command_favorite(&db, id, name, command, description, risk_level)
}

#[tauri::command]
fn delete_command_favorite(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::delete_command_favorite(&db, &id)
}

#[tauri::command]
async fn ssh_test_connection_raw(
    state: State<'_, AppState>,
    server: SaveServerInput,
) -> Result<String, String> {
    ssh::test_connection_raw(&state, server).await
}

#[tauri::command]
async fn ssh_get_server_stats(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<ssh::RemoteServerStats, String> {
    ssh::get_server_stats(&state, &server_id).await
}

#[tauri::command]
async fn sftp_read_text(
    state: State<'_, AppState>,
    server_id: String,
    path: String,
) -> Result<String, String> {
    ssh::sftp_read_text(&state, &server_id, &path).await
}

#[tauri::command]
async fn sftp_write_text(
    state: State<'_, AppState>,
    server_id: String,
    path: String,
    content: String,
) -> Result<(), String> {
    ssh::sftp_write_text(&state, &server_id, &path, &content).await
}

#[tauri::command]
async fn ssh_connect(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    server_id: String,
    cols: u32,
    rows: u32,
    trust_fingerprint: bool,
) -> Result<ssh::SshConnectResponse, String> {
    ssh::connect_terminal(app, state, session_id, server_id, cols, rows, trust_fingerprint).await
}

#[tauri::command]
fn ssh_send_input(state: State<'_, AppState>, session_id: String, data: String) -> Result<(), String> {
    let map = state.ssh_sessions.lock().map_err(|_| "会话锁异常".to_string())?;
    if let Some(h) = map.get(&session_id) {
        let _ = h.input_tx.send(data.into_bytes());
    }
    Ok(())
}

#[tauri::command]
fn ssh_resize(state: State<'_, AppState>, session_id: String, cols: u32, rows: u32) -> Result<(), String> {
    let map = state.ssh_sessions.lock().map_err(|_| "会话锁异常".to_string())?;
    if let Some(h) = map.get(&session_id) {
        let _ = h.resize_tx.send((cols, rows));
    }
    Ok(())
}

#[tauri::command]
fn ssh_disconnect(state: State<'_, AppState>, session_id: String) -> Result<(), String> {
    if let Ok(mut map) = state.ssh_sessions.lock() {
        if let Some(h) = map.remove(&session_id) {
            let _ = h.close_tx.send(());
        }
    }
    Ok(())
}

#[tauri::command]
async fn ssh_exec_once(state: State<'_, AppState>, server_id: String, command: String) -> Result<String, String> {
    ssh::exec_once(&state, &server_id, &command).await
}

#[tauri::command]
async fn sftp_list_dir(state: State<'_, AppState>, server_id: String, path: String) -> Result<Vec<ssh::SftpEntry>, String> {
    ssh::sftp_list_dir(&state, &server_id, &path).await
}

#[tauri::command]
async fn sftp_mkdir(state: State<'_, AppState>, server_id: String, path: String) -> Result<(), String> {
    ssh::sftp_mkdir(&state, &server_id, &path).await
}

#[tauri::command]
async fn sftp_remove(state: State<'_, AppState>, server_id: String, path: String, is_dir: bool) -> Result<(), String> {
    ssh::sftp_remove(&state, &server_id, &path, is_dir).await
}

#[tauri::command]
async fn sftp_rename(state: State<'_, AppState>, server_id: String, from_path: String, to_path: String) -> Result<(), String> {
    ssh::sftp_rename(&state, &server_id, &from_path, &to_path).await
}

#[tauri::command]
async fn sftp_upload(state: State<'_, AppState>, server_id: String, local_path: String, remote_path: String) -> Result<(), String> {
    ssh::sftp_upload(&state, &server_id, &local_path, &remote_path).await
}

#[tauri::command]
async fn sftp_download(state: State<'_, AppState>, server_id: String, remote_path: String, local_path: String) -> Result<(), String> {
    ssh::sftp_download(&state, &server_id, &remote_path, &local_path).await
}

// Docker commands
#[tauri::command]
async fn get_docker_status() -> Result<docker::DockerStatus, String> {
    tokio::task::spawn_blocking(docker::get_status).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_docker_containers() -> Result<Vec<docker::DockerContainer>, String> {
    tokio::task::spawn_blocking(docker::list_containers).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn docker_container_action(state: State<'_, AppState>, id: String, action: String) -> Result<String, String> {
    let i = id.clone();
    let a = action.clone();
    let res = tokio::task::spawn_blocking(move || docker::container_action(&i, &a))
        .await
        .map_err(|e| e.to_string())?;
    if let Ok(db) = state.db.lock() {
        storage::record_op_log(&db, "DOCKER", "", if action == "remove" { "danger" } else { "info" }, &action, &id, if res.is_ok() { "ok" } else { "error" });
    }
    res
}

#[tauri::command]
async fn get_docker_container_logs(id: String, tail: u32) -> Result<String, String> {
    tokio::task::spawn_blocking(move || docker::get_container_logs(&id, tail)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_docker_images() -> Result<Vec<docker::DockerImage>, String> {
    tokio::task::spawn_blocking(docker::list_images).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn docker_remove_image(id: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || docker::remove_image(&id)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn docker_pull_image(image: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || docker::pull_image(&image)).await.map_err(|e| e.to_string())?
}

// Network commands
#[tauri::command]
async fn net_ping(host: String, count: u32) -> Result<network::PingResult, String> {
    network::run_ping(host, count).await
}

#[tauri::command]
async fn net_dns_lookup(domain: String, record_type: String, server: Option<String>) -> Result<Vec<network::DnsRecord>, String> {
    network::run_dns_lookup(domain, record_type, server).await
}

#[tauri::command]
async fn net_tcp_check(host: String, ports: Vec<u16>, timeout_ms: u64) -> Result<Vec<network::TcpCheckResult>, String> {
    network::run_tcp_check(host, ports, timeout_ms).await
}

#[tauri::command]
async fn net_traceroute(host: String) -> Result<String, String> {
    network::run_traceroute(host).await
}

#[tauri::command]
async fn net_http_request(
    state: State<'_, AppState>,
    url: String,
    method: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
    timeout_secs: u64,
    insecure_tls: Option<bool>,
    multipart_fields: Option<Vec<network::MultipartField>>,
    record_history: Option<bool>,
    request_json: Option<String>,
) -> Result<network::HttpFullResponse, String> {
    let res = network::run_http_request(
        url.clone(),
        method.clone(),
        headers,
        body,
        timeout_secs,
        insecure_tls.unwrap_or(false),
        multipart_fields.unwrap_or_default(),
    )
    .await?;
    if record_history.unwrap_or(true) {
        if let Ok(db) = state.db.lock() {
            storage::record_api_history(
                &db,
                &method,
                &url,
                res.status_code,
                res.latency_ms as i64,
                request_json.as_deref().unwrap_or("{}"),
            );
        }
    }
    Ok(res)
}

#[tauri::command]
async fn net_inspect_tls_cert(host: String, port: u16) -> Result<network::TlsCertInfo, String> {
    network::inspect_tls_cert(host, port).await
}

// Windows Ops Suite commands
#[tauri::command]
fn hosts_read_file() -> Result<String, String> {
    ops_win::read_hosts_file()
}

#[tauri::command]
fn hosts_write_file(state: State<'_, AppState>, content: String) -> Result<String, String> {
    ops_win::write_hosts_file(&state.paths.backups_dir, &content)
}

#[tauri::command]
fn hosts_list_backups(state: State<'_, AppState>) -> Result<Vec<ops_win::HostsBackupItem>, String> {
    ops_win::list_hosts_backups(&state.paths.backups_dir)
}

#[tauri::command]
fn hosts_read_backup(path: String) -> Result<String, String> {
    ops_win::read_hosts_backup(&path)
}

#[tauri::command]
fn hosts_list_profiles(state: State<'_, AppState>) -> Result<Vec<HostsProfileDto>, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::list_hosts_profiles(&db)
}

#[tauri::command]
fn hosts_save_profile(
    state: State<'_, AppState>,
    id: Option<String>,
    name: String,
    content: String,
    enabled: bool,
) -> Result<HostsProfileDto, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::save_hosts_profile(&db, id, name, content, enabled)
}

#[tauri::command]
fn hosts_delete_profile(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::delete_hosts_profile(&db, &id)
}

#[tauri::command]
async fn env_list_vars() -> Result<Vec<ops_win::EnvVarEntry>, String> {
    tokio::task::spawn_blocking(ops_win::list_env_vars).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn env_set_var(scope: String, name: String, value: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || ops_win::set_env_var(&scope, &name, &value)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn env_delete_var(scope: String, name: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || ops_win::delete_env_var(&scope, &name)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn env_check_paths(paths: Vec<String>) -> Vec<(String, bool)> {
    ops_win::check_paths_exist(paths)
}

#[tauri::command]
async fn startup_list_items() -> Result<Vec<ops_win::StartupItem>, String> {
    tokio::task::spawn_blocking(ops_win::list_startup_items).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn startup_remove_item(location: String, name: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || ops_win::remove_startup_item(&location, &name)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn tasks_list() -> Result<Vec<ops_win::ScheduledTaskItem>, String> {
    tokio::task::spawn_blocking(ops_win::list_scheduled_tasks).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn disk_scan_usage(root: String) -> Result<Vec<ops_win::DiskUsageNode>, String> {
    tokio::task::spawn_blocking(move || ops_win::scan_disk_usage(&root)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn disk_move_to_trash(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let target = path.clone();
    let res = tokio::task::spawn_blocking(move || ops_win::move_to_recycle_bin(&target))
        .await
        .map_err(|e| e.to_string())?;
    if let Ok(conn) = state.db.lock() {
        storage::record_op_log(
            &conn,
            "OPS",
            "",
            "warning",
            "移入回收站",
            &path,
            if res.is_ok() { "ok" } else { "error" },
        );
    }
    res
}

#[tauri::command]
fn log_read_tail(file_path: String, from_offset: Option<u64>, max_bytes: usize) -> Result<ops_win::LogTailChunk, String> {
    ops_win::read_log_tail(&file_path, from_offset, max_bytes)
}

#[tauri::command]
fn sys_get_proxy() -> Result<ops_win::WinProxyConfig, String> {
    ops_win::get_system_proxy()
}

#[tauri::command]
fn sys_set_proxy(enabled: bool, server: String, override_list: String) -> Result<(), String> {
    ops_win::set_system_proxy(enabled, &server, &override_list)
}

#[tauri::command]
fn sys_flush_dns() -> Result<String, String> {
    ops_win::flush_dns_cache()
}

#[tauri::command]
fn sys_ip_summary() -> Result<String, String> {
    ops_win::get_ip_summary()
}

#[tauri::command]
fn sys_open_console(target: String) -> Result<(), String> {
    ops_win::launch_system_console(&target)
}

// AI Assistant commands
#[tauri::command]
fn ai_get_config(state: State<'_, AppState>) -> ai::AiConfig {
    ai::load_config(&state)
}

#[tauri::command]
fn ai_save_config(state: State<'_, AppState>, config: ai::AiConfigInput) -> Result<ai::AiConfig, String> {
    ai::save_config(&state, config)
}

#[tauri::command]
fn ai_clear_api_key() -> Result<(), String> {
    ai::clear_api_key()
}

#[tauri::command]
async fn ai_test_connection(config: ai::AiConfigInput) -> Result<String, String> {
    ai::test_connection(config).await
}

#[tauri::command]
async fn ai_list_models(config: ai::AiConfigInput) -> Result<Vec<String>, String> {
    ai::list_models(config).await
}

#[tauri::command]
async fn ai_chat(state: State<'_, AppState>, req: ai::AiChatRequest) -> Result<ai::AiChatResponse, String> {
    let prompt_copy = req.prompt.clone();
    if let Ok(conn) = state.db.lock() {
        let _ = storage::save_ai_message(&conn, "user", &prompt_copy, "[]", "[]", "[]", "", 0);
    }
    let resp = ai::chat(&state, req).await?;
    if let Ok(conn) = state.db.lock() {
        let sql_json = serde_json::to_string(&resp.sql_blocks).unwrap_or_else(|_| "[]".to_string());
        let tools_json = serde_json::to_string(&resp.tool_calls_used).unwrap_or_else(|_| "[]".to_string());
        let cards_json = serde_json::to_string(&resp.action_cards).unwrap_or_else(|_| "[]".to_string());
        let _ = storage::save_ai_message(
            &conn,
            "assistant",
            &resp.reply,
            &sql_json,
            &tools_json,
            &cards_json,
            &resp.model,
            resp.latency_ms as i64,
        );
    }
    Ok(resp)
}

#[tauri::command]
fn ai_list_messages(state: State<'_, AppState>, limit: Option<i64>) -> Result<Vec<storage::AiMessageDto>, String> {
    let conn = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::list_ai_messages(&conn, limit.unwrap_or(60))
}

#[tauri::command]
fn ai_clear_messages(state: State<'_, AppState>) -> Result<(), String> {
    let conn = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::clear_ai_messages(&conn)
}

// API Client SQLite commands
#[tauri::command]
fn api_list_envs(state: State<'_, AppState>) -> Result<Vec<ApiEnvDto>, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::list_api_envs(&db)
}

#[tauri::command]
fn api_save_env(
    state: State<'_, AppState>,
    id: Option<String>,
    name: String,
    vars_json: String,
    is_active: bool,
) -> Result<ApiEnvDto, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::save_api_env(&db, id, name, vars_json, is_active)
}

#[tauri::command]
fn api_delete_env(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::delete_api_env(&db, &id)
}

#[tauri::command]
fn api_list_requests(state: State<'_, AppState>) -> Result<Vec<ApiRequestDto>, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::list_api_requests(&db)
}

#[tauri::command]
fn api_save_request(state: State<'_, AppState>, req: ApiRequestDto) -> Result<ApiRequestDto, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::save_api_request(&db, req)
}

#[tauri::command]
fn api_delete_request(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::delete_api_request(&db, &id)
}

#[tauri::command]
fn api_list_history(state: State<'_, AppState>, limit: i64) -> Result<Vec<ApiHistoryDto>, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::list_api_history(&db, limit)
}

#[tauri::command]
fn api_clear_history(state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::clear_api_history(&db)
}

// Update checker & Encrypted backup & Tray setting
#[tauri::command]
async fn check_latest_release(state: State<'_, AppState>) -> Result<backup::UpdateCheckResult, String> {
    backup::check_latest_release(&state.paths.app_version).await
}

#[tauri::command]
fn export_encrypted_config(
    state: State<'_, AppState>,
    passphrase: String,
    include_secrets: bool,
) -> Result<String, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    backup::export_encrypted_config(&db, &passphrase, include_secrets)
}

#[tauri::command]
fn import_encrypted_config(
    state: State<'_, AppState>,
    bundle_json: String,
    passphrase: String,
) -> Result<String, String> {
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    backup::import_encrypted_config(&db, &bundle_json, &passphrase)
}

#[tauri::command]
fn set_minimize_to_tray(state: State<'_, AppState>, enabled: bool) -> Result<(), String> {
    state.minimize_to_tray.store(enabled, std::sync::atomic::Ordering::Relaxed);
    let db = state.db.lock().map_err(|_| "DB 锁异常".to_string())?;
    storage::save_setting(&db, "minimize_to_tray", if enabled { "true" } else { "false" })
}

#[tauri::command]
fn import_sql_file(file_path: String) -> Result<String, String> {
    std::fs::read_to_string(&file_path).map_err(|e| format!("读取 SQL 文件失败: {e}"))
}

#[tauri::command]
async fn export_table_sql_dump(
    state: State<'_, AppState>,
    connection_id: String,
    database_name: String,
    table_name: String,
    file_path: String,
) -> Result<u64, String> {
    let dto = resolve_db_dto(&state, &connection_id).await?;
    let structure = database::get_table_structure(&dto, &database_name, &table_name).await?;
    let data = database::get_table_data(&dto, &database_name, &table_name, 1, 2000, None, None, None).await?;
    let mut out = String::new();
    out.push_str(&format!("-- WinOps Toolbox SQL Dump: {database_name}.{table_name}\n\n"));
    if !structure.ddl.is_empty() {
        out.push_str(&structure.ddl);
        if !structure.ddl.trim_end().ends_with(';') {
            out.push(';');
        }
        out.push_str("\n\n");
    }
    let cols = data
        .columns
        .iter()
        .map(|c| database::quote_ident(&dto.db_type, &c.name))
        .collect::<Vec<_>>()
        .join(", ");
    let q_tbl = database::quote_ident(&dto.db_type, &table_name);
    for row in &data.rows {
        let vals = row
            .iter()
            .map(|v| match v {
                serde_json::Value::Null => "NULL".to_string(),
                serde_json::Value::Bool(b) => if *b { "1" } else { "0" }.to_string(),
                serde_json::Value::Number(n) => n.to_string(),
                serde_json::Value::String(s) => format!("'{}'", s.replace('\'', "''")),
                other => format!("'{}'", other.to_string().replace('\'', "''")),
            })
            .collect::<Vec<_>>()
            .join(", ");
        out.push_str(&format!("INSERT INTO {q_tbl} ({cols}) VALUES ({vals});\n"));
    }
    std::fs::write(&file_path, out).map_err(|e| format!("写入导出文件失败: {e}"))?;
    Ok(data.rows.len() as u64)
}

#[tauri::command]
async fn net_http_probe(url: String, method: String) -> Result<network::HttpProbeResult, String> {
    network::run_http_probe(url, method).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let paths = resolve_app_paths().expect("初始化本地数据目录失败");
    let file_appender = tracing_appender::rolling::daily(&paths.logs_dir, "winops.log");
    let (non_blocking, _guard) = tracing_appender::non_blocking(file_appender);
    let _ = tracing_subscriber::fmt()
        .with_writer(non_blocking)
        .with_ansi(false)
        .try_init();

    let conn = storage::init_database(&paths).expect("初始化本地 SQLite 数据库失败");
    let initial_tray = storage::get_settings(&conn)
        .ok()
        .and_then(|m| m.get("minimize_to_tray").cloned())
        .map(|v| v != "false")
        .unwrap_or(true);

    let app_state = AppState {
        paths,
        db: Mutex::new(conn),
        monitor: Mutex::new(SysMonitorState::new()),
        ssh_sessions: Mutex::new(HashMap::new()),
        mqtt_sessions: Mutex::new(HashMap::new()),
        tunnels: tunnel::TunnelManager::default(),
        minimize_to_tray: std::sync::atomic::AtomicBool::new(initial_tray),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(app_state)
        .setup(|app| {
            use tauri::menu::{MenuBuilder, MenuItem};
            use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

            let show_item = MenuItem::with_id(app, "show", "显示 WinOps Toolbox", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出程序", true, None::<&str>)?;
            let menu = MenuBuilder::new(app)
                .item(&show_item)
                .separator()
                .item(&quit_item)
                .build()?;

            if let Some(icon) = app.default_window_icon() {
                let _tray = TrayIconBuilder::with_id("winops-tray")
                    .tooltip("WinOps Toolbox")
                    .icon(icon.clone())
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "show" => {
                            if let Some(w) = app.get_webview_window("main") {
                                let _ = w.show();
                                let _ = w.unminimize();
                                let _ = w.set_focus();
                            }
                        }
                        "quit" => {
                            if let Some(st) = app.try_state::<AppState>() {
                                st.tunnels.close_all();
                            }
                            app.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            if let Some(w) = tray.app_handle().get_webview_window("main") {
                                if w.is_visible().unwrap_or(false) {
                                    let _ = w.hide();
                                } else {
                                    let _ = w.show();
                                    let _ = w.unminimize();
                                    let _ = w.set_focus();
                                }
                            }
                        }
                    })
                    .build(app)?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let hide = window
                    .app_handle()
                    .try_state::<AppState>()
                    .map(|st| st.minimize_to_tray.load(std::sync::atomic::Ordering::Relaxed))
                    .unwrap_or(false);
                if hide {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_app_paths,
            get_settings,
            save_setting,
            list_operation_logs,
            backup_database,
            open_path_in_explorer,
            restart_as_admin,
            get_system_snapshot,
            list_processes,
            kill_process,
            list_services,
            control_service,
            list_ports,
            list_db_connections,
            save_db_connection,
            delete_db_connection,
            close_db_tunnel,
            create_demo_sqlite_db,
            test_db_connection,
            test_db_connection_raw,
            list_databases,
            list_db_objects,
            get_table_structure,
            get_table_data,
            apply_table_edits,
            create_database,
            drop_database,
            copy_table,
            rename_table,
            exec_ddl_statements,
            table_ddl_action,
            assess_sql_risk,
            execute_sql,
            list_sql_drafts,
            save_sql_draft,
            delete_sql_draft,
            list_sql_favorites,
            save_sql_favorite,
            delete_sql_favorite,
            list_sql_history,
            export_query_to_file,
            redis_list_dbs,
            redis_scan_keys,
            redis_batch_delete_prefix,
            redis_scan_big_keys,
            redis_get_key,
            redis_set_string,
            redis_delete_key,
            redis_set_ttl,
            redis_edit_collection,
            redis_exec_command,
            mqtt_connect,
            mqtt_disconnect,
            mqtt_subscribe,
            mqtt_unsubscribe,
            mqtt_publish,
            mongo_list_dbs,
            mongo_list_collections,
            mongo_find_docs,
            mongo_insert_doc,
            mongo_update_doc,
            mongo_delete_doc,
            mongo_drop_collection,
            mongo_run_command,
            kafka_list_topics,
            kafka_topic_partitions,
            kafka_fetch_messages,
            kafka_produce_message,
            kafka_create_topic,
            kafka_delete_topic,
            list_servers,
            save_server,
            delete_server,
            list_known_hosts,
            remove_known_host,
            list_command_favorites,
            save_command_favorite,
            delete_command_favorite,
            ssh_connect,
            ssh_test_connection_raw,
            ssh_get_server_stats,
            sftp_read_text,
            sftp_write_text,
            ssh_send_input,
            ssh_resize,
            ssh_disconnect,
            ssh_exec_once,
            sftp_list_dir,
            sftp_mkdir,
            sftp_remove,
            sftp_rename,
            sftp_upload,
            sftp_download,
            get_docker_status,
            list_docker_containers,
            docker_container_action,
            get_docker_container_logs,
            list_docker_images,
            docker_remove_image,
            docker_pull_image,
            net_ping,
            net_dns_lookup,
            net_tcp_check,
            net_traceroute,
            net_http_request,
            net_http_probe,
            net_inspect_tls_cert,
            hosts_read_file,
            hosts_write_file,
            hosts_list_backups,
            hosts_read_backup,
            hosts_list_profiles,
            hosts_save_profile,
            hosts_delete_profile,
            env_list_vars,
            env_set_var,
            env_delete_var,
            env_check_paths,
            startup_list_items,
            startup_remove_item,
            tasks_list,
            disk_scan_usage,
            disk_move_to_trash,
            log_read_tail,
            sys_get_proxy,
            sys_set_proxy,
            sys_flush_dns,
            sys_ip_summary,
            sys_open_console,
            ai_get_config,
            ai_save_config,
            ai_clear_api_key,
            ai_test_connection,
            ai_list_models,
            ai_chat,
            ai_list_messages,
            ai_clear_messages,
            api_list_envs,
            api_save_env,
            api_delete_env,
            api_list_requests,
            api_save_request,
            api_delete_request,
            api_list_history,
            api_clear_history,
            check_latest_release,
            export_encrypted_config,
            import_encrypted_config,
            set_minimize_to_tray,
            import_sql_file,
            export_table_sql_dump,
        ])
        .run(tauri::generate_context!())
        .expect("启动 WinOps Toolbox 失败");
}
