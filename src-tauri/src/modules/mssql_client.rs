use std::collections::HashMap;
use std::time::{Duration, Instant};

use chrono::{DateTime, NaiveDate, NaiveDateTime, NaiveTime, Utc};
use rust_decimal::Decimal;
use tiberius::{AuthMethod, Client, ColumnData, Config, EncryptionLevel, FromSqlOwned, Row};
use tokio::net::TcpStream;
use tokio_util::compat::{Compat, TokioAsyncWriteCompatExt};

use crate::modules::database::{
    ApplyEditsResult, ColumnMeta, DatabaseInfo, ForeignKeyMeta, IndexMeta, RoutineMeta,
    SqlQueryResult, TableDataResult, TableEditBatch, TableMeta, TableStructureDetail,
    quote_ident,
};
use crate::security;
use crate::storage::{DbConnectionDto, SaveDbConnectionInput};
use serde_json::Value as JsonValue;

type MssqlClient = Client<Compat<TcpStream>>;

fn build_config(
    host: &str,
    port: u16,
    username: &str,
    password: &str,
    database: Option<&str>,
    ssl_mode: &str,
) -> Config {
    let mut cfg = Config::new();
    let h = if host.trim().is_empty() { "127.0.0.1" } else { host.trim() };
    cfg.host(h);
    cfg.port(if port == 0 { 1433 } else { port });
    if let Some(db) = database.filter(|s| !s.trim().is_empty()) {
        cfg.database(db.trim());
    }
    cfg.authentication(AuthMethod::sql_server(username.trim(), password));
    match ssl_mode {
        "disable" => {
            cfg.encryption(EncryptionLevel::NotSupported);
        }
        "require" => {
            cfg.encryption(EncryptionLevel::Required);
        }
        _ => {
            // "preferred" or "insecure": encrypt handshake and trust self-signed server certs (common on Windows/Docker SQL Server)
            cfg.encryption(EncryptionLevel::On);
            cfg.trust_cert();
        }
    }
    cfg
}

async fn connect_raw(
    host: &str,
    port: u16,
    username: &str,
    password: &str,
    database: Option<&str>,
    ssl_mode: &str,
) -> Result<MssqlClient, String> {
    let cfg = build_config(host, port, username, password, database, ssl_mode);
    let addr = cfg.get_addr();
    let tcp = tokio::time::timeout(Duration::from_secs(8), TcpStream::connect(addr))
        .await
        .map_err(|_| "SQL Server 连接超时（8 秒）".to_string())?
        .map_err(|e| format!("SQL Server TCP 连接失败: {e}"))?;
    let _ = tcp.set_nodelay(true);
    tokio::time::timeout(Duration::from_secs(10), Client::connect(cfg, tcp.compat_write()))
        .await
        .map_err(|_| "SQL Server 登录握手超时（10 秒）".to_string())?
        .map_err(|e| format!("SQL Server 登录失败: {e}"))
}

async fn connect_dto(conn: &DbConnectionDto, database: Option<&str>) -> Result<MssqlClient, String> {
    let pw = security::load_secret(&format!("db:{}", conn.id)).unwrap_or_default();
    let db = database
        .filter(|s| !s.trim().is_empty())
        .or_else(|| if conn.database_name.trim().is_empty() { None } else { Some(conn.database_name.as_str()) });
    connect_raw(&conn.host, conn.port, &conn.username, &pw, db, &conn.ssl_mode).await
}

