import { dump as dumpYaml, load as loadYaml } from 'js-yaml';
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';

// ---------- 1. Line Diff (LCS) ----------

export interface DiffLine {
  kind: 'equal' | 'add' | 'del';
  text: string;
  leftNo: number | null;
  rightNo: number | null;
}

export function computeLineDiff(leftRaw: string, rightRaw: string, ignoreWhitespace = false): DiffLine[] {
  const a = leftRaw.replace(/\r\n/g, '\n').split('\n');
  const b = rightRaw.replace(/\r\n/g, '\n').split('\n');
  const norm = (s: string) => (ignoreWhitespace ? s.trim().replace(/\s+/g, ' ') : s);
  const m = a.length;
  const n = b.length;

  // Guard against huge inputs causing O(m*n) memory blowups
  if (m * n > 400_000) {
    const out: DiffLine[] = [];
    const maxLen = Math.max(m, n);
    for (let i = 0; i < maxLen; i++) {
      if (i < m && i < n && norm(a[i]) === norm(b[i])) {
        out.push({ kind: 'equal', text: a[i], leftNo: i + 1, rightNo: i + 1 });
      } else {
        if (i < m) out.push({ kind: 'del', text: a[i], leftNo: i + 1, rightNo: null });
        if (i < n) out.push({ kind: 'add', text: b[i], leftNo: null, rightNo: i + 1 });
      }
    }
    return out;
  }

  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    const ai = norm(a[i]);
    for (let j = n - 1; j >= 0; j--) {
      if (ai === norm(b[j])) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (norm(a[i]) === norm(b[j])) {
      out.push({ kind: 'equal', text: a[i], leftNo: i + 1, rightNo: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: 'del', text: a[i], leftNo: i + 1, rightNo: null });
      i++;
    } else {
      out.push({ kind: 'add', text: b[j], leftNo: null, rightNo: j + 1 });
      j++;
    }
  }
  while (i < m) {
    out.push({ kind: 'del', text: a[i], leftNo: i + 1, rightNo: null });
    i++;
  }
  while (j < n) {
    out.push({ kind: 'add', text: b[j], leftNo: null, rightNo: j + 1 });
    j++;
  }
  return out;
}

// ---------- 2. Cron Expression Parser (5-field & 6-field) ----------

function expandCronField(field: string, min: number, max: number): Set<number> {
  const result = new Set<number>();
  for (const rawPart of field.split(',')) {
    const part = rawPart.trim();
    if (!part || part === '?') {
      for (let i = min; i <= max; i++) result.add(i);
      continue;
    }
    const [rangeStr, stepStr] = part.split('/');
    const step = stepStr ? Number.parseInt(stepStr, 10) : 1;
    if (!Number.isFinite(step) || step <= 0) {
      throw new Error(`无效的 Cron 步长: ${part}`);
    }
    let start = min;
    let end = max;
    if (rangeStr !== '*') {
      if (rangeStr.includes('-')) {
        const [a, b] = rangeStr.split('-').map((x) => Number.parseInt(x, 10));
        if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error(`无效范围: ${part}`);
        start = Math.max(min, a);
        end = Math.min(max, b);
      } else {
        const single = Number.parseInt(rangeStr, 10);
        if (!Number.isFinite(single)) throw new Error(`无效取值: ${part}`);
        start = single;
        end = stepStr ? max : single;
      }
    }
    for (let v = start; v <= end; v += step) {
      if (v >= min && v <= max) result.add(v);
    }
  }
  if (result.size === 0) {
    throw new Error(`字段 ${field} 未匹配到有效值`);
  }
  return result;
}

