/** UTF-8 safe Base64 encode (handles Chinese & Emoji cleanly). */
export function utf8ToBase64(text: string, urlSafe = false): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(binary);
  if (!urlSafe) return b64;
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** UTF-8 safe Base64 decode (accepts standard and URL-safe Base64). */
export function base64ToUtf8(input: string): string {
  const clean = input.trim().replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean.padEnd(Math.ceil(clean.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export interface DecodedJwt {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signature: string;
  isExpired: boolean | null;
  expIso: string | null;
  iatIso: string | null;
  nbfIso: string | null;
}

export function decodeJwtLocal(token: string): DecodedJwt {
  const trimmed = token.trim().replace(/^Bearer\s+/i, '');
  const parts = trimmed.split('.');
  if (parts.length !== 3) {
    throw new Error('JWT 格式无效：必须包含由点号分隔的 3 段（header.payload.signature）');
  }
  const header = JSON.parse(base64ToUtf8(parts[0])) as Record<string, unknown>;
  const payload = JSON.parse(base64ToUtf8(parts[1])) as Record<string, unknown>;
  const toIso = (val: unknown) =>
    typeof val === 'number' && Number.isFinite(val) ? new Date(val * 1000).toLocaleString('zh-CN', { hour12: false }) : null;
  const exp = typeof payload.exp === 'number' ? payload.exp : null;
  return {
    header,
    payload,
    signature: parts[2],
    isExpired: exp !== null ? exp * 1000 < Date.now() : null,
    expIso: toIso(payload.exp),
    iatIso: toIso(payload.iat),
    nbfIso: toIso(payload.nbf),
  };
}

export function parseQueryParams(rawUrl: string): [string, string][] {
  const qIdx = rawUrl.indexOf('?');
  const search = qIdx >= 0 ? rawUrl.slice(qIdx + 1).split('#')[0] : rawUrl;
  const params = new URLSearchParams(search);
  return Array.from(params.entries());
}

export function splitUrlAndParams(rawUrl: string): {
  baseUrl: string;
  params: [string, string][];
  hash: string;
} {
  const hashIdx = rawUrl.indexOf('#');
  const hash = hashIdx >= 0 ? rawUrl.slice(hashIdx) : '';
  const withoutHash = hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
  const qIdx = withoutHash.indexOf('?');
  if (qIdx < 0) {
    return { baseUrl: withoutHash, params: [], hash };
  }
  const baseUrl = withoutHash.slice(0, qIdx);
  const search = withoutHash.slice(qIdx + 1);
  if (!search) {
    return { baseUrl, params: [], hash };
  }
  const params: [string, string][] = [];
  for (const part of search.split('&')) {
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    const rawKey = eqIdx >= 0 ? part.slice(0, eqIdx) : part;
    const rawVal = eqIdx >= 0 ? part.slice(eqIdx + 1) : '';
    const safeDecode = (s: string) => {
      try {
        return decodeURIComponent(s.replace(/\+/g, ' '));
      } catch {
        return s;
      }
    };
    params.push([safeDecode(rawKey), safeDecode(rawVal)]);
  }
  return { baseUrl, params, hash };
}

export function composeUrlWithParams(
  baseUrl: string,
  params: { enabled: boolean; key: string; value: string }[],
  hash = '',
): string {
  const active = params.filter((p) => p.enabled && p.key.trim() !== '');
  if (active.length === 0) return `${baseUrl}${hash}`;
  const qs = new URLSearchParams();
  for (const p of active) {
    qs.append(p.key.trim(), p.value);
  }
  return `${baseUrl}?${qs.toString()}${hash}`;
}

export interface ParsedCurlRequest {
  method: string;
  url: string;
  baseUrl: string;
  params: [string, string][];
  hash: string;
  headers: [string, string][];
  authType: 'none' | 'bearer' | 'basic';
  authToken: string;
  authUser: string;
  authPass: string;
  body: string;
}

export function isLikelyCurl(raw: string): boolean {
  return /^\s*curl(\.exe)?(\s|$)/i.test(raw);
}

function tokenizeCurl(raw: string): string[] {
  // Normalize bash (\), Windows CMD (^), and PowerShell (`) line continuations.
  let normalized = raw.trim();
  const isCmdStyle = /\^\s*\r?\n/.test(normalized) || /\^"/.test(normalized);
  normalized = normalized
    .replace(/\\\r?\n\s*/g, ' ')
    .replace(/\^\r?\n\s*/g, ' ')
    .replace(/`\r?\n\s*/g, ' ');

  if (isCmdStyle) {
    // Windows CMD escapes like ^", ^&, ^%, ^|, ^<, ^>, ^\
    normalized = normalized.replace(/\^([\\"%&|<>^{}()!])/g, '$1');
  }

  const tokens: string[] = [];
  let buf = '';
  let hasToken = false;
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i];
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(buf);
        buf = '';
        hasToken = false;
      }
      i++;
      continue;
    }

    // ANSI-C quoting: $'...'
    if (ch === '$' && normalized[i + 1] === "'") {
      hasToken = true;
      i += 2;
      while (i < normalized.length && normalized[i] !== "'") {
        if (normalized[i] === '\\' && i + 1 < normalized.length) {
          const next = normalized[i + 1];
          if (next === 'n') buf += '\n';
          else if (next === 'r') buf += '\r';
          else if (next === 't') buf += '\t';
          else buf += next;
          i += 2;
        } else {
          buf += normalized[i++];
        }
      }
      i++;
      continue;
    }

    if (ch === "'") {
      hasToken = true;
      i++;
      while (i < normalized.length && normalized[i] !== "'") {
        buf += normalized[i++];
      }
      i++;
      continue;
    }

    if (ch === '"') {
      hasToken = true;
      i++;
      while (i < normalized.length && normalized[i] !== '"') {
        if ((normalized[i] === '\\' || (normalized[i] === '`' && !isCmdStyle)) && i + 1 < normalized.length) {
          const next = normalized[i + 1];
          if (next === '"' || next === '\\' || next === '$' || next === '`') {
            buf += next;
            i += 2;
            continue;
          }
          if (next === 'n') {
            buf += '\n';
            i += 2;
            continue;
          }
          if (next === 't') {
            buf += '\t';
            i += 2;
            continue;
          }
          if (next === 'r') {
            buf += '\r';
            i += 2;
            continue;
          }
        }
        buf += normalized[i++];
      }
      i++;
      continue;
    }

    if (ch === '\\' && i + 1 < normalized.length) {
      hasToken = true;
      buf += normalized[i + 1];
      i += 2;
      continue;
    }

    hasToken = true;
    buf += ch;
    i++;
  }

  if (hasToken) {
    tokens.push(buf);
  }
  return tokens;
}