fn col_data_to_json(val: ColumnData<'static>) -> JsonValue {
    match val {
        ColumnData::U8(v) => v.map(JsonValue::from).unwrap_or(JsonValue::Null),
        ColumnData::I16(v) => v.map(|n| JsonValue::from(n as i64)).unwrap_or(JsonValue::Null),
        ColumnData::I32(v) => v.map(|n| JsonValue::from(n as i64)).unwrap_or(JsonValue::Null),
        ColumnData::I64(v) => v.map(JsonValue::from).unwrap_or(JsonValue::Null),
        ColumnData::F32(v) => v
            .and_then(|n| serde_json::Number::from_f64(n as f64).map(JsonValue::Number))
            .unwrap_or(JsonValue::Null),
        ColumnData::F64(v) => v
            .and_then(|n| serde_json::Number::from_f64(n).map(JsonValue::Number))
            .unwrap_or(JsonValue::Null),
        ColumnData::Bit(v) => v.map(JsonValue::from).unwrap_or(JsonValue::Null),
        ColumnData::String(v) => v.map(|s| JsonValue::String(s.into_owned())).unwrap_or(JsonValue::Null),
        ColumnData::Guid(v) => v.map(|g| JsonValue::String(g.to_string())).unwrap_or(JsonValue::Null),
        ColumnData::Binary(v) => v
            .map(|b| JsonValue::String(format!("0x{}", b.iter().map(|x| format!("{x:02X}")).collect::<String>())))
            .unwrap_or(JsonValue::Null),
        ColumnData::Xml(v) => v.map(|x| JsonValue::String(format!("{x}"))).unwrap_or(JsonValue::Null),
        other @ ColumnData::Numeric(_) => match Decimal::from_sql_owned(other) {
            Ok(Some(d)) => JsonValue::String(d.to_string()),
            _ => JsonValue::Null,
        },
        other @ ColumnData::DateTime(_) | other @ ColumnData::SmallDateTime(_) | other @ ColumnData::DateTime2(_) => {
            match NaiveDateTime::from_sql_owned(other) {
                Ok(Some(dt)) => JsonValue::String(dt.format("%Y-%m-%d %H:%M:%S").to_string()),
                _ => JsonValue::Null,
            }
        }
        other @ ColumnData::Date(_) => match NaiveDate::from_sql_owned(other) {
            Ok(Some(d)) => JsonValue::String(d.format("%Y-%m-%d").to_string()),
            _ => JsonValue::Null,
        },
        other @ ColumnData::Time(_) => match NaiveTime::from_sql_owned(other) {
            Ok(Some(t)) => JsonValue::String(t.format("%H:%M:%S").to_string()),
            _ => JsonValue::Null,
        },
        other @ ColumnData::DateTimeOffset(_) => match DateTime::<Utc>::from_sql_owned(other) {
            Ok(Some(dt)) => JsonValue::String(dt.to_rfc3339()),
            _ => JsonValue::Null,
        },
    }
}

fn row_to_json_vec(row: Row) -> Vec<JsonValue> {
    row.into_iter().map(col_data_to_json).collect()
}

fn row_get_str(row: &Row, idx: usize) -> String {
    row.try_get::<&str, _>(idx)
        .ok()
        .flatten()
        .map(|s| s.to_string())
        .or_else(|| row.try_get::<i64, _>(idx).ok().flatten().map(|n| n.to_string()))
        .or_else(|| row.try_get::<i32, _>(idx).ok().flatten().map(|n| n.to_string()))
        .or_else(|| row.try_get::<i16, _>(idx).ok().flatten().map(|n| n.to_string()))
        .unwrap_or_default()
}

fn sql_literal(val: &JsonValue) -> String {
    match val {
        JsonValue::Null => "NULL".to_string(),
        JsonValue::Bool(b) => if *b { "1" } else { "0" }.to_string(),
        JsonValue::Number(n) => n.to_string(),
        JsonValue::String(s) => format!("N'{}'", s.replace('\'', "''")),
        other => format!("N'{}'", other.to_string().replace('\'', "''")),
    }
}

fn split_schema_table(name: &str) -> (&str, &str) {
    if let Some((schema, tbl)) = name.split_once('.') {
        (schema.trim(), tbl.trim())
    } else {
        ("dbo", name.trim())
    }
}

fn quote_mssql_table(name: &str) -> String {
    let (s, t) = split_schema_table(name);
    format!("{}.{}", quote_ident("sqlserver", s), quote_ident("sqlserver", t))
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
    let db = if input.database_name.trim().is_empty() { None } else { Some(input.database_name.as_str()) };
    let mut client = connect_raw(&input.host, input.port, &input.username, &pw, db, &input.ssl_mode).await?;
    let row = client
        .query("SELECT CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(128)), CAST(SERVERPROPERTY('Edition') AS NVARCHAR(128))", &[])
        .await
        .map_err(|e| format!("查询版本失败: {e}"))?
        .into_row()
        .await
        .map_err(|e| format!("读取版本失败: {e}"))?;
    let (ver, edition) = row
        .map(|r| (row_get_str(&r, 0), row_get_str(&r, 1)))
        .unwrap_or_else(|| ("unknown".into(), String::new()));
    Ok(format!(
        "SQL Server 连接成功！v{ver} {}（{} ms）",
        edition.trim(),
        started.elapsed().as_millis()
    ))
}

