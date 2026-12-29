export type NavPage =
  | 'dashboard'
  | 'system-monitor'
  | 'system-processes'
  | 'system-services'
  | 'system-ports'
  | 'database'
  | 'server'
  | 'docker'
  | 'network'
  | 'devtools'
  | 'ops-tools'
  | 'settings';

export type EnvTag = 'DEV' | 'TEST' | 'PROD';
export type ThemeMode = 'dark' | 'light' | 'system';
export type UiDensity = 'compact' | 'standard' | 'comfortable';
export type SqlCaseMode = 'upper' | 'lower' | 'preserve';
export type DbType =
  | 'sqlite'
  | 'mysql'
  | 'postgres'
  | 'sqlserver'
  | 'clickhouse'
  | 'redis'
  | 'mqtt'
  | 'mongodb'
  | 'kafka';

export interface ThemeColors {
  accent: string;
  bgApp: string;
  bgSidebar: string;
  bgSurface: string;
  bgElevated: string;
  bgEditor: string;
  textPrimary: string;
  textSecondary: string;
  border: string;
}

export interface ThemeConfig {
  mode: ThemeMode;
  presetId: string;
  colors: ThemeColors;
  radius: number; // 4..18 px
  density: UiDensity;
  editorFontSize: number; // 12..18
  terminalFontSize: number; // 12..18
  sqlCaseMode: SqlCaseMode;
  acceptOnEnter: boolean;
  glassSidebar: boolean;
}

export interface ThemePreset {
  id: string;
  name: string;
  subtitle: string;
  mode: 'dark' | 'light';
  colors: ThemeColors;
}

export interface AppPathsInfo {
  dataDir: string;
  dbPath: string;
  logsDir: string;
  secretsDir: string;
  backupsDir: string;
  demoDbPath: string;
  isPortable: boolean;
  isAdmin: boolean;
  osVersion: string;
  appVersion: string;
}

export interface CpuCoreMetric {
  index: number;
  usage: number;
}

export interface DiskMetric {
  name: string;
  mountPoint: string;
  fileSystem: string;
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  usagePercent: number;
}

export interface NetInterfaceMetric {
  name: string;
  rxBytes: number;
  txBytes: number;
  rxPerSec: number;
  txPerSec: number;
}

export interface SystemSnapshot {
  timestamp: number;
  hostname: string;
  osName: string;
  osVersion: string;
  kernelVersion: string;
  uptimeSeconds: number;
  cpuBrand: string;
  cpuCoreCount: number;
  cpuUsage: number;
  cpuCores: CpuCoreMetric[];
  memTotalBytes: number;
  memUsedBytes: number;
  memUsagePercent: number;
  swapTotalBytes: number;
  swapUsedBytes: number;
  disks: DiskMetric[];
  networks: NetInterfaceMetric[];
  totalRxPerSec: number;
  totalTxPerSec: number;
  processCount: number;
}

export interface ProcessInfo {
  pid: number;
  name: string;
  cpuUsage: number;
  memoryBytes: number;
  status: string;
  exePath: string;
  cmdLine: string;
}

export interface ServiceInfo {
  name: string;
  displayName: string;
  status: string;
  startType: string;
}

export interface PortInfo {
  protocol: string;
  localAddress: string;
  localPort: number;
  remoteAddress: string;
  remotePort: number;
  state: string;
  pid: number;
  processName: string;
}

export interface ServerProfile {
  id: string;
  groupName: string;
  name: string;
  envTag: EnvTag;
  host: string;
  port: number;
  username: string;
  authType: 'password' | 'key';
  keyPath: string;
  hasPassword: boolean;
  notes: string;
  jumpServerId?: string;
  updatedAt: string;
}

export interface KnownHostRecord {
  host: string;
  port: number;
  keyType: string;
  fingerprint: string;
  firstSeenAt: string;
  verifiedAt: string;
}

export interface CommandFavorite {
  id: string;
  name: string;
  command: string;
  description: string;
  riskLevel: 'readonly' | 'change' | 'danger';
}

export interface SftpEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modifiedAt: string;
  permissions: string;
}

export interface RemoteServerStats {
  hostname: string;
  uptime: string;
  loadAvg: string;
  memUsedMb: number;
  memTotalMb: number;
  memPercent: number;
  diskUsed: string;
  diskTotal: string;
  diskPercent: string;
  cpuCores: number;
}

export interface DbConnection {
  id: string;
  groupName: string;
  name: string;
  envTag: EnvTag;
  dbType: DbType;
  host: string;
  port: number;
  databaseName: string;
  username: string;
  sslMode: string;
  readOnly: boolean;
  defaultLimit: number;
  hasPassword: boolean;
  sshServerId: string;
  updatedAt: string;
}

export interface DatabaseInfo {
  name: string;
  charset: string;
  collation: string;
  tableCount: number;
  isSystem: boolean;
}

