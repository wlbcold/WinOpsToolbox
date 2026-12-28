import { describe, expect, it } from 'vitest';
import {
  chmodBitsToOctal,
  chmodBitsToSymbolic,
  convertListItems,
  decodeHtmlEntities,
  decodeUnicode,
  encodeHtmlEntities,
  encodeUnicode,
  octalToChmodBits,
} from './dailyUtils';

describe('devtools daily utils', () => {
  it('converts multi-line list into SQL IN with deduplication', () => {
    const res = convertListItems("ORD001\nORD002\n\nORD001\nO'3", {
      mode: 'sql-str-in',
      dedupe: true,
      trim: true,
      dropEmpty: true,
      perLine: 0,
    });
    expect(res.inputCount).toBe(4);
    expect(res.outputCount).toBe(3);
    expect(res.duplicateCount).toBe(1);
    expect(res.output).toBe("IN (\n  'ORD001', 'ORD002', 'O''3'\n)");

    const num = convertListItems('10\n20\n30', {
      mode: 'sql-num-in',
      dedupe: false,
      trim: true,
      dropEmpty: true,
      perLine: 0,
    });
    expect(num.output).toBe('IN (10, 20, 30)');
  });

  it('encodes and decodes Unicode and HTML entities', () => {
    const u = encodeUnicode('中文ABC', true);
    expect(u).toBe('\\u4e2d\\u6587ABC');
    expect(decodeUnicode(u)).toBe('中文ABC');

    const h = encodeHtmlEntities('<div title="a&b">\'x\'</div>');
    expect(h).toBe('&lt;div title=&quot;a&amp;b&quot;&gt;&#39;x&#39;&lt;/div&gt;');
    expect(decodeHtmlEntities(h)).toBe('<div title="a&b">\'x\'</div>');
  });

  it('converts chmod octal and symbolic representations bidirectionally', () => {
    const b = octalToChmodBits('755');
    expect(b).not.toBeNull();
    expect(chmodBitsToSymbolic(b!)).toBe('rwxr-xr-x');
    expect(chmodBitsToOctal(b!)).toBe('755');
    expect(octalToChmodBits('999')).toBeNull();
  });
});