const CURL_IGNORED_VALUE_FLAGS = new Set([
  '--connect-timeout',
  '-m',
  '--max-time',
  '--retry',
  '--retry-delay',
  '--retry-max-time',
  '-o',
  '--output',
  '-x',
  '--proxy',
  '-U',
  '--proxy-user',
  '-w',
  '--write-out',
  '--cacert',
  '--capath',
  '--cert',
  '--key',
  '--pass',
  '--resolve',
  '--connect-to',
  '--interface',
  '-c',
  '--cookie-jar',
  '-D',
  '--dump-header',
  '--limit-rate',
  '--max-redirs',
  '--ciphers',
  '--tls-max',
  '--proto',
  '-F',
  '--form',
  '-T',
  '--upload-file',
  '--oauth2-bearer',
]);

export function parseCurlCommand(raw: string): ParsedCurlRequest {
  const tokens = tokenizeCurl(raw);
  if (tokens.length === 0 || !/^curl(\.exe)?$/i.test(tokens[0])) {
    throw new Error('未检测到有效的 curl 命令（需以 curl 或 curl.exe 开头）');
  }

  let explicitMethod = '';
  let rawUrl = '';
  let forceGet = false;
  let forceHead = false;
  let isJsonFlag = false;
  const headers: [string, string][] = [];
  const dataParts: string[] = [];
  let authType: 'none' | 'bearer' | 'basic' = 'none';
  let authToken = '';
  let authUser = '';
  let authPass = '';

  const pushHeader = (line: string) => {
    const colon = line.indexOf(':');
    if (colon <= 0) return;
    const key = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (!key) return;
    if (key.toLowerCase() === 'authorization') {
      const bearerMatch = value.match(/^Bearer\s+(.+)$/i);
      const basicMatch = value.match(/^Basic\s+(.+)$/i);
      if (bearerMatch) {
        authType = 'bearer';
        authToken = bearerMatch[1].trim();
        return;
      }
      if (basicMatch) {
        try {
          const decoded = base64ToUtf8(basicMatch[1].trim());
          const sep = decoded.indexOf(':');
          if (sep >= 0) {
            authType = 'basic';
            authUser = decoded.slice(0, sep);
            authPass = decoded.slice(sep + 1);
            return;
          }
        } catch {
          // Fallback to keeping raw Authorization header
        }
      }
    }
    const existingIdx = headers.findIndex(([k]) => k.toLowerCase() === key.toLowerCase());
    if (existingIdx >= 0) {
      headers[existingIdx] = [key, value];
    } else {
      headers.push([key, value]);
    }
  };

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === '--') {
      if (tokens[i + 1]) rawUrl = tokens[i + 1];
      break;
    }

    // Handle --flag=value syntax
    const eqIdx = tok.startsWith('--') ? tok.indexOf('=') : -1;
    const flag = eqIdx > 0 ? tok.slice(0, eqIdx) : tok;
    const takeValue = () => (eqIdx > 0 ? tok.slice(eqIdx + 1) : (tokens[++i] ?? ''));

    if (flag === '-X' || flag === '--request') {
      explicitMethod = takeValue().toUpperCase();
    } else if (/^-X[A-Za-z]+$/.test(tok)) {
      explicitMethod = tok.slice(2).toUpperCase();
    } else if (flag === '-H' || flag === '--header') {
      pushHeader(takeValue());
    } else if (flag === '--url') {
      rawUrl = takeValue();
    } else if (
      flag === '-d' ||
      flag === '--data' ||
      flag === '--data-raw' ||
      flag === '--data-binary' ||
      flag === '--data-ascii' ||
      flag === '--data-urlencode'
    ) {
      dataParts.push(takeValue());
    } else if (flag === '--json') {
      isJsonFlag = true;
      dataParts.push(takeValue());
    } else if (flag === '-u' || flag === '--user') {
      const creds = takeValue();
      const sep = creds.indexOf(':');
      authType = 'basic';
      if (sep >= 0) {
        authUser = creds.slice(0, sep);
        authPass = creds.slice(sep + 1);
      } else {
        authUser = creds;
        authPass = '';
      }
    } else if (flag === '-b' || flag === '--cookie') {
      pushHeader(`Cookie: ${takeValue()}`);
    } else if (flag === '-A' || flag === '--user-agent') {
      pushHeader(`User-Agent: ${takeValue()}`);
    } else if (flag === '-e' || flag === '--referer') {
      pushHeader(`Referer: ${takeValue()}`);
    } else if (flag === '--oauth2-bearer') {
      authType = 'bearer';
      authToken = takeValue().trim();
    } else if (flag === '-G' || flag === '--get') {
      forceGet = true;
    } else if (flag === '-I' || flag === '--head') {
      forceHead = true;
    } else if (CURL_IGNORED_VALUE_FLAGS.has(flag)) {
      if (eqIdx < 0) i++;
    } else if (tok.startsWith('-')) {
      // Check combined short flags like -sSLG or -XPOST handled above
      if (!tok.startsWith('--')) {
        if (tok.includes('I')) forceHead = true;
        if (tok.includes('G')) forceGet = true;
      }
    } else if (!rawUrl) {
      rawUrl = tok;
    }
  }

  if (!rawUrl.trim()) {
    throw new Error('未在 cURL 命令中找到请求 URL');
  }

  let normalizedUrl = rawUrl.trim();
  if (!/^https?:\/\//i.test(normalizedUrl)) {
    normalizedUrl = `http://${normalizedUrl}`;
  }

  let body = '';
  if (forceGet && dataParts.length > 0) {
    const { baseUrl, params, hash } = splitUrlAndParams(normalizedUrl);
    for (const part of dataParts) {
      for (const [k, v] of parseQueryParams(`?${part}`)) {
        params.push([k, v]);
      }
    }
    normalizedUrl = composeUrlWithParams(
      baseUrl,
      params.map(([key, value]) => ({ enabled: true, key, value })),
      hash,
    );
  } else if (dataParts.length > 0) {
    body = dataParts.length === 1 ? dataParts[0] : dataParts.join('&');
    try {
      body = JSON.stringify(JSON.parse(body), null, 2);
    } catch {
      // Keep raw body text
    }
  }

  if (isJsonFlag) {
    if (!headers.some(([k]) => k.toLowerCase() === 'content-type')) {
      headers.push(['Content-Type', 'application/json']);
    }
    if (!headers.some(([k]) => k.toLowerCase() === 'accept')) {
      headers.push(['Accept', 'application/json']);
    }
  } else if (body && !headers.some(([k]) => k.toLowerCase() === 'content-type')) {
    const trimmedBody = body.trim();
    if (trimmedBody.startsWith('{') || trimmedBody.startsWith('[')) {
      headers.push(['Content-Type', 'application/json']);
    } else if (/^[^=\s]+=/.test(trimmedBody)) {
      headers.push(['Content-Type', 'application/x-www-form-urlencoded']);
    }
  }

  const method = explicitMethod || (forceHead ? 'HEAD' : forceGet ? 'GET' : body ? 'POST' : 'GET');
  const { baseUrl, params, hash } = splitUrlAndParams(normalizedUrl);

  return {
    method,
    url: normalizedUrl,
    baseUrl,
    params,
    hash,
    headers,
    authType,
    authToken,
    authUser,
    authPass,
    body,
  };
}

export function parseTimestampAuto(raw: string): { ms: number; unit: 's' | 'ms' } {
  const num = Number(raw.trim());
  if (!Number.isFinite(num)) {
    throw new Error('请输入有效的数字时间戳');
  }
  if (Math.abs(num) < 1e11) {
    return { ms: Math.round(num * 1000), unit: 's' };
  }
  return { ms: Math.round(num), unit: 'ms' };
}

export function generateUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function buildCurlCommand(
  method: string,
  url: string,
  headers: [string, string][],
  body?: string,
): string {
  const parts = [`curl -X ${method.toUpperCase()} "${url}"`];
  for (const [k, v] of headers) {
    if (k.trim()) parts.push(`  -H "${k.trim()}: ${v}"`);
  }
  if (body && body.trim() && method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD') {
    parts.push(`  -d '${body.replace(/'/g, "'\\''")}'`);
  }
  return parts.join(' \\\n');
}