pub async fn list_databases(conn: &DbConnectionDto) -> Result<Vec<DatabaseInfo>, String> {
    let mut client = connect_dto(conn, Some("master")).await?;
    let rows = client
        .query(
            "SELECT name, COALESCE(collation_name, ''), state_desc FROM sys.databases ORDER BY name",
            &[],
        )
        .await
        .map_err(|e| format!("查询 SQL Server 数据库列表失败: {e}"))?
        .into_first_result()
        .await
        .map_err(|e| format!("读取数据库列表失败: {e}"))?;

    let mut list: Vec<DatabaseInfo> = rows
        .into_iter()
        .map(|r| {
            let name = row_get_str(&r, 0);
            let is_system = matches!(name.to_lowercase().as_str(), "master" | "tempdb" | "model" | "msdb");
            DatabaseInfo {
                name,
                charset: "UTF-8".to_string(),
                collation: row_get_str(&r, 1),
                table_count: -1,
                is_system,
            }
        })
        .collect();
    list.sort_by(|a, b| a.is_system.cmp(&b.is_system).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok(list)
}

pub async fn introspect_database_objects(
    conn: &DbConnectionDto,
    database_name: &str,
) -> Result<(Vec<TableMeta>, Vec<TableMeta>, Vec<RoutineMeta>), String> {
    let mut client = connect_dto(conn, Some(database_name)).await?;

    let tbl_rows = client
        .query(
            "SELECT s.name, t.name, 'BASE TABLE', COALESCE(SUM(p.rows), 0)
             FROM sys.tables t
             INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
             LEFT JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1)
             GROUP BY s.name, t.name
             UNION ALL
             SELECT s.name, v.name, 'VIEW', 0
             FROM sys.views v
             INNER JOIN sys.schemas s ON s.schema_id = v.schema_id
             ORDER BY 1, 2",
            &[],
        )
        .await
        .map_err(|e| format!("查询 SQL Server 表列表失败: {e}"))?
        .into_first_result()
        .await
        .map_err(|e| format!("读取表列表失败: {e}"))?;

    let col_rows = client
        .query(
            "SELECT c.TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME, c.DATA_TYPE,
                    COALESCE(CAST(c.CHARACTER_MAXIMUM_LENGTH AS NVARCHAR(16)), ''),
                    c.IS_NULLABLE, COALESCE(c.COLUMN_DEFAULT, ''),
                    CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS is_pk
             FROM INFORMATION_SCHEMA.COLUMNS c
             LEFT JOIN (
                 SELECT kcu.TABLE_SCHEMA, kcu.TABLE_NAME, kcu.COLUMN_NAME
                 FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
                 INNER JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
                   ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
                  AND tc.TABLE_SCHEMA = kcu.TABLE_SCHEMA
                  AND tc.TABLE_NAME = kcu.TABLE_NAME
                 WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
             ) pk
               ON pk.TABLE_SCHEMA = c.TABLE_SCHEMA
              AND pk.TABLE_NAME = c.TABLE_NAME
              AND pk.COLUMN_NAME = c.COLUMN_NAME
             ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION",
            &[],
        )
        .await
        .map_err(|e| format!("查询 SQL Server 字段失败: {e}"))?
        .into_first_result()
        .await
        .map_err(|e| format!("读取字段失败: {e}"))?;

    let routine_rows = client
        .query(
            "SELECT ROUTINE_NAME, ROUTINE_TYPE, COALESCE(DATA_TYPE, '')
             FROM INFORMATION_SCHEMA.ROUTINES
             ORDER BY ROUTINE_TYPE, ROUTINE_NAME",
            &[],
        )
        .await
        .ok();
    let routine_rows = match routine_rows {
        Some(s) => s.into_first_result().await.unwrap_or_default(),
        None => vec![],
    };

    let mut cols_map: HashMap<String, Vec<ColumnMeta>> = HashMap::new();
    for r in col_rows {
        let schema = row_get_str(&r, 0);
        let tname = row_get_str(&r, 1);
        let key = format!("{schema}.{tname}");
        let base_type = row_get_str(&r, 3);
        let len_s = row_get_str(&r, 4);
        let data_type = if !len_s.is_empty() && matches!(base_type.to_lowercase().as_str(), "varchar" | "nvarchar" | "char" | "nchar" | "varbinary") {
            let shown = if len_s == "-1" { "MAX".to_string() } else { len_s };
            format!("{base_type}({shown})")
        } else {
            base_type
        };
        cols_map.entry(key).or_default().push(ColumnMeta {
            name: row_get_str(&r, 2),
            data_type,
            nullable: row_get_str(&r, 5).eq_ignore_ascii_case("YES"),
            default_value: row_get_str(&r, 6),
            is_primary_key: r.try_get::<i32, _>(7).ok().flatten().unwrap_or(0) == 1,
            comment: String::new(),
            extra: String::new(),
        });
    }

    let mut tables = Vec::new();
    let mut views = Vec::new();
    for r in tbl_rows {
        let schema = row_get_str(&r, 0);
        let raw_name = row_get_str(&r, 1);
        let display_name = if schema.eq_ignore_ascii_case("dbo") { raw_name.clone() } else { format!("{schema}.{raw_name}") };
        let ttype = row_get_str(&r, 2);
        let row_est = r.try_get::<i64, _>(3).ok().flatten();
        let columns = cols_map.remove(&format!("{schema}.{raw_name}")).unwrap_or_default();
        let meta = TableMeta {
            schema_name: schema,
            name: display_name,
            object_type: if ttype == "VIEW" { "view".into() } else { "table".into() },
            comment: String::new(),
            row_estimate: if ttype == "VIEW" { None } else { row_est },
            engine: "SQL Server".into(),
            ddl: String::new(),
            columns,
        };
        if meta.object_type == "view" {
            views.push(meta);
        } else {
            tables.push(meta);
        }
    }

    let routines = routine_rows
        .into_iter()
        .map(|r| RoutineMeta {
            name: row_get_str(&r, 0),
            routine_type: row_get_str(&r, 1),
            return_type: row_get_str(&r, 2),
            comment: String::new(),
        })
        .collect();

    Ok((tables, views, routines))
}

