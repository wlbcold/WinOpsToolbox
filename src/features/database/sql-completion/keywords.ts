import type { DbType } from '@/lib/types';

export interface SqlSnippetDef {
  trigger: string;
  label: string;
  template: string;
  detail: string;
}

export interface SqlFunctionDef {
  name: string;
  signature: string;
  detail: string;
}

export const COMMON_KEYWORDS: string[] = [
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL OUTER JOIN',
  'CROSS JOIN', 'ON', 'AS', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'IS NOT NULL', 'IS NULL',
  'LIKE', 'BETWEEN', 'EXISTS', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'DISTINCT',
  'GROUP BY', 'ORDER BY', 'HAVING', 'LIMIT', 'OFFSET', 'ASC', 'DESC',
  'UNION', 'UNION ALL', 'INTERSECT', 'EXCEPT',
  'INSERT', 'INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'DELETE FROM',
  'CREATE', 'CREATE TABLE', 'CREATE INDEX', 'CREATE VIEW', 'ALTER', 'ALTER TABLE',
  'DROP', 'DROP TABLE', 'TRUNCATE', 'EXPLAIN', 'WITH',
  'PRIMARY KEY', 'FOREIGN KEY', 'REFERENCES', 'UNIQUE', 'DEFAULT', 'CONSTRAINT',
  'ADD COLUMN', 'DROP COLUMN', 'CHECK', 'CAST', 'TRUE', 'FALSE',
  'BEGIN', 'COMMIT', 'ROLLBACK', 'TRANSACTION',
];

export const DIALECT_KEYWORDS: Record<DbType, string[]> = {
  sqlite: [
    'PRAGMA', 'AUTOINCREMENT', 'INTEGER', 'TEXT', 'REAL', 'BLOB', 'NUMERIC',
    'VACUUM', 'ATTACH', 'DETACH', 'REINDEX', 'WITHOUT ROWID', 'IF NOT EXISTS', 'IF EXISTS',
    'RETURNING', 'CONFLICT', 'REPLACE INTO', 'GLOB', 'COLLATE NOCASE',
  ],
  mysql: [
    'SHOW', 'SHOW TABLES', 'SHOW DATABASES', 'SHOW CREATE TABLE', 'SHOW INDEX FROM',
    'SHOW PROCESSLIST', 'DESCRIBE', 'DESC', 'USE', 'ENGINE=InnoDB', 'AUTO_INCREMENT',
    'CHARSET=utf8mb4', 'UNSIGNED', 'ON DUPLICATE KEY UPDATE', 'STRAIGHT_JOIN',
    'BIGINT', 'INT', 'TINYINT', 'VARCHAR', 'CHAR', 'DECIMAL', 'DATETIME', 'TIMESTAMP', 'JSON',
    'IF NOT EXISTS', 'IF EXISTS', 'FOR UPDATE', 'LOCK IN SHARE MODE', 'RLIKE', 'REGEXP',
  ],
  postgres: [
    'RETURNING', 'ILIKE', 'SIMILAR TO', 'SERIAL', 'BIGSERIAL', 'UUID', 'JSONB', 'TIMESTAMPTZ',
    'BOOLEAN', 'VARCHAR', 'BIGINT', 'NUMERIC', 'DOUBLE PRECISION', 'BYTEA',
    'ON CONFLICT', 'DO NOTHING', 'DO UPDATE SET', 'LATERAL', 'WINDOW', 'OVER', 'PARTITION BY',
    'FILTER', 'MATERIALIZED VIEW', 'ANALYZE', 'VACUUM', 'EXPLAIN ANALYZE', 'REINDEX',
    'IF NOT EXISTS', 'IF EXISTS', 'COALESCE', 'GENERATE_SERIES',
  ],
  clickhouse: [
    'PREWHERE', 'FINAL', 'SAMPLE', 'ARRAY JOIN', 'FORMAT', 'JSONCompact', 'SETTINGS',
    'ENGINE', 'MergeTree', 'ReplacingMergeTree', 'SummingMergeTree', 'AggregatingMergeTree',
    'PARTITION BY', 'PRIMARY KEY', 'ORDER BY', 'TTL', 'OPTIMIZE TABLE', 'ALTER TABLE',
    'SHOW DATABASES', 'SHOW TABLES', 'SHOW CREATE TABLE', 'DESCRIBE TABLE', 'USE',
    'UInt8', 'UInt16', 'UInt32', 'UInt64', 'Int32', 'Int64', 'Float64', 'String',
    'FixedString', 'Date', 'DateTime', 'DateTime64', 'Nullable', 'LowCardinality', 'Array', 'Map',
  ],
  sqlserver: [
    'TOP', 'IDENTITY', 'NVARCHAR', 'VARCHAR', 'NCHAR', 'DATETIME2', 'DATETIMEOFFSET',
    'UNIQUEIDENTIFIER', 'BIT', 'TINYINT', 'SMALLINT', 'BIGINT', 'DECIMAL', 'VARBINARY', 'MAX',
    'WITH (NOLOCK)', 'OUTPUT', 'MERGE', 'USING', 'FETCH NEXT', 'ROWS ONLY', 'CROSS APPLY',
    'OUTER APPLY', 'USE', 'GO', 'EXEC', 'EXECUTE', 'DECLARE', 'BEGIN', 'END', 'TRY', 'CATCH',
  ],
  redis: [],
  mqtt: [],
  mongodb: [],
  kafka: [],
};

