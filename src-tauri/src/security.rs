use keyring::Entry;
use regex::Regex;
use std::sync::OnceLock;

const SERVICE_NAME: &str = "WinOpsToolbox";

pub fn store_secret(key: &str, secret: &str) -> Result<(), String> {
    if secret.is_empty() {
        return Ok(());
    }
    let entry = Entry::new(SERVICE_NAME, key).map_err(|e| format!("初始化系统凭据失败: {e}"))?;
    entry
        .set_password(secret)
        .map_err(|e| format!("保存凭据至 Windows 凭据管理器失败: {e}"))
}

pub fn load_secret(key: &str) -> Option<String> {
    let entry = Entry::new(SERVICE_NAME, key).ok()?;
    entry.get_password().ok()
}

pub fn delete_secret(key: &str) {
    if let Ok(entry) = Entry::new(SERVICE_NAME, key) {
        let _ = entry.delete_credential();
    }
}

pub fn has_secret(key: &str) -> bool {
    load_secret(key).map(|s| !s.is_empty()).unwrap_or(false)
}

/// Redacts common secret patterns before writing logs or history entries.
pub fn redact_sensitive(input: &str) -> String {
    static RE_PW: OnceLock<Regex> = OnceLock::new();
    let re = RE_PW.get_or_init(|| {
        Regex::new(r"(?i)(password|passwd|pwd|secret|token|authorization)\s*[:=]\s*(['\x22]?)[^\s,'\x22;]+(['\x22]?)")
            .expect("valid redaction regex")
    });
    re.replace_all(input, "$1=$2***$3").to_string()
}

#[cfg(test)]
mod tests {
    use super::redact_sensitive;

    #[test]
    fn redacts_password_assignments() {
        let raw = "connect user=root password='mySecret123' token=abc.def.ghi";
        let out = redact_sensitive(raw);
        assert!(!out.contains("mySecret123"));
        assert!(!out.contains("abc.def.ghi"));
        assert!(out.contains("password='***'"));
        assert!(out.contains("token=***"));
    }
}
