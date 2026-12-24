import { describe, expect, it } from 'vitest';
import {
  base64ToUtf8,
  buildCurlCommand,
  composeUrlWithParams,
  decodeJwtLocal,
  generateUuidV4,
  isLikelyCurl,
  parseCurlCommand,
  parseQueryParams,
  parseTimestampAuto,
  splitUrlAndParams,
  utf8ToBase64,
} from './utils';

describe('devtools utils', () => {
  it('encodes and decodes UTF-8 Base64 including Chinese text and URL-safe mode', () => {
    const raw = 'WinOps 工具箱 🚀 123';
    expect(base64ToUtf8(utf8ToBase64(raw))).toBe(raw);
    expect(base64ToUtf8(utf8ToBase64(raw, true))).toBe(raw);
  });

  it('decodes JWT header and payload locally', () => {
    const h = utf8ToBase64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), true);
    const p = utf8ToBase64(JSON.stringify({ sub: 'admin', exp: 4102444800 }), true);
    const decoded = decodeJwtLocal(`Bearer ${h}.${p}.sig123`);
    expect(decoded.header.alg).toBe('HS256');
    expect(decoded.payload.sub).toBe('admin');
    expect(decoded.isExpired).toBe(false);
  });

  it('auto-detects 10-digit seconds vs 13-digit milliseconds', () => {
    expect(parseTimestampAuto('1700000000')).toEqual({ ms: 1700000000000, unit: 's' });
    expect(parseTimestampAuto('1700000000123')).toEqual({ ms: 1700000000123, unit: 'ms' });
  });

  it('parses URL query params', () => {
    expect(parseQueryParams('https://example.com/api?a=1&name=%E5%BC%A0%E4%B8%89')).toEqual([
      ['a', '1'],
      ['name', '张三'],
    ]);
  });

  it('generates valid UUID v4 and curl command', () => {
    expect(generateUuidV4()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    const curl = buildCurlCommand('POST', 'https://api.test/v1', [['Content-Type', 'application/json']], '{"ok":true}');
    expect(curl).toContain('curl -X POST');
    expect(curl).toContain('Content-Type: application/json');
  });

  it('splits and composes URL query parameters bidirectionally', () => {
    const split = splitUrlAndParams('http://localhost:16451/healthz?id=1&tag=a%20b#top');
    expect(split).toEqual({
      baseUrl: 'http://localhost:16451/healthz',
      params: [['id', '1'], ['tag', 'a b']],
      hash: '#top',
    });
    const composed = composeUrlWithParams(
      split.baseUrl,
      [
        { enabled: true, key: 'id', value: '2' },
        { enabled: false, key: 'skip', value: 'x' },
      ],
      split.hash,
    );
    expect(composed).toBe('http://localhost:16451/healthz?id=2#top');
  });

  it('detects and parses bash curl commands with Bearer auth and JSON body', () => {
    const cmd = `curl -sS -X POST 'https://api.example.com/v1/items?id=1&env=dev' \\
      -H 'Authorization: Bearer tok_abc123' \\
      -H 'Content-Type: application/json' \\
      --data-raw '{"name":"winops","count":2}'`;
    expect(isLikelyCurl(cmd)).toBe(true);
    const parsed = parseCurlCommand(cmd);
    expect(parsed.method).toBe('POST');
    expect(parsed.baseUrl).toBe('https://api.example.com/v1/items');
    expect(parsed.params).toEqual([['id', '1'], ['env', 'dev']]);
    expect(parsed.authType).toBe('bearer');
    expect(parsed.authToken).toBe('tok_abc123');
    expect(parsed.headers).toEqual([['Content-Type', 'application/json']]);
    expect(JSON.parse(parsed.body)).toEqual({ name: 'winops', count: 2 });
  });

  it('parses Windows CMD curl, --json, -u basic auth, -G get params, and -I head', () => {
    const cmdWin = `curl.exe ^"https://api.test/login^" ^\r\n  -H ^"X-Test: 1^" ^\r\n  -d ^"{\\"u\\":\\"a\\"}"`;
    const parsedWin = parseCurlCommand(cmdWin);
    expect(parsedWin.method).toBe('POST');
    expect(parsedWin.baseUrl).toBe('https://api.test/login');
    expect(parsedWin.headers).toContainEqual(['X-Test', '1']);
    expect(JSON.parse(parsedWin.body)).toEqual({ u: 'a' });

    const parsedBasic = parseCurlCommand(`curl -u alice:s3cret --json '{"ok":true}' https://api.test/p`);
    expect(parsedBasic.authType).toBe('basic');
    expect(parsedBasic.authUser).toBe('alice');
    expect(parsedBasic.authPass).toBe('s3cret');
    expect(parsedBasic.headers).toContainEqual(['Content-Type', 'application/json']);

    const parsedGet = parseCurlCommand(`curl -G -d "a=1" -d "b=2" https://api.test/search`);
    expect(parsedGet.method).toBe('GET');
    expect(parsedGet.params).toEqual([['a', '1'], ['b', '2']]);

    const parsedHead = parseCurlCommand(`curl -I https://api.test/ping`);
    expect(parsedHead.method).toBe('HEAD');
  });
});