pub async fn get_table_structure(
    conn: &DbConnectionDto,
    database_name: &str,
    table_name: &str,
) -> Result<TableStructureDetail, String> {
    let (schema, tbl) = split_schema_table(table_name);
    let mut client = connect_dto(conn, Some(database_name)).await?;

    let col_rows = client
        .query(
            "SELECT c.COLUMN_NAME, c.DATA_TYPE,
                    COALESCE(CAST(c.CHARACTER_MAXIMUM_LENGTH AS NVARCHAR(16)), ''),
                    c.IS_NULLABLE, COALESCE(c.COLUMN_DEFAULT, ''),
                    CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END,
                    COLUMNPROPERTY(OBJECT_ID(QUOTENAME(c.TABLE_SCHEMA) + '.' + QUOTENAME(c.TABLE_NAME)), c.COLUMN_NAME, 'IsIdentity')
             FROM INFORMATION_SCHEMA.COLUMNS c
             LEFT JOIN (
                 SELECT kcu.TABLE_SCHEMA, kcu.TABLE_NAME, kcu.COLUMN_NAME
                 FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
                 INNER JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
                   ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
                  AND tc.TABLE_SCHEMA = kcu.TABLE_SCHEMA
                  AND tc.TABLE_NAME = kcu.TABLE_NAME
                 WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
             ) pk
               ON pk.TABLE_SCHEMA = c.TABLE_SCHEMA
              AND pk.TABLE_NAME = c.TABLE_NAME
              AND pk.COLUMN_NAME = c.COLUMN_NAME
             WHERE c.TABLE_SCHEMA = @P1 AND c.TABLE_NAME = @P2
             ORDER BY c.ORDINAL_POSITION",
            &[&schema, &tbl],
        )
        .await
        .map_err(|e| format!("查询字段结构失败: {e}"))?
        .into_first_result()
        .await
        .map_err(|e| format!("读取字段结构失败: {e}"))?;

    let columns: Vec<ColumnMeta> = col_rows
        .into_iter()
        .map(|r| {
            let base_type = row_get_str(&r, 1);
            let len_s = row_get_str(&r, 2);
            let data_type = if !len_s.is_empty() && matches!(base_type.to_lowercase().as_str(), "varchar" | "nvarchar" | "char" | "nchar" | "varbinary") {
                let shown = if len_s == "-1" { "MAX".to_string() } else { len_s };
                format!("{base_type}({shown})")
            } else {
                base_type
            };
            let is_identity = r.try_get::<i32, _>(6).ok().flatten().unwrap_or(0) == 1;
            ColumnMeta {
                name: row_get_str(&r, 0),
                data_type,
                nullable: row_get_str(&r, 3).eq_ignore_ascii_case("YES"),
                default_value: row_get_str(&r, 4),
                is_primary_key: r.try_get::<i32, _>(5).ok().flatten().unwrap_or(0) == 1,
                comment: String::new(),
                extra: if is_identity { "IDENTITY(1,1)".into() } else { String::new() },
            }
        })
        .collect();

    let idx_rows = match client
        .query(
            "SELECT i.name, i.is_unique, i.type_desc, c.name
             FROM sys.indexes i
             INNER JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
             INNER JOIN sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
             WHERE i.object_id = OBJECT_ID(@P1) AND i.name IS NOT NULL
             ORDER BY i.name, ic.key_ordinal",
            &[&format!("[{schema}].[{tbl}]")],
        )
        .await
    {
        Ok(s) => s.into_first_result().await.unwrap_or_default(),
        Err(_) => vec![],
    };

    let mut idx_map: HashMap<String, IndexMeta> = HashMap::new();
    for r in idx_rows {
        let name = row_get_str(&r, 0);
        let unique = r.try_get::<bool, _>(1).ok().flatten().unwrap_or(false);
        let itype = row_get_str(&r, 2);
        let col = row_get_str(&r, 3);
        let entry = idx_map.entry(name.clone()).or_insert_with(|| IndexMeta {
            name,
            columns: vec![],
            unique,
            index_type: itype,
        });
        entry.columns.push(col);
    }

    let fk_rows = match client
        .query(
            "SELECT fk.name, pc.name, rt.name, rc.name
             FROM sys.foreign_keys fk
             INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
             INNER JOIN sys.columns pc ON fkc.parent_object_id = pc.object_id AND fkc.parent_column_id = pc.column_id
             INNER JOIN sys.tables rt ON fkc.referenced_object_id = rt.object_id
             INNER JOIN sys.columns rc ON fkc.referenced_object_id = rc.object_id AND fkc.referenced_column_id = rc.column_id
             WHERE fk.parent_object_id = OBJECT_ID(@P1)",
            &[&format!("[{schema}].[{tbl}]")],
        )
        .await
    {
        Ok(s) => s.into_first_result().await.unwrap_or_default(),
        Err(_) => vec![],
    };
    let foreign_keys: Vec<ForeignKeyMeta> = fk_rows
        .into_iter()
        .map(|r| ForeignKeyMeta {
            name: row_get_str(&r, 0),
            column: row_get_str(&r, 1),
            ref_table: row_get_str(&r, 2),
            ref_column: row_get_str(&r, 3),
        })
        .collect();

    let col_defs = columns
        .iter()
        .map(|c| {
            let mut s = format!("  {} {}", quote_ident("sqlserver", &c.name), c.data_type);
            if !c.extra.is_empty() {
                s.push_str(&format!(" {}", c.extra));
            }
            s.push_str(if c.nullable { " NULL" } else { " NOT NULL" });
            if !c.default_value.is_empty() {
                s.push_str(&format!(" DEFAULT {}", c.default_value));
            }
            if c.is_primary_key {
                s.push_str(" PRIMARY KEY");
            }
            s
        })
        .collect::<Vec<_>>()
        .join(",\n");
    let ddl = format!("CREATE TABLE {} (\n{col_defs}\n);", quote_mssql_table(table_name));

    Ok(TableStructureDetail {
        database_name: database_name.to_string(),
        table_name: table_name.to_string(),
        object_type: "table".to_string(),
        engine: "SQL Server".to_string(),
        collation: String::new(),
        comment: String::new(),
        columns,
        indexes: idx_map.into_values().collect(),
        foreign_keys,
        ddl,
    })
}

