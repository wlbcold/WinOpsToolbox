# WinOps Toolbox

面向 Windows 的**单机本地、零云端依赖、可自定义配色**综合运维与数据库桌面工具箱。

基于 **Tauri 2 (Rust) + React 19 + TypeScript + Tailwind CSS v4 + CodeMirror 6 + xterm.js** 构建，全部连接凭据存入 Windows 系统凭据管理器（Credential Manager），配置、历史与缓存保存在本地 SQLite（WAL 模式），无任何后端云服务或数据上报。

---

## 下载与使用

前往本仓库 **[Releases](https://github.com/wlbcold/WinOpsToolbox/releases)** 页面下载最新版本：

- **安装版（推荐）**：`WinOps Toolbox_1.3.1_x64-setup.exe`（NSIS 安装器，支持简体中文 / English，仅当前用户安装）
- **免安装单文件版**：`WinOpsToolbox-v1.3.1-portable-x64.exe`（双击即用）

> **便携模式**：在 `.exe` 同级目录创建一个名为 `.portable` 的空文件，应用数据（SQLite、日志、备份）会自动保存到同级 `./data/` 目录；默认保存在 `%APPDATA%\WinOpsToolbox\`。
>
> **运行环境**：Windows 10 / 11 (x64)，内置 WebView2 运行时引导（绝大多数 Windows 10/11 已自带）。

---

## 核心功能

### 1. 本机运维管理与运维套件
- **工作台与系统监控**：CPU 总览/分核心、内存、磁盘、网卡实时速率与历史趋势图。
- **进程管理**：搜索、排序、资源占用查看及结束进程。
- **Windows 服务管理**：中文化状态/启动类型、按名称与状态筛选、排序、启动/停止/重启（自动处理 Windows CP936/GBK 编码输出，避免中文乱码）。
- **端口占用**：TCP / UDP 监听与连接列表，支持协议与状态筛选、排序、关联 PID 跳转及**一键释放端口（结束占用进程）**。
- **运维套件（v1.1.0 / v1.2.0）**：
  - **Hosts 多方案切换**：支持多组配置管理、预览与 **Diff 差异对比**、内联新建方案、确认应用并自动备份（`hosts-*.bak`）、历史回滚及自动刷新 DNS（支持 `Ctrl+S`）。
  - **环境变量与 PATH 编辑器**：用户/系统变量增删改、搜索清空、选中高亮，逐行编辑 `PATH`（去重、有效/失效计数、失效路径红色高亮、顺序调整）。
  - **系统代理与快捷台（v1.2.0 新增）**：WinINET 系统代理开关与配置、一键刷新 DNS 缓存、读取本机 IP/网关/DNS、白名单启动常用 Windows 管理控制台（`services.msc` / `taskschd.msc` / `ncpa.cpl` / `regedit` 等）。
  - **启动项与计划任务**：查看/搜索/移除 `HKCU`/`HKLM` Run 及启动目录项，浏览/搜索非微软计划任务并支持 AI 识别。
  - **轻量磁盘空间分析（v1.3.1 交互升级）**：支持 **后退 / 前进 / 上一级（`Alt+←`/`→`/`↑`）、可点击面包屑、`.. 返回上一级`、盘符快捷切换、按名称/大小/文件数排序、当前层过滤、扫描结果缓存秒开与移入回收站**；工作台与系统监控磁盘卷卡片可一键直达分析。
  - **本地日志 Live Tail**：按字节偏移增量追踪大日志文件，支持自动滚底开关、复制可见、清空与 AI 报错分析。
  - **操作审计日志（v1.2.0 新增）**：完整可搜索、按模块筛选并支持导出 JSON 的本地操作历史。

### 2. 多数据库与中间件工作台（Navicat 风格）
全部驱动采用纯 Rust + `rustls` 实现，无 OpenSSL / `aws-lc-sys` / `rdkafka` 原生动态库依赖：

| 类型 | 主要能力 |
| --- | --- |
| **MySQL / MariaDB** | 多级对象树（连接→库→表/视图/函数→字段）、分页数据浏览与行内增删改、无主键表 `LIMIT 1` 定位、可视化表结构设计器/DDL、建删库、复制/重命名表、**`.sql` 导入、单表 SQL 转储、跨表结构 Diff** |
| **PostgreSQL** | 完整对象浏览、数据网格编辑、表结构与 DDL、多语句查询与 SQL 智能补全、**`.sql` 导入、SQL 转储与结构 Diff** |
| **SQL Server (MSSQL)** | 基于 `tiberius`，支持库/表/视图/存储过程、索引与外键查看、`OFFSET ... FETCH` 分页、行内增删改、T-SQL 补全与 `USE` 切换 |
| **SQLite** | 本地文件浏览、内置一键创建示例库（`users` / `orders` / `server_nodes`）、表数据与结构编辑 |
| **ClickHouse** | HTTP / HTTPS 接口查询、库表结构浏览、专用关键字与函数补全 |
| **MongoDB** | 支持主机或 `mongodb://` / `mongodb+srv://` URI 与 TLS、可收起集合栏、紧凑/展开 JSON、Filter/Sort 分页查询、文档增删改、命令控制台 |
| **Redis** | DB 0~15 切换、`SCAN` 安全扫描、可收起 Key 栏、String / Hash / List / Set / ZSet 编辑、TTL 修改、命令控制台、**支持明文 TCP / TLS、前缀预览批量 `UNLINK` 删除、大 Key 内存分析 (`MEMORY USAGE`)** |
| **Kafka** | 基于纯 Rust `rskafka`，多 Broker 地址、TLS、Topic 管理、分区水位查看、上下/左右可拖拽分栏、紧凑数组智能 JSON 格式化、**Live Tail 实时追踪、导出 JSON**、发送消息（注：`rskafka 0.5` 暂不支持 SASL 认证） |
| **MQTT** | TCP / TLS 连接、订阅/取消订阅、QoS 0/1/2、Retain、实时消息流与 Hex/JSON 预览 |

- **SQL 智能补全与安全保护**：输入 `fr` 自动提示 `FROM`，按 `Tab` 补全；支持只读连接后端硬性拦截、高危 DDL/无 `WHERE` 删除二次确认及 `PROD` 生产标签防误操作校验。
- **日常效率增强（v1.2.0）**：Tab↔对象树高亮自动定位、表/字段注释直接展示、**Navicat 风格可视化筛选构建器**、**SQL 草稿自动保存与重启恢复**、`Ctrl+W`/中键关 Tab、查询结果即时关键字筛选、表数据定时自动刷新。
- **SSH 隧道转发**：数据库 / 中间件连接支持绑定 SSH 跳板机自动建立本地 `127.0.0.1` 端口转发通道。

### 3. SSH / SFTP 远程终端（参考 Xshell / FinalShell）
- 连接新建/编辑/复制/分组/搜索、密码与私钥认证、连接测试、`keyboard-interactive` 认证回退（兼容 JumpServer 等堡垒机）、**跳板机级联 (ProxyJump，最多 3 跳)**。
- `xterm.js` 多标签终端（适配中文等宽字体间距）、**左右双分屏终端与批量命令广播**、**`Ctrl+F` 输出搜索（上/下一个）、手动断开与导出 `.log`**、快捷命令收藏、`known_hosts` 指纹管理与撤销。
- 顶部远程主机资源状态条、底部可拖拽停靠 SFTP 文件浏览器，支持**本地文件拖拽上传**、上传/下载/重命名/删除与在线文本编辑。

### 4. Docker 管理与网络诊断
- **Docker**：本机容器列表、启停/重启/删除、实时日志、镜像列表与拉取/删除（依赖本机 Docker CLI）。
- **网络诊断**：Ping、DNS 查询、TCP 端口批量探测、Traceroute、HTTP 探测、**SSL/TLS 证书检测**（过期剩余天数、SAN、颁发者、TLS 版本与证书链长度）。

### 5. 开发工具箱（18 项纯本地离线）
- **JSON 格式化**（美化 / 压缩 / Key 排序 / 转义与反转义 / 校验）
- **SQL 格式化**（MySQL / PostgreSQL / SQL Server T-SQL / SQLite / 标准 SQL & ClickHouse）
- **Base64 编解码**（UTF-8 中文安全、URL-safe 模式）
- **URL 编解码**（自动解析 Query 参数表格）
- **JWT 本地解析**（Header / Payload 解码与过期时间状态）
- **时间戳转换**（实时走时、10 位秒 / 13 位毫秒双向转换）
- **UUID v4 批量生成**（1–200 个、大小写、去短横线、SQL 引号格式）
- **正则表达式测试**（实时高亮、捕获组表格、常见预设、替换预览）
- **接口请求（参考 Postman）**：经 Rust `reqwest` 发包无浏览器 CORS 限制，支持 **SQLite 集合持久化、环境变量 `{{var}}`、请求历史、multipart/form-data 文件上传、忽略自签名 TLS、URL↔Params 双向同步、cURL 自动解析导入**、Bearer/Basic Auth 与 **响应 JSON → TS/Java/Go/Rust 代码生成**。
- **文本 / JSON Diff 对比**、**Cron 表达式解析**（5/6 位）、**YAML ↔ JSON ↔ TOML ↔ Properties 互转**、**Hash / HMAC（MD5/SHA-1/256/384/512）与强密码生成**、**IPv4 / CIDR 子网计算**、**离线二维码生成**。
- **SQL `IN` / 列表批量转换器**（去重/去空/Excel 列一键转 SQL `IN`）、**Unicode / HTML 实体 / JSON 字符串转义**、**Linux `chmod` 权限计算器**（v1.2.0 新增）。

### 6. AI 运维与 SQL 助手（v1.3.0 新增，可选）
- **统一 OpenAI 兼容协议**：内置本地离线预设（**Ollama**、**LM Studio**）与云端预设（**DeepSeek**、**通义千问**、**智谱 GLM**、**硅基流动**、**小米 MiMo**、**OpenAI**、自定义端点）；支持从 `/v1/models` 一键拉取可用模型列表。默认关闭，API Key 加密存入 Windows 凭据管理器。
- **全局右侧停靠抽屉（`Ctrl+J`）**：与工作区并排可拖拽调宽，自动持久化对话记录至本地 SQLite，并按当前模块隔离上下文（仅在数据库页附带表结构、仅在 SSH 页附带主机信息）。
- **数据库 AI SQL 助手**：自动按相关性提取当前库表结构与字段注释生成方言 SQL，支持 **SQL 执行报错一键修复**、一键「插入编辑器 / 新查询打开 / 风控确认后运行」（保持左侧树表高亮，写操作完成后自动刷新当前表数据）。
- **AI ↔ 工具箱一键回填（v1.3.1 新增）**：支持将 AI 返回的代码块一键填回 **API Body**、**MongoDB Filter**、**正则表达式测试框** 与 **Cron 表达式输入框**。
- **全模块 AI 场景集成**：
  - **SSH / SFTP**：Shell 命令卡片支持「复制 / 填入终端（不自动回车）/ 广播框（不自动发送）/ 存快捷」；终端右键「AI 解释选中输出」与工具栏「AI 命令」；SFTP 在线编辑支持「AI 检查配置」。
  - **Docker**：容器日志弹窗支持「AI 分析报错」。
  - **开发工具箱与运维套件**：正则生成、Cron 生成、Diff 变更风险总结、API 造 Mock 与响应分析、启动项/计划任务「AI 识别」、本地日志 Tail「AI 分析报错」。
  - **中间件工作台**：MongoDB「AI 写 Filter」、Kafka「AI 解读消息」、Redis 大 Key「AI 分析」。
- **本机只读工具调用（Tool Calling）**：可直接提问查 CPU/内存/磁盘、找进程、查端口、查 Windows 服务；返回结构化卡片（含定位 PID、结束进程/释放端口/启停服务按钮）。**所有写操作/杀进程/执行 SQL/终端回车均须人工确认，绝不静默执行。**
- **多模块状态保活**：切换数据库 / SSH / 运维套件 / 工具箱 / 网络诊断时保持展开树、标签页、筛选条件、滚动位置、未保存编辑与终端会话不丢失。

### 7. 个性化主题、托盘与数据迁移
- 内置多套深浅色预设，支持自定义主题色、背景/面板/文字/边框颜色、圆角、界面密度、编辑器与终端字号。
- `Ctrl+K` 全局命令面板，一键跳转页面与工具；**全模块可拖拽调整侧栏宽度**。
- **系统托盘驻留开关**、**GitHub Releases 新版本检测**、**`.winops` 加密配置导出/导入**（PBKDF2-HMAC-SHA256 + AES-256-CBC + HMAC-SHA256，可选包含凭据管理器密码）。

---

## 本地开发与打包

### 环境要求
- Node.js 22+（推荐 24）
- Rust stable（`rustup`）
- Windows 下需安装 Visual Studio Build Tools（`Desktop development with C++` 工作负载）

### 常用命令

```bash
# 安装依赖
npm install

# 启动开发环境（前端 + Tauri 桌面窗口）
npm run tauri:dev

# 运行前端单元测试
npm test

# 前端类型检查与生产构建
npm run build

# 运行 Rust 后端单元测试
cargo test --lib --manifest-path src-tauri/Cargo.toml

# 打包 Windows Release 可执行文件与 NSIS 安装包
npm run tauri:build
```

打包完成后产物位于：
- `src-tauri/target/release/winops-toolbox.exe`
- `src-tauri/target/release/bundle/nsis/WinOps Toolbox_1.3.1_x64-setup.exe`

---

## 发布新版本（GitHub Actions）

仓库已内置 [`.github/workflows/release.yml`](.github/workflows/release.yml)，推送 `v*` 标签后会自动在 `windows-latest` 上完成测试、打包并发布到 GitHub Releases（附带安装版与便携版两个 `.exe`）：

```bash
git tag v1.3.1
git push origin v1.3.1
```

---

## 安全说明
- 数据库与 SSH 密码保存在 Windows 凭据管理器中，不以明文写入 SQLite 或日志。
- 日志自动脱敏密码字段。
- 所有工具均在本地运行，不上传任何配置、查询或接口请求数据。

---

## 目录结构

```text
├── src/
│   ├── app/                  # 应用外壳与侧栏导航
│   ├── components/           # 通用组件、主题浮层、命令面板
│   ├── features/
│   │   ├── ai/               # AI 运维助手抽屉、预设与设置面板
│   │   ├── dashboard/        # 工作台首页
│   │   ├── database/         # SQL / Redis / MQTT / MongoDB / Kafka 工作台与 SQL 补全
│   │   ├── devtools/         # 18 项离线开发工具箱（含 cURL 解析与 API 请求）
│   │   ├── docker/           # Docker 管理
│   │   ├── network/          # 网络诊断
│   │   ├── ops/              # Windows 运维套件（Hosts / 环境变量 / 代理 / 日志等）
│   │   ├── server/           # SSH 终端与 SFTP 浏览器
│   │   ├── settings/         # 外观配色与设置
│   │   └── system/           # 监控 / 进程 / 服务 / 端口
│   ├── lib/                  # 类型定义、IPC 封装、主题与格式化工具
│   └── store/                # Zustand 状态管理
├── src-tauri/
│   ├── src/modules/          # Rust 后端模块（ai / system / database / mssql / mongo / redis / kafka / mqtt / ssh / docker / network / ops_win 等）
│   ├── Cargo.toml
│   └── tauri.conf.json
├── .github/workflows/        # 自动构建与发布 Release 工作流
```
