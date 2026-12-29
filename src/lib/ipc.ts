import { invoke } from '@tauri-apps/api/core';
import type {
  AiChatResponse,
  AiConfig,
  AiDbContext,
  AiMessageRecord,
  AiSshContext,
  ApiEnv,
  ApiHistoryRecord,
  ApiRequestRecord,
  AppPathsInfo,
  ApplyEditsResult,
  CommandFavorite,
  DatabaseInfo,
  DatabaseObjects,
  DbConnection,
  DiskUsageNode,
  DnsRecord,
  DockerContainer,
  DockerImage,
  DockerStatus,
  EnvVarEntry,
  HostsBackupItem,
  HostsProfile,
  HttpFullResponse,
  HttpProbeResult,
  KafkaMessageRecord,
  KafkaPartitionInfo,
  KafkaTopicInfo,
  KnownHostRecord,
  LogTailChunk,
  MongoCollectionInfo,
  MongoDbInfo,
  MongoFindResult,
  MultipartField,
  OperationLogItem,
  PingResult,
  PortInfo,
  ProcessInfo,
  RedisBigKeyItem,
  RedisDbInfo,
  RedisKeyDetail,
  RedisKeySummary,
  RemoteServerStats,
  ScheduledTaskItem,
  ServerProfile,
  ServiceInfo,
  SftpEntry,
  SqlDraft,
  SqlFavorite,
  SqlHistoryItem,
  SqlQueryResult,
  SqlRiskAssessment,
  StartupItem,
  SystemSnapshot,
  TableDataResult,
  TableEditBatch,
  TableStructureDetail,
  TcpCheckResult,
  TlsCertInfo,
  UpdateCheckResult,
  WinProxyConfig,
} from './types';

export function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriEnv()) {
    throw new Error(`当前处于浏览器预览模式，无法调用本地命令 "${cmd}"。请通过 Tauri 桌面客户端运行。`);
  }
  return invoke<T>(cmd, args);
}