export function parseCronSchedule(expr: string, count = 10, fromDate = new Date()): {
  isSixField: boolean;
  summary: string;
  nextRuns: Date[];
} {
  const parts = expr.trim().split(/\s+/).filter(Boolean);
  if (parts.length !== 5 && parts.length !== 6) {
    throw new Error('Cron 表达式需为 5 段（分 时 日 月 周）或 6 段（秒 分 时 日 月 周）');
  }
  const isSix = parts.length === 6;
  const [secF, minF, hourF, domF, monF, dowF] = isSix ? parts : ['0', ...parts];
  const secs = expandCronField(secF, 0, 59);
  const mins = expandCronField(minF, 0, 59);
  const hours = expandCronField(hourF, 0, 23);
  const doms = expandCronField(domF, 1, 31);
  const mons = expandCronField(monF, 1, 12);
  const dows = expandCronField(dowF.replace(/\b7\b/g, '0'), 0, 6);

  const summary = `秒[${secF}] 分[${minF}] 时[${hourF}] 日[${domF}] 月[${monF}] 周[${dowF}]`;
  const runs: Date[] = [];
  const cur = new Date(fromDate.getTime());
  cur.setMilliseconds(0);
  cur.setSeconds(cur.getSeconds() + 1);

  const maxSteps = 525_600 * 2; // safeguard
  for (let steps = 0; steps < maxSteps && runs.length < count; steps++) {
    if (!mons.has(cur.getMonth() + 1)) {
      cur.setMonth(cur.getMonth() + 1, 1);
      cur.setHours(0, 0, 0, 0);
      continue;
    }
    if (!doms.has(cur.getDate()) || !dows.has(cur.getDay())) {
      cur.setDate(cur.getDate() + 1);
      cur.setHours(0, 0, 0, 0);
      continue;
    }
    if (!hours.has(cur.getHours())) {
      cur.setHours(cur.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (!mins.has(cur.getMinutes())) {
      cur.setMinutes(cur.getMinutes() + 1, 0, 0);
      continue;
    }
    if (!secs.has(cur.getSeconds())) {
      cur.setSeconds(cur.getSeconds() + 1, 0);
      continue;
    }
    runs.push(new Date(cur.getTime()));
    cur.setSeconds(cur.getSeconds() + 1, 0);
  }
  return { isSixField: isSix, summary, nextRuns: runs };
}

// ---------- 3. YAML <-> JSON <-> TOML <-> Properties ----------

export type DataFormat = 'json' | 'yaml' | 'toml' | 'properties';

function parseProperties(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#') || t.startsWith('!')) continue;
    const eq = t.indexOf('=');
    const col = t.indexOf(':');
    let idx = -1;
    if (eq >= 0 && col >= 0) idx = Math.min(eq, col);
    else idx = eq >= 0 ? eq : col;
    if (idx > 0) {
      out[t.slice(0, idx).trim()] = t.slice(idx + 1).trim();
    }
  }
  return out;
}

function flattenToProperties(obj: unknown, prefix = '', out: string[] = []): string[] {
  if (obj === null || typeof obj !== 'object') {
    if (prefix) out.push(`${prefix}=${String(obj ?? '')}`);
    return out;
  }
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => flattenToProperties(item, prefix ? `${prefix}[${idx}]` : `[${idx}]`, out));
    return out;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    flattenToProperties(v, prefix ? `${prefix}.${k}` : k, out);
  }
  return out;
}

export function convertStructuredData(text: string, from: DataFormat, to: DataFormat): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  let obj: unknown;
  if (from === 'json') obj = JSON.parse(trimmed);
  else if (from === 'yaml') obj = loadYaml(trimmed);
  else if (from === 'toml') obj = parseToml(trimmed);
  else obj = parseProperties(trimmed);

  if (to === 'json') return JSON.stringify(obj, null, 2);
  if (to === 'yaml') return dumpYaml(obj, { lineWidth: 120, noRefs: true });
  if (to === 'toml') {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error('TOML 顶层必须是对象/键值对');
    }
    return stringifyToml(obj as Record<string, unknown>);
  }
  return flattenToProperties(obj).join('\n');
}

// ---------- 4. IPv4 / CIDR Subnet Calculator ----------

export interface CidrInfo {
  ip: string;
  prefix: number;
  mask: string;
  wildcard: string;
  network: string;
  broadcast: string;
  firstHost: string;
  lastHost: string;
  totalIps: number;
  usableHosts: number;
  scope: string;
  binaryMask: string;
}