pub async fn get_table_data(
    conn: &DbConnectionDto,
    database_name: &str,
    table_name: &str,
    structure: TableStructureDetail,
    page: i64,
    page_size: i64,
    order_clause: &str,
    where_clause: &str,
) -> Result<TableDataResult, String> {
    let started = Instant::now();
    let offset = (page - 1) * page_size;
    let q_tbl = quote_mssql_table(table_name);
    let effective_order = if order_clause.is_empty() {
        " ORDER BY (SELECT NULL)".to_string()
    } else {
        order_clause.to_string()
    };
    let count_sql = format!("SELECT COUNT_BIG(*) FROM {q_tbl}{where_clause}");
    let data_sql = format!(
        "SELECT * FROM {q_tbl}{where_clause}{effective_order} OFFSET {offset} ROWS FETCH NEXT {page_size} ROWS ONLY"
    );

    let mut client = connect_dto(conn, Some(database_name)).await?;
    let total_count = client
        .query(count_sql, &[])
        .await
        .map_err(|e| format!("统计行数失败: {e}"))?
        .into_row()
        .await
        .map_err(|e| e.to_string())?
        .and_then(|r| r.try_get::<i64, _>(0).ok().flatten())
        .unwrap_or(0);

    let rows = client
        .query(data_sql, &[])
        .await
        .map_err(|e| format!("查询表数据失败: {e}"))?
        .into_first_result()
        .await
        .map_err(|e| format!("读取表数据失败: {e}"))?
        .into_iter()
        .map(row_to_json_vec)
        .collect();

    Ok(TableDataResult {
        database_name: database_name.to_string(),
        table_name: table_name.to_string(),
        columns: structure.columns,
        rows,
        total_count,
        page,
        page_size,
        execution_ms: started.elapsed().as_millis() as u64,
    })
}