export const COMMON_FUNCTIONS: SqlFunctionDef[] = [
  { name: 'COUNT', signature: 'COUNT(*)', detail: '聚合计数' },
  { name: 'SUM', signature: 'SUM(expr)', detail: '求和' },
  { name: 'AVG', signature: 'AVG(expr)', detail: '平均值' },
  { name: 'MIN', signature: 'MIN(expr)', detail: '最小值' },
  { name: 'MAX', signature: 'MAX(expr)', detail: '最大值' },
  { name: 'COALESCE', signature: 'COALESCE(a, b)', detail: '首个非空值' },
  { name: 'NULLIF', signature: 'NULLIF(a, b)', detail: '相等返回 NULL' },
  { name: 'LOWER', signature: 'LOWER(str)', detail: '转小写' },
  { name: 'UPPER', signature: 'UPPER(str)', detail: '转大写' },
  { name: 'LENGTH', signature: 'LENGTH(str)', detail: '字符串长度' },
  { name: 'TRIM', signature: 'TRIM(str)', detail: '去除首尾空格' },
  { name: 'SUBSTR', signature: 'SUBSTR(str, start, len)', detail: '截取子串' },
  { name: 'REPLACE', signature: 'REPLACE(str, from, to)', detail: '替换文本' },
  { name: 'ROUND', signature: 'ROUND(num, d)', detail: '四舍五入' },
  { name: 'ABS', signature: 'ABS(num)', detail: '绝对值' },
  { name: 'ROW_NUMBER', signature: 'ROW_NUMBER() OVER (ORDER BY col)', detail: '窗口行号' },
  { name: 'RANK', signature: 'RANK() OVER (ORDER BY col)', detail: '窗口排名' },
  { name: 'DENSE_RANK', signature: 'DENSE_RANK() OVER (ORDER BY col)', detail: '密集排名' },
];