function ipToInt(ip: string): number {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) throw new Error('IPv4 地址格式无效');
  let num = 0;
  for (const p of parts) {
    const v = Number.parseInt(p, 10);
    if (!Number.isFinite(v) || v < 0 || v > 255 || String(v) !== p.trim()) {
      throw new Error(`无效的 IPv4 段: ${p}`);
    }
    num = ((num << 8) | v) >>> 0;
  }
  return num >>> 0;
}

function intToIp(num: number): string {
  return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255].join('.');
}

export function calcIpv4Cidr(input: string): CidrInfo {
  const [ipPart, prefixPart] = input.trim().split('/');
  const prefix = prefixPart === undefined ? 24 : Number.parseInt(prefixPart, 10);
  if (!Number.isFinite(prefix) || prefix < 0 || prefix > 32) {
    throw new Error('前缀长度必须在 0 ~ 32 之间');
  }
  const ipNum = ipToInt(ipPart);
  const maskNum = prefix === 0 ? 0 : ((0xffffffff << (32 - prefix)) >>> 0);
  const wildNum = (~maskNum) >>> 0;
  const netNum = (ipNum & maskNum) >>> 0;
  const bcastNum = (netNum | wildNum) >>> 0;
  const totalIps = Math.pow(2, 32 - prefix);
  const usableHosts = prefix === 32 ? 1 : prefix === 31 ? 2 : Math.max(0, totalIps - 2);
  const firstHost = prefix >= 31 ? netNum : (netNum + 1) >>> 0;
  const lastHost = prefix >= 31 ? bcastNum : (bcastNum - 1) >>> 0;

  const o1 = (ipNum >>> 24) & 255;
  const o2 = (ipNum >>> 16) & 255;
  let scope = '公网地址';
  if (o1 === 10 || (o1 === 172 && o2 >= 16 && o2 <= 31) || (o1 === 192 && o2 === 168)) {
    scope = '私网地址 (RFC 1918)';
  } else if (o1 === 127) {
    scope = '回环地址 (Loopback)';
  } else if (o1 === 169 && o2 === 254) {
    scope = '链路本地 (Link-Local)';
  }

  return {
    ip: intToIp(ipNum),
    prefix,
    mask: intToIp(maskNum),
    wildcard: intToIp(wildNum),
    network: intToIp(netNum),
    broadcast: intToIp(bcastNum),
    firstHost: intToIp(firstHost),
    lastHost: intToIp(lastHost),
    totalIps,
    usableHosts,
    scope,
    binaryMask: maskNum.toString(2).padStart(32, '0').replace(/(.{8})(?=.)/g, '$1.'),
  };
}

// ---------- 5. MD5 (pure JS RFC 1321) + Strong Password ----------