pub async fn apply_table_edits(
    conn: &DbConnectionDto,
    database_name: &str,
    table_name: &str,
    batch: TableEditBatch,
) -> Result<ApplyEditsResult, String> {
    let mut client = connect_dto(conn, Some(database_name)).await?;
    let q_tbl = quote_mssql_table(table_name);
    let (mut ins_cnt, mut upd_cnt, mut del_cnt) = (0u64, 0u64, 0u64);

    for row in batch.inserts {
        if row.is_empty() {
            continue;
        }
        let cols: Vec<String> = row.keys().cloned().collect();
        let col_sql = cols.iter().map(|c| quote_ident("sqlserver", c)).collect::<Vec<_>>().join(", ");
        let val_sql = cols.iter().map(|c| sql_literal(&row[c])).collect::<Vec<_>>().join(", ");
        let sql = format!("INSERT INTO {q_tbl} ({col_sql}) VALUES ({val_sql})");
        client.execute(sql, &[]).await.map_err(|e| format!("SQL Server 插入失败: {e}"))?;
        ins_cnt += 1;
    }

    for op in batch.updates {
        if op.pk.is_empty() || op.updates.is_empty() {
            return Err("更新记录缺少定位条件".to_string());
        }
        let set_sql = op
            .updates
            .iter()
            .map(|(k, v)| format!("{} = {}", quote_ident("sqlserver", k), sql_literal(v)))
            .collect::<Vec<_>>()
            .join(", ");
        let where_sql = op
            .pk
            .iter()
            .map(|(k, v)| {
                if v.is_null() {
                    format!("{} IS NULL", quote_ident("sqlserver", k))
                } else {
                    format!("{} = {}", quote_ident("sqlserver", k), sql_literal(v))
                }
            })
            .collect::<Vec<_>>()
            .join(" AND ");
        let top = if op.match_limit_one { "TOP (1) " } else { "" };
        let sql = format!("UPDATE {top}{q_tbl} SET {set_sql} WHERE {where_sql}");
        let res = client.execute(sql, &[]).await.map_err(|e| format!("SQL Server 更新失败: {e}"))?;
        upd_cnt += res.total();
    }

    for op in batch.deletes {
        if op.pk.is_empty() {
            return Err("删除记录缺少定位条件".to_string());
        }
        let where_sql = op
            .pk
            .iter()
            .map(|(k, v)| {
                if v.is_null() {
                    format!("{} IS NULL", quote_ident("sqlserver", k))
                } else {
                    format!("{} = {}", quote_ident("sqlserver", k), sql_literal(v))
                }
            })
            .collect::<Vec<_>>()
            .join(" AND ");
        let top = if op.match_limit_one { "TOP (1) " } else { "" };
        let sql = format!("DELETE {top}FROM {q_tbl} WHERE {where_sql}");
        let res = client.execute(sql, &[]).await.map_err(|e| format!("SQL Server 删除失败: {e}"))?;
        del_cnt += res.total();
    }

    Ok(ApplyEditsResult {
        inserted: ins_cnt,
        updated: upd_cnt,
        deleted: del_cnt,
        message: format!("已保存：新增 {ins_cnt} 行，修改 {upd_cnt} 行，删除 {del_cnt} 行"),
    })
}