export interface ColumnMeta {
  name: string;
  dataType: string;
  isPrimaryKey: boolean;
  nullable: boolean;
  defaultValue: string;
  comment: string;
  extra?: string;
}

export interface IndexMeta {
  name: string;
  columns: string[];
  unique: boolean;
  indexType: string;
}

export interface ForeignKeyMeta {
  name: string;
  column: string;
  refTable: string;
  refColumn: string;
}

export interface TableMeta {
  schemaName: string;
  name: string;
  objectType: 'table' | 'view';
  comment: string;
  rowEstimate: number | null;
  engine?: string;
  ddl: string;
  columns: ColumnMeta[];
}

export interface RoutineMeta {
  name: string;
  routineType: string;
  returnType: string;
  comment: string;
}

export interface DatabaseObjects {
  connectionId: string;
  databaseName: string;
  tables: TableMeta[];
  views: TableMeta[];
  routines: RoutineMeta[];
  syncedAt: string;
  fromCache: boolean;
}

export interface TableStructureDetail {
  databaseName: string;
  tableName: string;
  objectType: string;
  engine: string;
  collation: string;
  comment: string;
  columns: ColumnMeta[];
  indexes: IndexMeta[];
  foreignKeys: ForeignKeyMeta[];
  ddl: string;
}

export interface TableDataResult {
  databaseName: string;
  tableName: string;
  columns: ColumnMeta[];
  rows: (string | number | boolean | null)[][];
  totalCount: number;
  page: number;
  pageSize: number;
  executionMs: number;
}

export interface TableEditBatch {
  inserts: Record<string, string | number | boolean | null>[];
  updates: {
    pk: Record<string, string | number | boolean | null>;
    updates: Record<string, string | number | boolean | null>;
    matchLimitOne?: boolean;
  }[];
  deletes: {
    pk: Record<string, string | number | boolean | null>;
    matchLimitOne?: boolean;
  }[];
}

export interface ApplyEditsResult {
  inserted: number;
  updated: number;
  deleted: number;
  message: string;
}

export type SqlRiskLevel = 'safe' | 'warning' | 'danger' | 'blocked';

export interface SqlRiskAssessment {
  level: SqlRiskLevel;
  statementType: string;
  reasons: string[];
  requiresTargetConfirm: boolean;
  suggestedTarget: string;
}

export interface SqlQueryResult {
  columns: string[];
  rows: (string | number | boolean | null)[][];
  affectedRows: number;
  executionMs: number;
  truncated: boolean;
  statementType: string;
  activeDatabase?: string;
  message: string;
}

export interface SqlDraft {
  id: string;
  connectionId: string;
  databaseName: string;
  title: string;
  content: string;
  updatedAt: string;
}

export interface SqlFavorite {
  id: string;
  name: string;
  dbType: DbType;
  sqlText: string;
  description: string;
  createdAt: string;
}

export interface SqlHistoryItem {
  id: string;
  connectionId: string;
  databaseName: string;
  sqlText: string;
  durationMs: number;
  rowCount: number;
  status: 'ok' | 'error';
  errorMsg: string;
  executedAt: string;
}

export interface OperationLogItem {
  id: string;
  module: string;
  envTag: string;
  riskLevel: string;
  operation: string;
  target: string;
  result: string;
  createdAt: string;
}

export interface DockerStatus {
  available: boolean;
  version: string;
  message: string;
}

export interface DockerContainer {
  id: string;
  names: string;
  image: string;
  state: string;
  status: string;
  ports: string;
  composeProject: string;
}

export interface DockerImage {
  id: string;
  repository: string;
  tag: string;
  size: string;
  createdSince: string;
}

export interface PingResult {
  host: string;
  sent: number;
  received: number;
  lostPercent: number;
  minMs: number | null;
  avgMs: number | null;
  maxMs: number | null;
  rawOutput: string;
  success: boolean;
}

export interface DnsRecord {
  recordType: string;
  name: string;
  value: string;
  ttl: string;
}

export interface TcpCheckResult {
  host: string;
  port: number;
  reachable: boolean;
  latencyMs: number | null;
  error: string;
}

export interface HttpProbeResult {
  url: string;
  statusCode: number | null;
  statusText: string;
  latencyMs: number;
  contentLength: number | null;
  headers: [string, string][];
  bodyPreview: string;
  error: string;
}

export interface HttpFullResponse {
  statusCode: number | null;
  statusText: string;
  latencyMs: number;
  sizeBytes: number;
  headers: [string, string][];
  body: string;
  error: string;
}

export interface RedisDbInfo {
  index: number;
  keyCount: number;
}

export interface RedisKeySummary {
  key: string;
  keyType: string;
  ttl: number;
}

export interface RedisKeyDetail {
  key: string;
  keyType: string;
  ttl: number;
  stringValue: string | null;
  hashEntries: [string, string][];
  listItems: string[];
  setMembers: string[];
  zsetMembers: [string, number][];
}