export const DIALECT_FUNCTIONS: Record<DbType, SqlFunctionDef[]> = {
  sqlite: [
    { name: 'STRFTIME', signature: "STRFTIME('%Y-%m-%d', col)", detail: '格式化时间' },
    { name: 'IFNULL', signature: 'IFNULL(a, b)', detail: '空值替换' },
    { name: 'GROUP_CONCAT', signature: "GROUP_CONCAT(col, ',')", detail: '分组拼接' },
    { name: 'JSON_EXTRACT', signature: "JSON_EXTRACT(col, '$.key')", detail: '提取 JSON' },
    { name: 'DATETIME', signature: "DATETIME('now')", detail: '日期时间' },
  ],
  mysql: [
    { name: 'DATE_FORMAT', signature: "DATE_FORMAT(col, '%Y-%m-%d %H:%i:%s')", detail: '格式化日期' },
    { name: 'IFNULL', signature: 'IFNULL(a, b)', detail: '空值替换' },
    { name: 'IF', signature: 'IF(cond, a, b)', detail: '条件表达式' },
    { name: 'CONCAT', signature: 'CONCAT(a, b)', detail: '拼接字符串' },
    { name: 'GROUP_CONCAT', signature: "GROUP_CONCAT(col SEPARATOR ',')", detail: '分组拼接' },
    { name: 'NOW', signature: 'NOW()', detail: '当前时间' },
    { name: 'DATEDIFF', signature: 'DATEDIFF(d1, d2)', detail: '日期差(天)' },
    { name: 'JSON_EXTRACT', signature: "JSON_EXTRACT(col, '$.key')", detail: '提取 JSON' },
  ],
  postgres: [
    { name: 'TO_CHAR', signature: "TO_CHAR(col, 'YYYY-MM-DD HH24:MI:SS')", detail: '格式化输出' },
    { name: 'DATE_TRUNC', signature: "DATE_TRUNC('day', col)", detail: '截断时间' },
    { name: 'STRING_AGG', signature: "STRING_AGG(col, ',')", detail: '分组拼接' },
    { name: 'ARRAY_AGG', signature: 'ARRAY_AGG(col)', detail: '聚合成数组' },
    { name: 'NOW', signature: 'NOW()', detail: '当前时间戳' },
    { name: 'JSONB_EXTRACT_PATH_TEXT', signature: "JSONB_EXTRACT_PATH_TEXT(col, 'key')", detail: '提取 JSONB' },
  ],
  clickhouse: [
    { name: 'countIf', signature: 'countIf(cond)', detail: '条件计数' },
    { name: 'sumIf', signature: 'sumIf(x, cond)', detail: '条件求和' },
    { name: 'uniqExact', signature: 'uniqExact(x)', detail: '精确去重计数' },
    { name: 'toDate', signature: 'toDate(dt)', detail: '转日期' },
    { name: 'toDateTime', signature: 'toDateTime(s)', detail: '转日期时间' },
    { name: 'toStartOfHour', signature: 'toStartOfHour(dt)', detail: '按小时截断' },
    { name: 'toStartOfDay', signature: 'toStartOfDay(dt)', detail: '按天截断' },
    { name: 'arrayJoin', signature: 'arrayJoin(arr)', detail: '展开数组行' },
    { name: 'JSONExtractString', signature: "JSONExtractString(json, 'key')", detail: '提取 JSON 字符串' },
  ],
  sqlserver: [
    { name: 'GETDATE', signature: 'GETDATE()', detail: '当前系统时间' },
    { name: 'ISNULL', signature: 'ISNULL(expr, replacement)', detail: '空值替换' },
    { name: 'LEN', signature: 'LEN(str)', detail: '字符串长度' },
    { name: 'CHARINDEX', signature: 'CHARINDEX(sub, str)', detail: '查找子串位置' },
    { name: 'DATEADD', signature: 'DATEADD(day, 1, dt)', detail: '日期增减' },
    { name: 'DATEDIFF', signature: 'DATEDIFF(day, d1, d2)', detail: '日期差' },
    { name: 'NEWID', signature: 'NEWID()', detail: '生成 GUID' },
    { name: 'STRING_AGG', signature: "STRING_AGG(col, ',')", detail: '分组拼接' },
  ],
  redis: [],
  mqtt: [],
  mongodb: [],
  kafka: [],
};

export const SQL_SNIPPETS: SqlSnippetDef[] = [
  {
    trigger: 'sel',
    label: 'SELECT * FROM ... LIMIT 100',
    template: 'SELECT *\nFROM table_name\nLIMIT 100;',
    detail: '查询模板',
  },
  {
    trigger: 'selc',
    label: 'SELECT COUNT(*) FROM ...',
    template: 'SELECT COUNT(*) AS total\nFROM table_name;',
    detail: '计数模板',
  },
  {
    trigger: 'lj',
    label: 'LEFT JOIN ... ON ...',
    template: 'LEFT JOIN table_b b ON a.id = b.a_id',
    detail: '左连接',
  },
  {
    trigger: 'ij',
    label: 'INNER JOIN ... ON ...',
    template: 'INNER JOIN table_b b ON a.id = b.a_id',
    detail: '内连接',
  },
  {
    trigger: 'gb',
    label: 'GROUP BY ... ORDER BY ...',
    template: 'GROUP BY col\nORDER BY COUNT(*) DESC',
    detail: '分组统计',
  },
  {
    trigger: 'ins',
    label: 'INSERT INTO ... VALUES (...)',
    template: 'INSERT INTO table_name (col1, col2)\nVALUES (val1, val2);',
    detail: '插入模板',
  },
  {
    trigger: 'upd',
    label: 'UPDATE ... SET ... WHERE ...',
    template: 'UPDATE table_name\nSET col1 = val1\nWHERE id = 1;',
    detail: '更新模板',
  },
  {
    trigger: 'del',
    label: 'DELETE FROM ... WHERE ...',
    template: 'DELETE FROM table_name\nWHERE id = 1;',
    detail: '删除模板',
  },
  {
    trigger: 'crt',
    label: 'CREATE TABLE IF NOT EXISTS ...',
    template: 'CREATE TABLE IF NOT EXISTS table_name (\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL,\n  created_at TEXT DEFAULT CURRENT_TIMESTAMP\n);',
    detail: '建表模板',
  },
  {
    trigger: 'cte',
    label: 'WITH cte AS (...) SELECT ...',
    template: 'WITH cte AS (\n  SELECT *\n  FROM table_name\n)\nSELECT * FROM cte\nLIMIT 100;',
    detail: 'CTE 模板',
  },
];
