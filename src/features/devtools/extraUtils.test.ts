import { describe, expect, it } from 'vitest';
import {
  calcIpv4Cidr,
  computeLineDiff,
  convertStructuredData,
  interpolateEnvVars,
  jsonToTypedCode,
  md5Hex,
  parseCronSchedule,
} from './extraUtils';

describe('devtools extra utils', () => {
  it('computes line-level diff accurately', () => {
    const diff = computeLineDiff('a\nb\nc', 'a\nx\nc');
    expect(diff.map((d) => `${d.kind}:${d.text}`)).toEqual(['equal:a', 'del:b', 'add:x', 'equal:c']);
  });

  it('parses 5-field and 6-field cron expressions', () => {
    const base = new Date(2026, 11, 25, 10, 0, 0);
    const res5 = parseCronSchedule('*/15 * * * *', 3, base);
    expect(res5.isSixField).toBe(false);
    expect(res5.nextRuns.length).toBe(3);
    expect(res5.nextRuns[0].getMinutes()).toBe(15);

    const res6 = parseCronSchedule('*/10 * * * * *', 2, base);
    expect(res6.isSixField).toBe(true);
    expect(res6.nextRuns[0].getSeconds()).toBe(10);
  });

  it('converts between JSON, YAML, TOML, and Properties', () => {
    const yamlStr = convertStructuredData('{"host":"127.0.0.1","port":3306}', 'json', 'yaml');
    expect(yamlStr).toContain('host: 127.0.0.1');
    const jsonBack = JSON.parse(convertStructuredData(yamlStr, 'yaml', 'json'));
    expect(jsonBack.port).toBe(3306);
    const tomlStr = convertStructuredData('{"db":{"name":"app"}}', 'json', 'toml');
    expect(tomlStr).toContain('[db]');
    const props = convertStructuredData('{"db":{"name":"app"}}', 'json', 'properties');
    expect(props).toBe('db.name=app');
  });

  it('calculates IPv4 CIDR subnet ranges', () => {
    const info = calcIpv4Cidr('192.168.10.25/24');
    expect(info.network).toBe('192.168.10.0');
    expect(info.broadcast).toBe('192.168.10.255');
    expect(info.usableHosts).toBe(254);
    expect(info.scope).toContain('私网');
  });

  it('computes RFC1321 MD5 correctly', () => {
    expect(md5Hex('hello')).toBe('5d41402abc4b2a76b9719d911017c592');
  });

  it('generates typed code and interpolates env vars', () => {
    const ts = jsonToTypedCode('{"id":1,"name":"alice"}', 'ts', 'User');
    expect(ts).toContain('export interface User');
    expect(ts).toContain('id: number;');
    const rs = jsonToTypedCode('{"user_id":1}', 'rust', 'Resp');
    expect(rs).toContain('pub struct Resp');
    expect(interpolateEnvVars('{{baseUrl}}/v1/{{missing}}', { baseUrl: 'https://api.test' }))
      .toBe('https://api.test/v1/{{missing}}');
  });
});