export interface MqttMessageEvent {
  topic: string;
  payload: string;
  payloadHex: string;
  qos: number;
  retain: boolean;
  size: number;
  timestamp: number;
}

export interface MqttStatusEvent {
  status: 'connected' | 'disconnected' | 'error';
  message: string;
}

export interface MongoDbInfo {
  name: string;
  sizeOnDisk: number;
  empty: boolean;
}

export interface MongoCollectionInfo {
  name: string;
  docCount: number;
}

export interface MongoFindResult {
  docs: Record<string, unknown>[];
  total: number;
  latencyMs: number;
}

export interface KafkaTopicInfo {
  name: string;
  partitions: number[];
}

export interface KafkaPartitionInfo {
  partition: number;
  earliestOffset: number;
  latestOffset: number;
  messageCount: number;
}

export interface KafkaMessageRecord {
  partition: number;
  offset: number;
  key: string;
  value: string;
  headers: [string, string][];
  timestamp: number;
}

export interface RedisBigKeyItem {
  key: string;
  keyType: string;
  ttl: number;
  bytes: number;
}

export interface MultipartField {
  name: string;
  value: string;
  isFile: boolean;
}

export interface TlsCertInfo {
  host: string;
  port: number;
  subject: string;
  issuer: string;
  serial: string;
  notBefore: string;
  notAfter: string;
  daysRemaining: number;
  isExpired: boolean;
  signatureAlgorithm: string;
  sanNames: string[];
  chainLength: number;
  tlsVersion: string;
}

export interface HostsBackupItem {
  name: string;
  path: string;
  size: number;
  modifiedAt: string;
}

export interface HostsProfile {
  id: string;
  name: string;
  content: string;
  enabled: boolean;
  updatedAt: string;
}

export interface EnvVarEntry {
  scope: 'User' | 'Machine' | string;
  name: string;
  value: string;
}

export interface StartupItem {
  name: string;
  command: string;
  location: string;
  scope: string;
}

export interface ScheduledTaskItem {
  name: string;
  path: string;
  state: string;
}

export interface DiskUsageNode {
  name: string;
  path: string;
  isDir: boolean;
  sizeBytes: number;
  itemCount: number;
  percent: number;
}

export interface LogTailChunk {
  content: string;
  nextOffset: number;
  fileSize: number;
  truncated: boolean;
}

export interface ApiEnv {
  id: string;
  name: string;
  varsJson: string;
  isActive: boolean;
  updatedAt: string;
}

export interface ApiRequestRecord {
  id: string;
  collectionName: string;
  name: string;
  method: string;
  url: string;
  paramsJson: string;
  headersJson: string;
  authType: string;
  authToken: string;
  authUser: string;
  authPass: string;
  bodyType: string;
  body: string;
  updatedAt: string;
}

export interface ApiHistoryRecord {
  id: string;
  method: string;
  url: string;
  statusCode: number | null;
  latencyMs: number;
  requestJson: string;
  executedAt: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt: string;
}

export interface WinProxyConfig {
  enabled: boolean;
  server: string;
  overrideList: string;
}

export interface AiConfig {
  enabled: boolean;
  providerPreset: string;
  baseUrl: string;
  model: string;
  temperature: number;
  sendSchema: boolean;
  sendSampleRows: boolean;
  timeoutSecs: number;
  hasApiKey: boolean;
}

export interface AiDbColumnSummary {
  name: string;
  dataType: string;
  comment?: string;
  isPrimaryKey?: boolean;
}

export interface AiDbTableSummary {
  name: string;
  comment?: string;
  columns: AiDbColumnSummary[];
}

export interface AiDbContext {
  connectionId: string;
  connectionName: string;
  dbType: string;
  databaseName: string;
  tableName: string;
  currentSql: string;
  schemaTables: AiDbTableSummary[];
  includeSchema: boolean;
}

export interface AiSshContext {
  name: string;
  host: string;
  port: number;
  username: string;
}

export type AiActionCard =
  | {
      kind: 'process';
      pid: number;
      name: string;
      cpu: number;
      memMb: number;
      exePath: string;
    }
  | {
      kind: 'port';
      protocol: string;
      localAddress: string;
      localPort: number;
      state: string;
      pid: number;
      processName: string;
    }
  | {
      kind: 'service';
      name: string;
      displayName: string;
      status: string;
      startType: string;
    };

export interface AiChatResponse {
  reply: string;
  sqlBlocks: string[];
  toolCallsUsed: string[];
  actionCards: AiActionCard[];
  latencyMs: number;
  model: string;
  note: string;
}

export interface AiMessageRecord {
  id: string;
  role: 'user' | 'assistant' | string;
  content: string;
  sqlBlocksJson: string;
  toolCallsJson: string;
  actionCardsJson: string;
  model: string;
  latencyMs: number;
  createdAt: string;
}