export function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const n = bytes.length;
  const paddedLen = (((n + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[n] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, (n * 8) >>> 0, true);
  dv.setUint32(paddedLen - 4, Math.floor((n * 8) / 0x100000000), true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);

  for (let off = 0; off < paddedLen; off += 64) {
    const M = Array.from({ length: 16 }, (_, j) => dv.getUint32(off + j * 4, true));
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F = 0, g = 0;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = (B + ((F << s[i]) | (F >>> (32 - s[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }
  const toHexLE = (x: number) =>
    [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  return `${toHexLE(a0)}${toHexLE(b0)}${toHexLE(c0)}${toHexLE(d0)}`;
}

export function generateStrongPassword(
  length: number,
  opts: { upper: boolean; lower: boolean; digits: boolean; symbols: boolean },
): { password: string; entropyBits: number } {
  let charset = '';
  if (opts.lower) charset += 'abcdefghijkmnopqrstuvwxyz';
  if (opts.upper) charset += 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  if (opts.digits) charset += '23456789';
  if (opts.symbols) charset += '!@#$%^&*()-_=+[]{}';
  if (!charset) charset = 'abcdefghijkmnopqrstuvwxyz23456789';
  const len = Math.max(6, Math.min(128, length));
  const rnd = new Uint32Array(len);
  crypto.getRandomValues(rnd);
  let password = '';
  for (let i = 0; i < len; i++) {
    password += charset[rnd[i] % charset.length];
  }
  return {
    password,
    entropyBits: Math.round(len * Math.log2(charset.length)),
  };
}

// ---------- 6. JSON -> TS / Java / Go / Rust Codegen ----------

function toPascal(s: string): string {
  return s
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join('') || 'Item';
}

function toCamel(s: string): string {
  const p = toPascal(s);
  return p[0].toLowerCase() + p.slice(1);
}

export function jsonToTypedCode(
  jsonText: string,
  lang: 'ts' | 'java' | 'go' | 'rust',
  rootName = 'Root',
): string {
  const parsed: unknown = JSON.parse(jsonText);
  const sample = Array.isArray(parsed) ? parsed[0] ?? {} : parsed;
  if (!sample || typeof sample !== 'object' || Array.isArray(sample)) {
    throw new Error('顶层需为 JSON 对象或对象数组');
  }
  const defs: string[] = [];

  const infer = (val: unknown, name: string): string => {
    if (val === null) return lang === 'ts' ? 'unknown | null' : lang === 'rust' ? 'Option<serde_json::Value>' : lang === 'go' ? 'any' : 'Object';
    if (typeof val === 'string') return lang === 'ts' ? 'string' : lang === 'rust' ? 'String' : lang === 'go' ? 'string' : 'String';
    if (typeof val === 'boolean') return lang === 'ts' ? 'boolean' : lang === 'rust' ? 'bool' : lang === 'go' ? 'bool' : 'Boolean';
    if (typeof val === 'number') {
      const isInt = Number.isInteger(val);
      if (lang === 'ts') return 'number';
      if (lang === 'rust') return isInt ? 'i64' : 'f64';
      if (lang === 'go') return isInt ? 'int64' : 'float64';
      return isInt ? 'Long' : 'Double';
    }
    if (Array.isArray(val)) {
      const itemType = val.length > 0 ? infer(val[0], `${name}Item`) : lang === 'ts' ? 'unknown' : lang === 'rust' ? 'serde_json::Value' : lang === 'go' ? 'any' : 'Object';
      if (lang === 'ts') return `${itemType}[]`;
      if (lang === 'rust') return `Vec<${itemType}>`;
      if (lang === 'go') return `[]${itemType}`;
      return `List<${itemType}>`;
    }
    const subName = toPascal(name);
    emit(val as Record<string, unknown>, subName);
    return subName;
  };

  const emit = (obj: Record<string, unknown>, typeName: string) => {
    const entries = Object.entries(obj);
    if (lang === 'ts') {
      defs.push(`export interface ${typeName} {\n${entries.map(([k, v]) => `  ${k}: ${infer(v, k)};`).join('\n')}\n}`);
    } else if (lang === 'java') {
      defs.push(`public class ${typeName} {\n${entries.map(([k, v]) => `    private ${infer(v, k)} ${toCamel(k)};`).join('\n')}\n}`);
    } else if (lang === 'go') {
      defs.push(`type ${typeName} struct {\n${entries.map(([k, v]) => `\t${toPascal(k)} ${infer(v, k)} \`json:"${k}"\``).join('\n')}\n}`);
    } else {
      defs.push(`#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct ${typeName} {\n${entries.map(([k, v]) => `    #[serde(rename = "${k}")]\n    pub ${k.replace(/[^a-zA-Z0-9_]/g, '_')}: ${infer(v, k)},`).join('\n')}\n}`);
    }
  };

  emit(sample as Record<string, unknown>, toPascal(rootName));
  return defs.reverse().join('\n\n');
}

// ---------- 7. Env Variable Interpolation ----------

export function interpolateEnvVars(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{\s*([^}\s]+)\s*\}\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match,
  );
}