pub async fn execute_query(
    conn: &DbConnectionDto,
    active_db: &mut String,
    stmts: Vec<String>,
    max_rows: usize,
    started: Instant,
) -> Result<SqlQueryResult, String> {
    let mut client = connect_dto(conn, if active_db.is_empty() { None } else { Some(active_db.as_str()) }).await?;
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
        let trimmed = s.trim();
        let stmt_type = trimmed
            .split_whitespace()
            .next()
            .unwrap_or("")
            .to_uppercase();
        if stmt_type == "USE" {
            let db_tok = trimmed[3..].trim().trim_end_matches(';').trim_matches(|c| c == '[' || c == ']' || c == '"');
            if !db_tok.is_empty() {
                client = connect_dto(conn, Some(db_tok)).await?;
                *active_db = db_tok.to_string();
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
        }

        let is_query = matches!(stmt_type.as_str(), "SELECT" | "WITH" | "EXEC" | "EXECUTE" | "DBCC");
        if is_query {
            let stream = client.query(&s, &[]).await.map_err(|e| format!("SQL Server 执行失败: {e}"))?;
            let result_sets = stream.into_results().await.map_err(|e| format!("读取结果失败: {e}"))?;
            if let Some(rows_raw) = result_sets.into_iter().next() {
                let columns: Vec<String> = rows_raw
                    .first()
                    .map(|r| r.columns().iter().map(|c| c.name().to_string()).collect())
                    .unwrap_or_default();
                let truncated = rows_raw.len() > max_rows;
                let rows: Vec<Vec<JsonValue>> = rows_raw
                    .into_iter()
                    .take(max_rows)
                    .map(row_to_json_vec)
                    .collect();
                let affected = rows.len() as u64;
                last = SqlQueryResult {
                    columns,
                    rows,
                    affected_rows: affected,
                    execution_ms: started.elapsed().as_millis() as u64,
                    truncated,
                    statement_type: stmt_type,
                    active_database: active_db.clone(),
                    message: "查询成功".to_string(),
                };
            }
        } else {
            let res = client.execute(&s, &[]).await.map_err(|e| format!("SQL Server 执行失败: {e}"))?;
            let affected = res.total();
            last = SqlQueryResult {
                columns: vec![],
                rows: vec![],
                affected_rows: affected,
                execution_ms: started.elapsed().as_millis() as u64,
                truncated: false,
                statement_type: stmt_type,
                active_database: active_db.clone(),
                message: format!("执行成功（影响 {affected} 行）"),
            };
        }
    }

    Ok(last)
}

pub async fn create_database(conn: &DbConnectionDto, name: &str) -> Result<String, String> {
    let mut client = connect_dto(conn, Some("master")).await?;
    let q = quote_ident("sqlserver", name);
    client
        .execute(format!("CREATE DATABASE {q}"), &[])
        .await
        .map_err(|e| format!("创建数据库失败: {e}"))?;
    Ok(format!("数据库 {name} 创建成功"))
}

pub async fn drop_database(conn: &DbConnectionDto, name: &str) -> Result<String, String> {
    let mut client = connect_dto(conn, Some("master")).await?;
    let q = quote_ident("sqlserver", name);
    client
        .execute(format!("DROP DATABASE {q}"), &[])
        .await
        .map_err(|e| format!("删除数据库失败: {e}"))?;
    Ok(format!("数据库 {name} 已删除"))
}

pub fn copy_table_sql(table_name: &str, new_name: &str, with_data: bool) -> String {
    let src = quote_mssql_table(table_name);
    let dst = quote_mssql_table(new_name);
    if with_data {
        format!("SELECT * INTO {dst} FROM {src};")
    } else {
        format!("SELECT * INTO {dst} FROM {src} WHERE 1 = 0;")
    }
}

pub fn rename_table_sql(old_name: &str, new_name: &str) -> String {
    let src = quote_mssql_table(old_name).replace('\'', "''");
    let (_, new_tbl) = split_schema_table(new_name);
    format!("EXEC sp_rename N'{src}', N'{}';", new_tbl.replace('\'', "''"))
}
