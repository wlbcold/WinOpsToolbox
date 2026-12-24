import { invoke } from '@tauri-apps/api/core';
import type {
  AppPathsInfo,
  ApplyEditsResult,
  CommandFavorite,
  DatabaseInfo,
  DatabaseObjects,
  DbConnection,
  DnsRecord,
  DockerContainer,
  DockerImage,
  DockerStatus,
  HttpFullResponse,
  HttpProbeResult,
  KafkaMessageRecord,
  KafkaPartitionInfo,
  KafkaTopicInfo,
  KnownHostRecord,
  MongoCollectionInfo,
  MongoDbInfo,
  MongoFindResult,
  OperationLogItem,
  PingResult,
  PortInfo,
  ProcessInfo,
  RedisDbInfo,
  RedisKeyDetail,
  RedisKeySummary,
  RemoteServerStats,
  ServerProfile,
  ServiceInfo,
  SftpEntry,
  SqlDraft,
  SqlFavorite,
  SqlHistoryItem,
  SqlQueryResult,
  SqlRiskAssessment,
  SystemSnapshot,
  TableDataResult,
  TableEditBatch,
  TableStructureDetail,
  TcpCheckResult,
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
  }) =>
    call<HttpFullResponse>('net_http_request', {
      url: params.url,
      method: params.method,
      headers: params.headers,
      body: params.body ?? null,
      timeoutSecs: params.timeoutSecs ?? 30,
    }),
  netHttpProbe: (url: string, method = 'GET') => call<HttpProbeResult>('net_http_probe', { url, method }),
};
