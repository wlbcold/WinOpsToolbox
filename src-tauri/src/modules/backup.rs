use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, BlockEncryptMut, KeyIvInit};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use hmac::{Hmac, Mac};
use pbkdf2::pbkdf2_hmac;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::Sha256;

use crate::security;
use crate::storage;

type Aes256CbcEnc = cbc::Encryptor<aes::Aes256>;
type Aes256CbcDec = cbc::Decryptor<aes::Aes256>;
type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    pub release_notes: String,
    pub published_at: String,
}

fn parse_ver(s: &str) -> (u32, u32, u32) {
    let clean = s.trim().trim_start_matches(['v', 'V']);
    let mut parts = clean.split('.').map(|p| p.parse::<u32>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

pub async fn check_latest_release(current_version: &str) -> Result<UpdateCheckResult, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent(format!("WinOpsToolbox/{current_version}"))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get("https://api.github.com/repos/wlbcold/WinOpsToolbox/releases/latest")
        .send()
        .await
        .map_err(|e| format!("检查更新失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("GitHub API 返回异常状态: {}", resp.status()));
    }
    let val: serde_json::Value = resp.json().await.map_err(|e| format!("解析更新信息失败: {e}"))?;
    let latest_tag = val.get("tag_name").and_then(|v| v.as_str()).unwrap_or(current_version);
    let has_update = parse_ver(latest_tag) > parse_ver(current_version);
    Ok(UpdateCheckResult {
        current_version: current_version.to_string(),
        latest_version: latest_tag.to_string(),
        has_update,
        release_url: val
            .get("html_url")
            .and_then(|v| v.as_str())
            .unwrap_or("https://github.com/wlbcold/WinOpsToolbox/releases")
            .to_string(),
        release_notes: val.get("body").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        published_at: val.get("published_at").and_then(|v| v.as_str()).unwrap_or("").to_string(),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct EncryptedEnvelope {
    format: String,
    version: u32,
    iterations: u32,
    salt_b64: String,
    iv_b64: String,
    mac_b64: String,
    ciphertext_b64: String,
}

fn derive_keys(passphrase: &str, salt: &[u8], iterations: u32) -> ([u8; 32], [u8; 32]) {
    let mut material = [0u8; 64];
    pbkdf2_hmac::<Sha256>(passphrase.as_bytes(), salt, iterations, &mut material);
    let mut enc_key = [0u8; 32];
    let mut mac_key = [0u8; 32];
    enc_key.copy_from_slice(&material[..32]);
    mac_key.copy_from_slice(&material[32..]);
    (enc_key, mac_key)
}

pub fn export_encrypted_config(
    conn: &rusqlite::Connection,
    passphrase: &str,
    include_secrets: bool,
) -> Result<String, String> {
    if passphrase.chars().count() < 4 {
        return Err("备份口令至少需要 4 个字符".to_string());
    }
    let settings = storage::get_settings(conn)?;
    let dbs = storage::list_db_connections(conn)?;
    let servers = storage::list_servers(conn)?;
    let sql_favs = storage::list_sql_favorites(conn)?;
    let cmd_favs = storage::list_command_favorites(conn)?;
    let hosts_profiles = storage::list_hosts_profiles(conn).unwrap_or_default();
    let api_envs = storage::list_api_envs(conn).unwrap_or_default();
    let api_requests = storage::list_api_requests(conn).unwrap_or_default();

    let mut secrets = serde_json::Map::new();
    if include_secrets {
        for d in &dbs {
            if let Some(pw) = security::load_secret(&format!("db:{}", d.id)) {
                secrets.insert(format!("db:{}", d.id), serde_json::Value::String(pw));
            }
        }
        for s in &servers {
            if let Some(pw) = security::load_secret(&format!("ssh:{}", s.id)) {
                secrets.insert(format!("ssh:{}", s.id), serde_json::Value::String(pw));
            }
        }
    }

    let payload = serde_json::json!({
        "exportedAt": chrono::Local::now().to_rfc3339(),
        "settings": settings,
        "dbConnections": dbs,
        "servers": servers,
        "sqlFavorites": sql_favs,
        "commandFavorites": cmd_favs,
        "hostsProfiles": hosts_profiles,
        "apiEnvs": api_envs,
        "apiRequests": api_requests,
        "secrets": secrets,
    });
    let plain = serde_json::to_vec(&payload).map_err(|e| e.to_string())?;

    let mut salt = [0u8; 16];
    let mut iv = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut salt);
    rand::thread_rng().fill_bytes(&mut iv);
    let iterations = 100_000u32;
    let (enc_key, mac_key) = derive_keys(passphrase, &salt, iterations);

    let ciphertext = Aes256CbcEnc::new(&enc_key.into(), &iv.into())
        .encrypt_padded_vec_mut::<Pkcs7>(&plain);

    let mut mac = <HmacSha256 as Mac>::new_from_slice(&mac_key).map_err(|e| e.to_string())?;
    mac.update(&salt);
    mac.update(&iv);
    mac.update(&ciphertext);
    let tag = mac.finalize().into_bytes();

    let env = EncryptedEnvelope {
        format: "winops-backup".to_string(),
        version: 1,
        iterations,
        salt_b64: B64.encode(salt),
        iv_b64: B64.encode(iv),
        mac_b64: B64.encode(tag),
        ciphertext_b64: B64.encode(ciphertext),
    };
    serde_json::to_string_pretty(&env).map_err(|e| e.to_string())
}

pub fn import_encrypted_config(
    conn: &rusqlite::Connection,
    bundle_json: &str,
    passphrase: &str,
) -> Result<String, String> {
    let env: EncryptedEnvelope =
        serde_json::from_str(bundle_json).map_err(|_| "备份文件格式无效".to_string())?;
    if env.format != "winops-backup" {
        return Err("不是有效的 WinOps Toolbox 加密备份文件".to_string());
    }
    let salt = B64.decode(&env.salt_b64).map_err(|_| "备份文件 salt 损坏".to_string())?;
    let iv = B64.decode(&env.iv_b64).map_err(|_| "备份文件 iv 损坏".to_string())?;
    let tag = B64.decode(&env.mac_b64).map_err(|_| "备份文件校验码损坏".to_string())?;
    let ciphertext = B64.decode(&env.ciphertext_b64).map_err(|_| "备份文件密文损坏".to_string())?;
    let (enc_key, mac_key) = derive_keys(passphrase, &salt, env.iterations.max(1000));

    let mut mac = <HmacSha256 as Mac>::new_from_slice(&mac_key).map_err(|e| e.to_string())?;
    mac.update(&salt);
    mac.update(&iv);
    mac.update(&ciphertext);
    mac.verify_slice(&tag).map_err(|_| "口令错误或备份文件已被篡改".to_string())?;

    let plain = Aes256CbcDec::new(&enc_key.into(), iv.as_slice().into())
        .decrypt_padded_vec_mut::<Pkcs7>(&ciphertext)
        .map_err(|_| "解密失败：口令可能不正确".to_string())?;
    let data: serde_json::Value =
        serde_json::from_slice(&plain).map_err(|e| format!("解析备份数据失败: {e}"))?;

    let mut count = 0usize;
    if let Some(map) = data.get("settings").and_then(|v| v.as_object()) {
        for (k, v) in map {
            if let Some(s) = v.as_str() {
                let _ = storage::save_setting(conn, k, s);
            }
        }
    }
    if let Some(arr) = data.get("dbConnections").and_then(|v| v.as_array()) {
        for item in arr {
            if let Ok(dto) = serde_json::from_value::<storage::DbConnectionDto>(item.clone()) {
                let _ = storage::save_db_connection(
                    conn,
                    storage::SaveDbConnectionInput {
                        id: Some(dto.id),
                        group_name: dto.group_name,
                        name: dto.name,
                        env_tag: dto.env_tag,
                        db_type: dto.db_type,
                        host: dto.host,
                        port: dto.port,
                        database_name: dto.database_name,
                        username: dto.username,
                        password: None,
                        ssl_mode: dto.ssl_mode,
                        read_only: dto.read_only,
                        default_limit: dto.default_limit,
                        ssh_server_id: dto.ssh_server_id,
                    },
                );
                count += 1;
            }
        }
    }
    if let Some(arr) = data.get("servers").and_then(|v| v.as_array()) {
        for item in arr {
            if let Ok(dto) = serde_json::from_value::<storage::ServerProfileDto>(item.clone()) {
                let _ = storage::save_server(
                    conn,
                    storage::SaveServerInput {
                        id: Some(dto.id),
                        group_name: dto.group_name,
                        name: dto.name,
                        env_tag: dto.env_tag,
                        host: dto.host,
                        port: dto.port,
                        username: dto.username,
                        auth_type: dto.auth_type,
                        key_path: dto.key_path,
                        password: None,
                        notes: dto.notes,
                        jump_server_id: dto.jump_server_id,
                    },
                );
                count += 1;
            }
        }
    }
    if let Some(secrets) = data.get("secrets").and_then(|v| v.as_object()) {
        for (k, v) in secrets {
            if let Some(pw) = v.as_str() {
                let _ = security::store_secret(k, pw);
            }
        }
    }
    if let Some(arr) = data.get("sqlFavorites").and_then(|v| v.as_array()) {
        for item in arr {
            if let Ok(fav) = serde_json::from_value::<storage::SqlFavoriteDto>(item.clone()) {
                let _ = storage::save_sql_favorite(conn, Some(fav.id), fav.name, fav.db_type, fav.sql_text, fav.description);
            }
        }
    }
    if let Some(arr) = data.get("commandFavorites").and_then(|v| v.as_array()) {
        for item in arr {
            if let Ok(fav) = serde_json::from_value::<storage::CommandFavorite>(item.clone()) {
                let _ = storage::save_command_favorite(conn, Some(fav.id), fav.name, fav.command, fav.description, fav.risk_level);
            }
        }
    }
    if let Some(arr) = data.get("hostsProfiles").and_then(|v| v.as_array()) {
        for item in arr {
            if let Ok(p) = serde_json::from_value::<storage::HostsProfileDto>(item.clone()) {
                let _ = storage::save_hosts_profile(conn, Some(p.id), p.name, p.content, p.enabled);
            }
        }
    }
    if let Some(arr) = data.get("apiEnvs").and_then(|v| v.as_array()) {
        for item in arr {
            if let Ok(e) = serde_json::from_value::<storage::ApiEnvDto>(item.clone()) {
                let _ = storage::save_api_env(conn, Some(e.id), e.name, e.vars_json, e.is_active);
            }
        }
    }
    if let Some(arr) = data.get("apiRequests").and_then(|v| v.as_array()) {
        for item in arr {
            if let Ok(r) = serde_json::from_value::<storage::ApiRequestDto>(item.clone()) {
                let _ = storage::save_api_request(conn, r);
            }
        }
    }

    Ok(format!("配置导入完成！共恢复 {count} 项连接与主机配置"))
}
