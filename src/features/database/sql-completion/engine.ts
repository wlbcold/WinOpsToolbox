import type { DbType, SqlCaseMode, TableMeta } from '@/lib/types';
import {
  COMMON_FUNCTIONS,
  COMMON_KEYWORDS,
  DIALECT_FUNCTIONS,
  DIALECT_KEYWORDS,
  SQL_SNIPPETS,
} from './keywords';

export type SqlClause =
  | 'SELECT'
  | 'FROM'
  | 'JOIN'
  | 'ON'
  | 'WHERE'
  | 'GROUP_BY'
  | 'ORDER_BY'
  | 'HAVING'
  | 'SET'
  | 'INTO'
  | 'VALUES'
  | 'UPDATE'
  | 'UNKNOWN';

export type SuggestionKind = 'keyword' | 'table' | 'column' | 'function' | 'snippet';

export interface SqlSuggestion {
  label: string;
  apply: string;
  kind: SuggestionKind;
  detail: string;
  boost: number;
  score: number;
  info?: string;
}

export interface TableRef {
  tableName: string;
  alias?: string;
  schemaName?: string;
}

export interface SqlContext {
  statement: string;
  beforeCursor: string;
  prefix: string;
  prefixStart: number;
  qualifier: string | null;
  clause: SqlClause;
  tableRefs: TableRef[];
}

const RESERVED_AFTER_TABLE = new Set([
  'WHERE', 'ON', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'JOIN', 'GROUP', 'ORDER',
  'HAVING', 'LIMIT', 'OFFSET', 'SET', 'VALUES', 'UNION', 'INTERSECT', 'EXCEPT',
  'USING', 'SELECT', 'FROM', 'INTO', 'AS', 'FOR', 'WINDOW', 'RETURNING', 'NATURAL',
]);

/**
 * Slices the SQL statement surrounding `cursor` while ignoring semicolons
 * inside single quotes, double quotes, backticks, or SQL comments.
 */
export function extractCurrentStatement(fullSql: string, cursor: number): { statement: string; relativeCursor: number; start: number } {
  const safeCursor = Math.max(0, Math.min(cursor, fullSql.length));
  let start = 0;
  let end = fullSql.length;

  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < fullSql.length; i++) {
    const ch = fullSql[i];
    const next = fullSql[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'" && next === "'") {
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"' && next === '"') {
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inBacktick) {
      if (ch === '`') inBacktick = false;
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '`') {
      inBacktick = true;
      continue;
    }
    if (ch === ';') {
      if (i < safeCursor) {
        start = i + 1;
      } else {
        end = i;
        break;
      }
    }
  }

  return {
    statement: fullSql.slice(start, end),
    relativeCursor: safeCursor - start,
    start,
  };
}

function stripCommentsAndStrings(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:''|[^'])*'/g, "''");
}

function unquoteIdent(raw: string): string {
  const s = raw.trim();
  if ((s.startsWith('`') && s.endsWith('`')) || (s.startsWith('"') && s.endsWith('"'))) {
    return s.slice(1, -1);
  }
  if (s.startsWith('[') && s.endsWith(']')) {
    return s.slice(1, -1);
  }
  return s;
}

export function extractTableRefs(statement: string): TableRef[] {
  const clean = stripCommentsAndStrings(statement);
  const refs: TableRef[] = [];
  const ident = `(?:[\\\`"\\[]?[A-Za-z0-9_$]+[\\\`"\\]]?)`;
  const pattern = new RegExp(
    `\\b(?:FROM|JOIN|UPDATE|INTO)\\s+(${ident}(?:\\s*\\.\\s*${ident})?)(?:\\s+(?:AS\\s+)?([A-Za-z_][A-Za-z0-9_$]*))?`,
    'gi',
  );

  let match: RegExpExecArray | null;
  while ((match = pattern.exec(clean)) !== null) {
    const rawTarget = match[1].replace(/\s*\.\s*/g, '.');
    const parts = rawTarget.split('.').map(unquoteIdent);
    const tableName = parts.length > 1 ? parts[1] : parts[0];
    const schemaName = parts.length > 1 ? parts[0] : undefined;
    const rawAlias = match[2];
    const alias =
      rawAlias && !RESERVED_AFTER_TABLE.has(rawAlias.toUpperCase())
        ? rawAlias
        : undefined;
    refs.push({ tableName, schemaName, alias });
  }

  return refs;
}

