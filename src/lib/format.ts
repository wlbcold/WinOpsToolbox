export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : decimals)} ${sizes[i]}`;
}

export function formatSpeed(bytesPerSec: number): string {
  return `${formatBytes(bytesPerSec, 1)}/s`;
}

export function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 分钟';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分钟`;
  return `${m} 分钟`;
}

export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '0.0%';
  return `${Math.max(0, Math.min(100, value)).toFixed(1)}%`;
}

export function formatTimeShort(iso: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}

export function cellToString(val: string | number | boolean | null): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  return String(val);
}

export function exportRowsAsCsv(columns: string[], rows: (string | number | boolean | null)[][]): string {
  const esc = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const head = columns.map(esc).join(',');
  const body = rows.map((r) => r.map((c) => esc(c === null ? '' : String(c))).join(','));
  return [head, ...body].join('\n');
}

export function exportRowsAsTsv(columns: string[], rows: (string | number | boolean | null)[][]): string {
  const head = columns.join('\t');
  const body = rows.map((r) => r.map((c) => (c === null ? '' : String(c).replace(/[\t\r\n]/g, ' '))).join('\t'));
  return [head, ...body].join('\n');
}

export function exportRowsAsJson(columns: string[], rows: (string | number | boolean | null)[][]): string {
  const objs = rows.map((r) => {
    const o: Record<string, string | number | boolean | null> = {};
    columns.forEach((col, i) => {
      o[col] = r[i] ?? null;
    });
    return o;
  });
  return JSON.stringify(objs, null, 2);
}

export function exportRowsAsInsertSql(
  tableName: string,
  columns: string[],
  rows: (string | number | boolean | null)[][],
): string {
  const tbl = tableName || 'table_name';
  const colList = columns.map((c) => `\`${c}\``).join(', ');
  return rows
    .map((r) => {
      const vals = r
        .map((v) => {
          if (v === null) return 'NULL';
          if (typeof v === 'number') return String(v);
          if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
          return `'${String(v).replace(/'/g, "''")}'`;
        })
        .join(', ');
      return `INSERT INTO ${tbl} (${colList}) VALUES (${vals});`;
    })
    .join('\n');
}

export function exportRowsAsMarkdown(columns: string[], rows: (string | number | boolean | null)[][]): string {
  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const header = `| ${columns.map(esc).join(' | ')} |`;
  const sep = `| ${columns.map(() => '---').join(' | ')} |`;
  const body = rows.map((r) => `| ${r.map((c) => esc(cellToString(c))).join(' | ')} |`);
  return [header, sep, ...body].join('\n');
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  }
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
