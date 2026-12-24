use serde::Serialize;

use crate::core::{decode_cmd_output, hidden_command};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerStatus {
    pub available: bool,
    pub version: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerContainer {
    pub id: String,
    pub names: String,
    pub image: String,
    pub state: String,
    pub status: String,
    pub ports: String,
    pub compose_project: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerImage {
    pub id: String,
    pub repository: String,
    pub tag: String,
    pub size: String,
    pub created_since: String,
}

pub fn get_status() -> DockerStatus {
    match hidden_command("docker")
        .args(["version", "--format", "{{.Server.Version}}"])
        .output()
    {
        Ok(out) if out.status.success() => {
            let v = decode_cmd_output(&out.stdout).trim().to_string();
            DockerStatus {
                available: !v.is_empty(),
                version: v.clone(),
                message: if v.is_empty() {
                    "Docker CLI 已安装，但未检测到运行中的 Engine".to_string()
                } else {
                    "已连接本机 Docker Engine".to_string()
                },
            }
        }
        Ok(out) => DockerStatus {
            available: false,
            version: String::new(),
            message: format!(
                "Docker 引擎未运行或无访问权限：{}",
                decode_cmd_output(&out.stderr).trim()
            ),
        },
        Err(e) => DockerStatus {
            available: false,
            version: String::new(),
            message: format!("未检测到 Docker CLI：{e}"),
        },
    }
}

pub fn list_containers() -> Result<Vec<DockerContainer>, String> {
    let out = hidden_command("docker")
        .args(["ps", "-a", "--format", "{{json .}}"])
        .output()
        .map_err(|e| format!("执行 docker ps 失败: {e}"))?;
    if !out.status.success() {
        return Err(decode_cmd_output(&out.stderr).trim().to_string());
    }
    let text = decode_cmd_output(&out.stdout);
    let mut list = Vec::new();
    for line in text.lines().filter(|l| !l.trim().is_empty()) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
            let labels = v.get("Labels").and_then(|x| x.as_str()).unwrap_or("");
            let compose = labels
                .split(',')
                .find_map(|kv| kv.strip_prefix("com.docker.compose.project="))
                .unwrap_or("")
                .to_string();
            list.push(DockerContainer {
                id: v.get("ID").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                names: v.get("Names").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                image: v.get("Image").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                state: v.get("State").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                status: v.get("Status").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                ports: v.get("Ports").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                compose_project: compose,
            });
        }
    }
    Ok(list)
}

pub fn container_action(id: &str, action: &str) -> Result<String, String> {
    let args: Vec<&str> = match action {
        "start" => vec!["start", id],
        "stop" => vec!["stop", id],
        "restart" => vec!["restart", id],
        "remove" => vec!["rm", "-f", id],
        _ => return Err("不支持的容器操作".to_string()),
    };
    let out = hidden_command("docker")
        .args(&args)
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(decode_cmd_output(&out.stderr).trim().to_string());
    }
    Ok(format!("容器 {id} 已执行 {action}"))
}

pub fn get_container_logs(id: &str, tail: u32) -> Result<String, String> {
    let t = tail.clamp(20, 2000).to_string();
    let out = hidden_command("docker")
        .args(["logs", "--tail", &t, id])
        .output()
        .map_err(|e| e.to_string())?;
    Ok(format!(
        "{}{}",
        decode_cmd_output(&out.stdout),
        decode_cmd_output(&out.stderr)
    ))
}

pub fn list_images() -> Result<Vec<DockerImage>, String> {
    let out = hidden_command("docker")
        .args(["images", "--format", "{{json .}}"])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(decode_cmd_output(&out.stderr).trim().to_string());
    }
    let text = decode_cmd_output(&out.stdout);
    let mut list = Vec::new();
    for line in text.lines().filter(|l| !l.trim().is_empty()) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
            list.push(DockerImage {
                id: v.get("ID").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                repository: v.get("Repository").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                tag: v.get("Tag").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                size: v.get("Size").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                created_since: v.get("CreatedSince").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            });
        }
    }
    Ok(list)
}

pub fn remove_image(id: &str) -> Result<String, String> {
    let out = hidden_command("docker")
        .args(["rmi", id])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(decode_cmd_output(&out.stderr).trim().to_string());
    }
    Ok(format!("镜像 {id} 已删除"))
}

pub fn pull_image(image: &str) -> Result<String, String> {
    let out = hidden_command("docker")
        .args(["pull", image])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(decode_cmd_output(&out.stderr).trim().to_string());
    }
    Ok(decode_cmd_output(&out.stdout))
}