export function detectClause(beforeCursor: string): SqlClause {
  const clean = stripCommentsAndStrings(beforeCursor).toUpperCase();
  const checks: [RegExp, SqlClause][] = [
    [/\bGROUP\s+BY\b/g, 'GROUP_BY'],
    [/\bORDER\s+BY\b/g, 'ORDER_BY'],
    [/\bHAVING\b/g, 'HAVING'],
    [/\bWHERE\b/g, 'WHERE'],
    [/\bON\b/g, 'ON'],
    [/\bJOIN\b/g, 'JOIN'],
    [/\bFROM\b/g, 'FROM'],
    [/\bVALUES\b/g, 'VALUES'],
    [/\bINTO\b/g, 'INTO'],
    [/\bSET\b/g, 'SET'],
    [/\bUPDATE\b/g, 'UPDATE'],
    [/\bSELECT\b/g, 'SELECT'],
  ];

  let lastClause: SqlClause = 'UNKNOWN';
  let lastIndex = -1;

  for (const [re, clause] of checks) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(clean)) !== null) {
      if (m.index > lastIndex) {
        lastIndex = m.index;
        lastClause = clause;
      }
    }
  }

  return lastClause;
}

export function analyzeSqlContext(fullSql: string, cursor: number): SqlContext {
  const { statement, relativeCursor, start } = extractCurrentStatement(fullSql, cursor);
  const beforeCursor = statement.slice(0, relativeCursor);

  // Match optional qualifier like `u.` or `app_db.` followed by current word prefix
  const match = beforeCursor.match(/(?:([A-Za-z_][A-Za-z0-9_$]*)\s*\.\s*)?([A-Za-z0-9_$]*)$/);
  const qualifier = match?.[1] ?? null;
  const prefix = match?.[2] ?? '';
  const prefixStart = start + (relativeCursor - prefix.length);

  return {
    statement,
    beforeCursor,
    prefix,
    prefixStart,
    qualifier,
    clause: detectClause(beforeCursor),
    tableRefs: extractTableRefs(statement),
  };
}

export function applyCaseMode(text: string, caseMode: SqlCaseMode, userPrefix: string): string {
  if (caseMode === 'lower') return text.toLowerCase();
  if (caseMode === 'upper') return text.toUpperCase();
  // preserve: follow user's typed casing when non-empty
  if (!userPrefix) return text;
  const isAllLower = userPrefix === userPrefix.toLowerCase() && userPrefix !== userPrefix.toUpperCase();
  if (isAllLower) return text.toLowerCase();
  return text.toUpperCase();
}

function getAbbreviation(label: string): string {
  return label
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((part) => part[0] ?? '')
    .join('')
    .toLowerCase();
}

/**
 * Scores a candidate string against user's query prefix.
 * Returns -1 when there is no match.
 */
export function matchScore(candidate: string, query: string): number {
  if (!query) return 10;
  const cand = candidate.toLowerCase();
  const q = query.toLowerCase();

  if (cand === q) return 120;
  if (cand.startsWith(q)) {
    // Shorter exact-prefix matches rank slightly higher (e.g. "fr" -> "FROM" > "FREEZE")
    return 100 - Math.min(24, cand.length - q.length);
  }
  const abbrev = getAbbreviation(cand);
  if (abbrev === q) return 86;
  if (abbrev.startsWith(q) && q.length >= 2) return 76;

  const subIdx = cand.indexOf(q);
  if (subIdx > 0) return 58 - Math.min(20, subIdx);

  // Ordered subsequence fuzzy match (only for query length >= 2)
  if (q.length >= 2) {
    let qi = 0;
    let consecutive = 0;
    let bonus = 0;
    for (let i = 0; i < cand.length && qi < q.length; i++) {
      if (cand[i] === q[qi]) {
        qi++;
        consecutive++;
        bonus += consecutive > 1 ? 3 : 1;
      } else {
        consecutive = 0;
      }
    }
    if (qi === q.length) {
      return 30 + Math.min(18, bonus) - Math.min(12, cand.length - q.length);
    }
  }
  return -1;
}

