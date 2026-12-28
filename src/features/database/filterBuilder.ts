import type { ColumnMeta, DbType } from '@/lib/types';

export type FilterLogic = 'AND' | 'OR';

export type FilterOperator =
  | 'eq'
  | 'ne'
  | 'contains'
  | 'not_contains'
  | 'starts_with'
  | 'ends_with'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'is_null'
  | 'is_not_null'
  | 'is_empty'
  | 'is_not_empty'
  | 'in'
  | 'between';

export interface FilterRule {
  id: string;
  enabled: boolean;
  logic: FilterLogic;
  column: string;
  op: FilterOperator;
  value: string;
  value2: string;
}

export interface OperatorMeta {
  op: FilterOperator;
  label: string;
  arity: 0 | 1 | 2;
  placeholder?: string;
}

export const FILTER_OPERATORS: OperatorMeta[] = [
  { op: 'eq', label: '等于 (=)', arity: 1, placeholder: '输入匹配值' },
  { op: 'ne', label: '不等于 (!=)', arity: 1, placeholder: '输入排除值' },
  { op: 'contains', label: '包含 (LIKE)', arity: 1, placeholder: '关键字（自动加 %...%）' },
  { op: 'not_contains', label: '不包含', arity: 1, placeholder: '排除关键字' },
  { op: 'starts_with', label: '开头是', arity: 1, placeholder: '前缀' },
  { op: 'ends_with', label: '结尾是', arity: 1, placeholder: '后缀' },
  { op: 'gt', label: '大于 (>)', arity: 1, placeholder: '比较值' },
  { op: 'gte', label: '大于等于 (>=)', arity: 1, placeholder: '比较值' },
  { op: 'lt', label: '小于 (<)', arity: 1, placeholder: '比较值' },
  { op: 'lte', label: '小于等于 (<=)', arity: 1, placeholder: '比较值' },
  { op: 'in', label: '在列表中 (IN)', arity: 1, placeholder: '逗号分隔，如: a, b, c' },
  { op: 'between', label: '介于 (BETWEEN)', arity: 2, placeholder: '起始值' },
  { op: 'is_null', label: '是 NULL', arity: 0 },
  { op: 'is_not_null', label: '不是 NULL', arity: 0 },
  { op: 'is_empty', label: '是空字符串', arity: 0 },
  { op: 'is_not_empty', label: '不是空字符串', arity: 0 },
];

export function getOperatorMeta(op: FilterOperator): OperatorMeta {
  return FILTER_OPERATORS.find((item) => item.op === op) ?? FILTER_OPERATORS[0];
}

export function createFilterRule(defaultColumn = '', op: FilterOperator = 'contains', value = ''): FilterRule {
  return {
    id: `flt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    enabled: true,
    logic: 'AND',
    column: defaultColumn,
    op,
    value,
    value2: '',
  };
}

export function quoteFilterIdent(dbType: DbType, name: string): string {
  if (dbType === 'mysql' || dbType === 'clickhouse' || dbType === 'sqlite') {
    return `\`${name.replace(/`/g, '``')}\``;
  }
  if (dbType === 'sqlserver') {
    return `[${name.replace(/\]/g, ']]')}]`;
  }
  return `"${name.replace(/"/g, '""')}"`;
}

export function isNumericColumnType(dataType: string): boolean {
  const t = dataType.trim().toLowerCase().replace(/^nullable\((.*)\)$/, '$1');
  return /^(tinyint|smallint|mediumint|int|integer|bigint|decimal|numeric|float|double|real|uint\d*|int\d*|float\d*|number|money)\b/.test(t);
}

function escapeSqlString(s: string): string {
  return s.replace(/'/g, "''");
}

function formatScalarLiteral(raw: string, isNumeric: boolean): string {
  const trimmed = raw.trim();
  if (isNumeric && /^-?\d+(\.\d+)?$/.test(trimmed)) {
    return trimmed;
  }
  return `'${escapeSqlString(raw)}'`;
}

function escapeLikeValue(s: string): string {
  return escapeSqlString(s);
}

export function buildSingleConditionSql(
  rule: FilterRule,
  columns: ColumnMeta[],
  dbType: DbType,
): string {
  if (!rule.enabled || !rule.column) return '';
  const colMeta = columns.find((c) => c.name === rule.column);
  const colSql = quoteFilterIdent(dbType, rule.column);
  const isNum = colMeta ? isNumericColumnType(colMeta.dataType) : false;

  switch (rule.op) {
    case 'is_null':
      return `${colSql} IS NULL`;
    case 'is_not_null':
      return `${colSql} IS NOT NULL`;
    case 'is_empty':
      return `${colSql} = ''`;
    case 'is_not_empty':
      return `${colSql} <> ''`;
    case 'eq':
      if (!rule.value.trim()) return '';
      return `${colSql} = ${formatScalarLiteral(rule.value, isNum)}`;
    case 'ne':
      if (!rule.value.trim()) return '';
      return `${colSql} <> ${formatScalarLiteral(rule.value, isNum)}`;
    case 'gt':
      if (!rule.value.trim()) return '';
      return `${colSql} > ${formatScalarLiteral(rule.value, isNum)}`;
    case 'gte':
      if (!rule.value.trim()) return '';
      return `${colSql} >= ${formatScalarLiteral(rule.value, isNum)}`;
    case 'lt':
      if (!rule.value.trim()) return '';
      return `${colSql} < ${formatScalarLiteral(rule.value, isNum)}`;
    case 'lte':
      if (!rule.value.trim()) return '';
      return `${colSql} <= ${formatScalarLiteral(rule.value, isNum)}`;
    case 'contains':
      if (!rule.value) return '';
      return `${colSql} LIKE '%${escapeLikeValue(rule.value)}%'`;
    case 'not_contains':
      if (!rule.value) return '';
      return `${colSql} NOT LIKE '%${escapeLikeValue(rule.value)}%'`;
    case 'starts_with':
      if (!rule.value) return '';
      return `${colSql} LIKE '${escapeLikeValue(rule.value)}%'`;
    case 'ends_with':
      if (!rule.value) return '';
      return `${colSql} LIKE '%${escapeLikeValue(rule.value)}'`;
    case 'in': {
      const parts = rule.value
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length === 0) return '';
      return `${colSql} IN (${parts.map((p) => formatScalarLiteral(p, isNum)).join(', ')})`;
    }
    case 'between': {
      if (!rule.value.trim() || !rule.value2.trim()) return '';
      return `${colSql} BETWEEN ${formatScalarLiteral(rule.value, isNum)} AND ${formatScalarLiteral(rule.value2, isNum)}`;
    }
  }
}

export function buildFilterWhereSql(
  rules: FilterRule[],
  columns: ColumnMeta[],
  dbType: DbType,
): string {
  const parts: string[] = [];
  for (const rule of rules) {
    const expr = buildSingleConditionSql(rule, columns, dbType);
    if (!expr) continue;
    if (parts.length === 0) {
      parts.push(expr);
    } else {
      parts.push(`${rule.logic} ${expr}`);
    }
  }
  return parts.join(' ');
}

export function countActiveFilterRules(
  rules: FilterRule[],
  columns: ColumnMeta[],
  dbType: DbType,
): number {
  return rules.filter((r) => Boolean(buildSingleConditionSql(r, columns, dbType))).length;
}