export const api = {
  // App & Settings
  getAppPaths: () => call<AppPathsInfo>('get_app_paths'),
  getSettings: () => call<Record<string, string>>('get_settings'),
  saveSetting: (key: string, value: string) => call<void>('save_setting', { key, value }),
  listOperationLogs: (limit = 100) => call<OperationLogItem[]>('list_operation_logs', { limit }),
  backupDatabase: () => call<string>('backup_database'),
  openPathInExplorer: (path: string) => call<void>('open_path_in_explorer', { path }),
  restartAsAdmin: () => call<void>('restart_as_admin'),

  // System
  getSystemSnapshot: () => call<SystemSnapshot>('get_system_snapshot'),
  listProcesses: () => call<ProcessInfo[]>('list_processes'),
  killProcess: (pid: number) => call<string>('kill_process', { pid }),
  listServices: () => call<ServiceInfo[]>('list_services'),
  controlService: (name: string, action: 'start' | 'stop' | 'restart') =>
    call<string>('control_service', { name, action }),
  listPorts: () => call<PortInfo[]>('list_ports'),

  // Database
  listDbConnections: () => call<DbConnection[]>('list_db_connections'),
  saveDbConnection: (conn: {
    id?: string;
    groupName: string;
    name: string;
    envTag: string;
    dbType: string;
    host: string;
    port: number;
    databaseName: string;
    username: string;
    password?: string;
    sslMode: string;
    readOnly: boolean;
    defaultLimit: number;
    sshServerId: string;
  }) => call<DbConnection>('save_db_connection', { conn }),
  deleteDbConnection: (id: string) => call<void>('delete_db_connection', { id }),
  closeDbTunnel: (connectionId: string) => call<void>('close_db_tunnel', { connectionId }),
  importSqlFile: (filePath: string) => call<string>('import_sql_file', { filePath }),
  exportTableSqlDump: (connectionId: string, databaseName: string, tableName: string, filePath: string) =>
    call<number>('export_table_sql_dump', { connectionId, databaseName, tableName, filePath }),
  testDbConnection: (id: string) => call<string>('test_db_connection', { id }),
  testDbConnectionRaw: (conn: {
    id?: string;
    groupName: string;
    name: string;
    envTag: string;
    dbType: string;
    host: string;
    port: number;
    databaseName: string;
    username: string;
    password?: string;
    sslMode: string;
    readOnly: boolean;
    defaultLimit: number;
    sshServerId: string;
  }) => call<string>('test_db_connection_raw', { conn }),
  listDatabases: (connectionId: string) =>
    call<DatabaseInfo[]>('list_databases', { connectionId }),
  listDbObjects: (connectionId: string, databaseName: string, forceRefresh = false) =>
    call<DatabaseObjects>('list_db_objects', { connectionId, databaseName, forceRefresh }),
  getTableStructure: (connectionId: string, databaseName: string, tableName: string) =>
    call<TableStructureDetail>('get_table_structure', { connectionId, databaseName, tableName }),
  getTableData: (params: {
    connectionId: string;
    databaseName: string;
    tableName: string;
    page: number;
    pageSize: number;
    orderBy?: string;
    orderDir?: string;
    whereFilter?: string;
  }) =>
    call<TableDataResult>('get_table_data', {
      connectionId: params.connectionId,
      databaseName: params.databaseName,
      tableName: params.tableName,
      page: params.page,
      pageSize: params.pageSize,
      orderBy: params.orderBy ?? null,
      orderDir: params.orderDir ?? null,
      whereFilter: params.whereFilter ?? null,
    }),
  applyTableEdits: (
    connectionId: string,
    databaseName: string,
    tableName: string,
    batch: TableEditBatch,
  ) =>
    call<ApplyEditsResult>('apply_table_edits', {
      connectionId,
      databaseName,
      tableName,
      batch,
    }),
  createDatabase: (connectionId: string, name: string, charset = 'utf8mb4', collation = 'utf8mb4_unicode_ci') =>
    call<string>('create_database', { connectionId, name, charset, collation }),
  dropDatabase: (connectionId: string, name: string) =>
    call<string>('drop_database', { connectionId, name }),
  copyTable: (
    connectionId: string,
    databaseName: string,
    tableName: string,
    newName: string,
    withData: boolean,
  ) =>
    call<string>('copy_table', { connectionId, databaseName, tableName, newName, withData }),
  renameTable: (
    connectionId: string,
    databaseName: string,
    oldName: string,
    newName: string,
  ) =>
    call<string>('rename_table', { connectionId, databaseName, oldName, newName }),
  execDdlStatements: (
    connectionId: string,
    databaseName: string,
    statements: string[],
  ) =>
    call<string>('exec_ddl_statements', { connectionId, databaseName, statements }),
  tableDdlAction: (
    connectionId: string,
    databaseName: string,
    tableName: string,
    action: 'truncate' | 'drop',
    isView: boolean,
  ) =>
    call<string>('table_ddl_action', {
      connectionId,
      databaseName,
      tableName,
      action,
      isView,
    }),
  assessSqlRisk: (connectionId: string, sql: string) =>
    call<SqlRiskAssessment>('assess_sql_risk', { connectionId, sql }),
  executeSql: (
    connectionId: string,
    databaseName: string | null,
    sql: string,
    limit: number,
    confirmDanger: boolean,
  ) =>
    call<SqlQueryResult>('execute_sql', {
      connectionId,
      databaseName,
      sql,
      limit,
      confirmDanger,
    }),
  listSqlDrafts: (connectionId?: string) => call<SqlDraft[]>('list_sql_drafts', { connectionId: connectionId ?? null }),
  saveSqlDraft: (draft: { id: string; connectionId: string; databaseName: string; title: string; content: string }) =>
    call<SqlDraft>('save_sql_draft', { draft }),
  deleteSqlDraft: (id: string) => call<void>('delete_sql_draft', { id }),
  listSqlFavorites: () => call<SqlFavorite[]>('list_sql_favorites'),
  saveSqlFavorite: (fav: { id?: string; name: string; dbType: string; sqlText: string; description: string }) =>
    call<SqlFavorite>('save_sql_favorite', { fav }),
  deleteSqlFavorite: (id: string) => call<void>('delete_sql_favorite', { id }),
  listSqlHistory: (connectionId?: string, limit = 80) =>
    call<SqlHistoryItem[]>('list_sql_history', { connectionId: connectionId ?? null, limit }),
  createDemoSqliteDb: () => call<DbConnection>('create_demo_sqlite_db'),
  exportQueryToFile: (filePath: string, content: string) =>
    call<void>('export_query_to_file', { filePath, content }),

  // Redis
  redisListDbs: (connectionId: string) =>
    call<RedisDbInfo[]>('redis_list_dbs', { connectionId }),
  redisScanKeys: (connectionId: string, dbIndex: number, pattern: string, limit = 200) =>
    call<RedisKeySummary[]>('redis_scan_keys', { connectionId, dbIndex, pattern, limit }),
  redisBatchDeletePrefix: (connectionId: string, dbIndex: number, pattern: string, dryRun: boolean) =>
    call<string[]>('redis_batch_delete_prefix', { connectionId, dbIndex, pattern, dryRun }),
  redisScanBigKeys: (connectionId: string, dbIndex: number, pattern: string, limit = 150) =>
    call<RedisBigKeyItem[]>('redis_scan_big_keys', { connectionId, dbIndex, pattern, limit }),
  redisGetKey: (connectionId: string, dbIndex: number, key: string) =>
    call<RedisKeyDetail>('redis_get_key', { connectionId, dbIndex, key }),
  redisSetString: (connectionId: string, dbIndex: number, key: string, value: string, ttlSecs: number | null) =>
    call<void>('redis_set_string', { connectionId, dbIndex, key, value, ttlSecs }),
  redisDeleteKey: (connectionId: string, dbIndex: number, key: string) =>
    call<void>('redis_delete_key', { connectionId, dbIndex, key }),
  redisSetTtl: (connectionId: string, dbIndex: number, key: string, ttlSecs: number) =>
    call<void>('redis_set_ttl', { connectionId, dbIndex, key, ttlSecs }),
  redisEditCollection: (connectionId: string, dbIndex: number, key: string, op: string, field: string, value: string) =>
    call<void>('redis_edit_collection', { connectionId, dbIndex, key, op, field, value }),
  redisExecCommand: (connectionId: string, dbIndex: number, command: string) =>
    call<string>('redis_exec_command', { connectionId, dbIndex, command }),

  // MQTT
  mqttConnect: (connectionId: string, clientId?: string) =>
    call<void>('mqtt_connect', { connectionId, clientId: clientId ?? null }),
  mqttDisconnect: (connectionId: string) =>
    call<void>('mqtt_disconnect', { connectionId }),
  mqttSubscribe: (connectionId: string, topic: string, qos: number) =>
    call<void>('mqtt_subscribe', { connectionId, topic, qos }),
  mqttUnsubscribe: (connectionId: string, topic: string) =>
    call<void>('mqtt_unsubscribe', { connectionId, topic }),
  mqttPublish: (connectionId: string, topic: string, payload: string, qos: number, retain: boolean) =>
    call<void>('mqtt_publish', { connectionId, topic, payload, qos, retain }),

  // MongoDB
  mongoListDbs: (connectionId: string) =>
    call<MongoDbInfo[]>('mongo_list_dbs', { connectionId }),
  mongoListCollections: (connectionId: string, databaseName: string) =>
    call<MongoCollectionInfo[]>('mongo_list_collections', { connectionId, databaseName }),
  mongoFindDocs: (params: {
    connectionId: string;
    databaseName: string;
    collection: string;
    filterJson: string;
    sortJson: string;
    skip: number;
    limit: number;
  }) => call<MongoFindResult>('mongo_find_docs', params),
  mongoInsertDoc: (connectionId: string, databaseName: string, collection: string, docJson: string) =>
    call<string>('mongo_insert_doc', { connectionId, databaseName, collection, docJson }),
  mongoUpdateDoc: (
    connectionId: string,
    databaseName: string,
    collection: string,
    idJson: string,
    newDocJson: string,
  ) => call<number>('mongo_update_doc', { connectionId, databaseName, collection, idJson, newDocJson }),
  mongoDeleteDoc: (connectionId: string, databaseName: string, collection: string, idJson: string) =>
    call<number>('mongo_delete_doc', { connectionId, databaseName, collection, idJson }),
  mongoDropCollection: (connectionId: string, databaseName: string, collection: string) =>
    call<void>('mongo_drop_collection', { connectionId, databaseName, collection }),
  mongoRunCommand: (connectionId: string, databaseName: string, cmdJson: string) =>
    call<Record<string, unknown>>('mongo_run_command', { connectionId, databaseName, cmdJson }),

  // Kafka
  kafkaListTopics: (connectionId: string) =>
    call<KafkaTopicInfo[]>('kafka_list_topics', { connectionId }),
  kafkaTopicPartitions: (connectionId: string, topic: string) =>
    call<KafkaPartitionInfo[]>('kafka_topic_partitions', { connectionId, topic }),
  kafkaFetchMessages: (params: {
    connectionId: string;
    topic: string;
    partition: number;
    offsetMode: 'latest' | 'earliest' | 'offset';
    startOffset: number;
    limit: number;
  }) => call<KafkaMessageRecord[]>('kafka_fetch_messages', params),
  kafkaProduceMessage: (params: {
    connectionId: string;
    topic: string;
    partition: number;
    key: string;
    value: string;
    headers: [string, string][];
  }) => call<number>('kafka_produce_message', params),
  kafkaCreateTopic: (connectionId: string, name: string, partitions: number, replicationFactor: number) =>
    call<void>('kafka_create_topic', { connectionId, name, partitions, replicationFactor }),
  kafkaDeleteTopic: (connectionId: string, name: string) =>
    call<void>('kafka_delete_topic', { connectionId, name }),

  // SSH / SFTP / Commands
  listServers: () => call<ServerProfile[]>('list_servers'),
  saveServer: (server: {
    id?: string;
    groupName: string;
    name: string;
    envTag: string;
    host: string;
    port: number;
    username: string;
    authType: 'password' | 'key';
    keyPath: string;
    password?: string;
    notes: string;
    jumpServerId?: string;
  }) => call<ServerProfile>('save_server', { server }),
  deleteServer: (id: string) => call<void>('delete_server', { id }),
  listKnownHosts: () => call<KnownHostRecord[]>('list_known_hosts'),
  removeKnownHost: (host: string, port: number) => call<void>('remove_known_host', { host, port }),
  listCommandFavorites: () => call<CommandFavorite[]>('list_command_favorites'),
  saveCommandFavorite: (fav: { id?: string; name: string; command: string; description: string; riskLevel: string }) =>
    call<CommandFavorite>('save_command_favorite', { fav }),
  deleteCommandFavorite: (id: string) => call<void>('delete_command_favorite', { id }),
  sshTestConnectionRaw: (server: {
    id?: string;
    groupName: string;
    name: string;
    envTag: string;
    host: string;
    port: number;
    username: string;
    authType: 'password' | 'key';
    keyPath: string;
    password?: string;
    notes: string;
    jumpServerId?: string;
  }) => call<string>('ssh_test_connection_raw', { server }),
  sshGetServerStats: (serverId: string) =>
    call<RemoteServerStats>('ssh_get_server_stats', { serverId }),
  sftpReadText: (serverId: string, path: string) =>
    call<string>('sftp_read_text', { serverId, path }),
  sftpWriteText: (serverId: string, path: string, content: string) =>
    call<void>('sftp_write_text', { serverId, path, content }),
  sshConnect: (sessionId: string, serverId: string, cols: number, rows: number, trustFingerprint: boolean) =>
    call<{ status: string; fingerprint?: string; keyType?: string; message: string }>('ssh_connect', {
      sessionId,
      serverId,
      cols,
      rows,
      trustFingerprint,
    }),
  sshSendInput: (sessionId: string, data: string) => call<void>('ssh_send_input', { sessionId, data }),
  sshResize: (sessionId: string, cols: number, rows: number) => call<void>('ssh_resize', { sessionId, cols, rows }),
  sshDisconnect: (sessionId: string) => call<void>('ssh_disconnect', { sessionId }),
  sshExecOnce: (serverId: string, command: string) => call<string>('ssh_exec_once', { serverId, command }),
  sftpListDir: (serverId: string, path: string) => call<SftpEntry[]>('sftp_list_dir', { serverId, path }),
  sftpMkdir: (serverId: string, path: string) => call<void>('sftp_mkdir', { serverId, path }),
  sftpRemove: (serverId: string, path: string, isDir: boolean) =>
    call<void>('sftp_remove', { serverId, path, isDir }),
  sftpRename: (serverId: string, fromPath: string, toPath: string) =>
    call<void>('sftp_rename', { serverId, fromPath, toPath }),
  sftpUpload: (serverId: string, localPath: string, remotePath: string) =>
    call<void>('sftp_upload', { serverId, localPath, remotePath }),
  sftpDownload: (serverId: string, remotePath: string, localPath: string) =>
    call<void>('sftp_download', { serverId, remotePath, localPath }),

  // Docker
  getDockerStatus: () => call<DockerStatus>('get_docker_status'),
  listDockerContainers: () => call<DockerContainer[]>('list_docker_containers'),
  dockerContainerAction: (id: string, action: 'start' | 'stop' | 'restart' | 'remove') =>
    call<string>('docker_container_action', { id, action }),
  getDockerContainerLogs: (id: string, tail = 200) => call<string>('get_docker_container_logs', { id, tail }),
  listDockerImages: () => call<DockerImage[]>('list_docker_images'),
  dockerRemoveImage: (id: string) => call<string>('docker_remove_image', { id }),
  dockerPullImage: (image: string) => call<string>('docker_pull_image', { image }),

  // Network
  netPing: (host: string, count = 4) => call<PingResult>('net_ping', { host, count }),
  netDnsLookup: (domain: string, recordType: string, server?: string) =>
    call<DnsRecord[]>('net_dns_lookup', { domain, recordType, server: server || null }),
  netTcpCheck: (host: string, ports: number[], timeoutMs = 2500) =>
    call<TcpCheckResult[]>('net_tcp_check', { host, ports, timeoutMs }),
  netTraceroute: (host: string) => call<string>('net_traceroute', { host }),
  netHttpRequest: (params: {
    url: string;
    method: string;
    headers: [string, string][];
    body?: string | null;
    timeoutSecs?: number;
    insecureTls?: boolean;
    multipartFields?: MultipartField[];
    recordHistory?: boolean;
    requestJson?: string;
  }) =>
    call<HttpFullResponse>('net_http_request', {
      url: params.url,
      method: params.method,
      headers: params.headers,
      body: params.body ?? null,
      timeoutSecs: params.timeoutSecs ?? 30,
      insecureTls: params.insecureTls ?? false,
      multipartFields: params.multipartFields ?? [],
      recordHistory: params.recordHistory ?? true,
      requestJson: params.requestJson ?? '{}',
    }),
  netHttpProbe: (url: string, method = 'GET') => call<HttpProbeResult>('net_http_probe', { url, method }),
  netInspectTlsCert: (host: string, port = 443) => call<TlsCertInfo>('net_inspect_tls_cert', { host, port }),

  // Windows Ops Suite
  hostsReadFile: () => call<string>('hosts_read_file'),
  hostsWriteFile: (content: string) => call<string>('hosts_write_file', { content }),
  hostsListBackups: () => call<HostsBackupItem[]>('hosts_list_backups'),
  hostsReadBackup: (path: string) => call<string>('hosts_read_backup', { path }),
  hostsListProfiles: () => call<HostsProfile[]>('hosts_list_profiles'),
  hostsSaveProfile: (id: string | null, name: string, content: string, enabled: boolean) =>
    call<HostsProfile>('hosts_save_profile', { id, name, content, enabled }),
  hostsDeleteProfile: (id: string) => call<void>('hosts_delete_profile', { id }),
  envListVars: () => call<EnvVarEntry[]>('env_list_vars'),
  envSetVar: (scope: string, name: string, value: string) => call<void>('env_set_var', { scope, name, value }),
  envDeleteVar: (scope: string, name: string) => call<void>('env_delete_var', { scope, name }),
  envCheckPaths: (paths: string[]) => call<[string, boolean][]>('env_check_paths', { paths }),
  startupListItems: () => call<StartupItem[]>('startup_list_items'),
  startupRemoveItem: (location: string, name: string) => call<void>('startup_remove_item', { location, name }),
  tasksList: () => call<ScheduledTaskItem[]>('tasks_list'),
  diskScanUsage: (root: string) => call<DiskUsageNode[]>('disk_scan_usage', { root }),
  diskMoveToTrash: (path: string) => call<void>('disk_move_to_trash', { path }),
  logReadTail: (filePath: string, fromOffset: number | null, maxBytes = 128 * 1024) =>
    call<LogTailChunk>('log_read_tail', { filePath, fromOffset, maxBytes }),
  sysGetProxy: () => call<WinProxyConfig>('sys_get_proxy'),
  sysSetProxy: (enabled: boolean, server: string, overrideList: string) =>
    call<void>('sys_set_proxy', { enabled, server, overrideList }),
  sysFlushDns: () => call<string>('sys_flush_dns'),
  sysIpSummary: () => call<string>('sys_ip_summary'),
  sysOpenConsole: (target: string) => call<void>('sys_open_console', { target }),

  // AI Assistant
  aiGetConfig: () => call<AiConfig>('ai_get_config'),
  aiSaveConfig: (config: Omit<AiConfig, 'hasApiKey'> & { apiKey?: string }) =>
    call<AiConfig>('ai_save_config', { config }),
  aiClearApiKey: () => call<void>('ai_clear_api_key'),
  aiTestConnection: (config: Omit<AiConfig, 'hasApiKey'> & { apiKey?: string }) =>
    call<string>('ai_test_connection', { config }),
  aiListModels: (config: Omit<AiConfig, 'hasApiKey'> & { apiKey?: string }) =>
    call<string[]>('ai_list_models', { config }),
  aiChat: (req: {
    prompt: string;
    history: { role: string; content: string }[];
    dbContext: AiDbContext | null;
    sshContext?: AiSshContext | null;
  }) => call<AiChatResponse>('ai_chat', { req }),
  aiListMessages: (limit = 60) => call<AiMessageRecord[]>('ai_list_messages', { limit }),
  aiClearMessages: () => call<void>('ai_clear_messages'),

  // API Client SQLite persistence
  apiListEnvs: () => call<ApiEnv[]>('api_list_envs'),
  apiSaveEnv: (id: string | null, name: string, varsJson: string, isActive: boolean) =>
    call<ApiEnv>('api_save_env', { id, name, varsJson, isActive }),
  apiDeleteEnv: (id: string) => call<void>('api_delete_env', { id }),
  apiListRequests: () => call<ApiRequestRecord[]>('api_list_requests'),
  apiSaveRequest: (req: ApiRequestRecord) => call<ApiRequestRecord>('api_save_request', { req }),
  apiDeleteRequest: (id: string) => call<void>('api_delete_request', { id }),
  apiListHistory: (limit = 60) => call<ApiHistoryRecord[]>('api_list_history', { limit }),
  apiClearHistory: () => call<void>('api_clear_history'),

  // Update Checker & Encrypted Backup & Tray
  checkLatestRelease: () => call<UpdateCheckResult>('check_latest_release'),
  exportEncryptedConfig: (passphrase: string, includeSecrets: boolean) =>
    call<string>('export_encrypted_config', { passphrase, includeSecrets }),
  importEncryptedConfig: (bundleJson: string, passphrase: string) =>
    call<string>('import_encrypted_config', { bundleJson, passphrase }),
  setMinimizeToTray: (enabled: boolean) => call<void>('set_minimize_to_tray', { enabled }),
};