export interface GetSuggestionsParams {
  sql: string;
  cursor: number;
  dialect: DbType;
  tables: TableMeta[];
  caseMode?: SqlCaseMode;
  explicit?: boolean;
  maxResults?: number;
}

export function getSqlSuggestions({
  sql,
  cursor,
  dialect,
  tables,
  caseMode = 'upper',
  explicit = false,
  maxResults = 50,
}: GetSuggestionsParams): { from: number; options: SqlSuggestion[] } {
  const ctx = analyzeSqlContext(sql, cursor);
  const { prefix, prefixStart, qualifier, clause, tableRefs } = ctx;

  // Do not pop up automatically on empty prefix unless after a dot or explicitly requested
  if (!prefix && !qualifier && !explicit) {
    return { from: prefixStart, options: [] };
  }

  const results: SqlSuggestion[] = [];
  const seen = new Set<string>();
  const pushUnique = (item: SqlSuggestion) => {
    const key = `${item.kind}:${item.label.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push(item);
  };

  // Build quick table lookup
  const tableByLower = new Map<string, TableMeta>();
  const tablesBySchema = new Map<string, TableMeta[]>();
  for (const t of tables) {
    tableByLower.set(t.name.toLowerCase(), t);
    const sKey = (t.schemaName || 'main').toLowerCase();
    const list = tablesBySchema.get(sKey) ?? [];
    list.push(t);
    tablesBySchema.set(sKey, list);
  }

  // Case 1: Qualified completion `alias.` or `table.` or `schema.`
  if (qualifier) {
    const qLower = qualifier.toLowerCase();
    const matchedRef = tableRefs.find(
      (r) =>
        r.alias?.toLowerCase() === qLower ||
        r.tableName.toLowerCase() === qLower,
    );
    const directTable = matchedRef
      ? tableByLower.get(matchedRef.tableName.toLowerCase())
      : tableByLower.get(qLower);

    if (directTable) {
      for (const col of directTable.columns) {
        const s = matchScore(col.name, prefix);
        if (s < 0) continue;
        const pk = col.isPrimaryKey ? ' · PK' : '';
        pushUnique({
          label: col.name,
          apply: col.name,
          kind: 'column',
          detail: `${col.dataType}${pk}`,
          info: col.comment || `${directTable.name}.${col.name}`,
          boost: 95,
          score: s + 95,
        });
      }
      return {
        from: prefixStart,
        options: results.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label)).slice(0, maxResults),
      };
    }

    const schemaTables = tablesBySchema.get(qLower);
    if (schemaTables) {
      for (const t of schemaTables) {
        const s = matchScore(t.name, prefix);
        if (s < 0) continue;
        pushUnique({
          label: t.name,
          apply: t.name,
          kind: 'table',
          detail: t.objectType === 'view' ? 'VIEW' : 'TABLE',
          info: t.comment || undefined,
          boost: 90,
          score: s + 90,
        });
      }
      return {
        from: prefixStart,
        options: results.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label)).slice(0, maxResults),
      };
    }

    return { from: prefixStart, options: [] };
  }

  // Case 2: Unqualified completion
  const wantsTable = clause === 'FROM' || clause === 'JOIN' || clause === 'UPDATE' || clause === 'INTO';
  const wantsColumn =
    clause === 'SELECT' ||
    clause === 'WHERE' ||
    clause === 'ON' ||
    clause === 'GROUP_BY' ||
    clause === 'ORDER_BY' ||
    clause === 'HAVING' ||
    clause === 'SET';

  // Referenced tables in current statement
  const refTables: TableMeta[] = [];
  const refSet = new Set<string>();
  for (const ref of tableRefs) {
    const t = tableByLower.get(ref.tableName.toLowerCase());
    if (t && !refSet.has(t.name.toLowerCase())) {
      refSet.add(t.name.toLowerCase());
      refTables.push(t);
    }
  }

  // Clause-expected follow-up keyword boosts (so e.g. `SELECT * fr` strongly prioritizes `FROM`)
  const clauseFollowBoost = (kw: string): number => {
    const u = kw.toUpperCase();
    if (clause === 'SELECT' && u === 'FROM') return 35;
    if ((clause === 'FROM' || clause === 'JOIN') && ['WHERE', 'LEFT JOIN', 'INNER JOIN', 'JOIN', 'GROUP BY', 'ORDER BY', 'LIMIT', 'ON', 'AS'].includes(u)) return 26;
    if (clause === 'WHERE' && ['AND', 'OR', 'ORDER BY', 'GROUP BY', 'LIMIT', 'IN', 'LIKE', 'BETWEEN', 'IS NULL', 'IS NOT NULL'].includes(u)) return 24;
    if (clause === 'UPDATE' && u === 'SET') return 34;
    if (clause === 'SET' && u === 'WHERE') return 32;
    if (clause === 'GROUP_BY' && ['HAVING', 'ORDER BY', 'LIMIT'].includes(u)) return 26;
    if (clause === 'ORDER_BY' && ['ASC', 'DESC', 'LIMIT', 'OFFSET'].includes(u)) return 26;
    return 18;
  };

  // Keywords
  const allKeywords = [...COMMON_KEYWORDS, ...DIALECT_KEYWORDS[dialect]];
  for (const kw of allKeywords) {
    const s = matchScore(kw, prefix);
    if (s < 0) continue;
    const formatted = applyCaseMode(kw, caseMode, prefix);
    const boost = clauseFollowBoost(kw) + (prefix && kw.toLowerCase().startsWith(prefix.toLowerCase()) ? 16 : 0);
    pushUnique({
      label: formatted,
      apply: formatted.endsWith(' ') ? formatted : `${formatted} `,
      kind: 'keyword',
      detail: '关键字',
      boost,
      score: s + boost,
    });
  }

  // Tables
  for (const t of tables) {
    const s = matchScore(t.name, prefix);
    if (s < 0) continue;
    const boost = wantsTable ? 48 : 8;
    pushUnique({
      label: t.name,
      apply: t.name,
      kind: 'table',
      detail: t.comment ? `${t.objectType === 'view' ? '视图' : '表'} · ${t.comment}` : t.objectType === 'view' ? '视图' : '表',
      info: t.rowEstimate !== null ? `约 ${t.rowEstimate} 行` : undefined,
      boost,
      score: s + boost,
    });
  }

  // Columns from referenced tables first
  const columnSources = refTables.length > 0 ? refTables : tables;
  for (const t of columnSources) {
    const isRef = refSet.has(t.name.toLowerCase());
    const boost = wantsColumn ? (isRef ? 44 : 10) : 2;
    for (const col of t.columns) {
      const s = matchScore(col.name, prefix);
      if (s < 0) continue;
      const pk = col.isPrimaryKey ? ' · PK' : '';
      pushUnique({
        label: col.name,
        apply: col.name,
        kind: 'column',
        detail: `${t.name}.${col.dataType}${pk}`,
        info: col.comment || undefined,
        boost,
        score: s + boost,
      });
    }
  }

  // Functions
  const funcs = [...COMMON_FUNCTIONS, ...DIALECT_FUNCTIONS[dialect]];
  for (const fn of funcs) {
    const s = matchScore(fn.name, prefix);
    if (s < 0) continue;
    const formatted = applyCaseMode(fn.name, caseMode, prefix);
    pushUnique({
      label: `${formatted}()`,
      apply: `${formatted}(`,
      kind: 'function',
      detail: fn.detail,
      info: fn.signature,
      boost: wantsColumn ? 16 : 6,
      score: s + (wantsColumn ? 16 : 6),
    });
  }

  // Snippets (high boost when user types exact trigger like `sel`, `lj`, `gb`)
  for (const sn of SQL_SNIPPETS) {
    const s = matchScore(sn.trigger, prefix);
    if (s < 0) continue;
    const boost = sn.trigger.toLowerCase() === prefix.toLowerCase() ? 30 : 4;
    pushUnique({
      label: `${sn.trigger} → ${sn.label}`,
      apply: sn.template,
      kind: 'snippet',
      detail: sn.detail,
      info: sn.template,
      boost,
      score: s + boost,
    });
  }

  return {
    from: prefixStart,
    options: results
      .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label))
      .slice(0, maxResults),
  };
}
