// ---------- 1. List / Excel Column -> SQL IN / Delimited Converter ----------

export type ListConvertMode =
  | 'sql-str-in'
  | 'sql-num-in'
  | 'comma-single'
  | 'comma-double'
  | 'comma'
  | 'json-array'
  | 'lines';

export interface ListConvertOptions {
  mode: ListConvertMode;
  dedupe: boolean;
  trim: boolean;
  dropEmpty: boolean;
  perLine: number; // 0 = single line
}

export interface ListConvertResult {
  output: string;
  inputCount: number;
  outputCount: number;
  duplicateCount: number;
}

export function convertListItems(raw: string, opts: ListConvertOptions): ListConvertResult {
  const splitLines = raw.replace(/\r\n/g, '\n').split(/[\n]+/);
  const cleaned: string[] = [];
  for (const line of splitLines) {
    const val = opts.trim ? line.trim() : line;
    if (opts.dropEmpty && val.length === 0) continue;
    cleaned.push(val);
  }
  const inputCount = cleaned.length;
  let items = cleaned;
  let duplicateCount = 0;
  if (opts.dedupe) {
    const seen = new Set<string>();
    items = [];
    for (const v of cleaned) {
      if (seen.has(v)) {
        duplicateCount += 1;
        continue;
      }
      seen.add(v);
      items.push(v);
    }
  }

  const escSql = (s: string) => s.replace(/'/g, "''");
  const chunkJoin = (tokens: string[], sep: string) => {
    if (opts.perLine > 0) {
      const lines: string[] = [];
      for (let i = 0; i < tokens.length; i += opts.perLine) {
        lines.push(tokens.slice(i, i + opts.perLine).join(sep));
      }
      return lines.join(`${sep}\n`);
    }
    return tokens.join(sep);
  };

  let output = '';
  switch (opts.mode) {
    case 'sql-str-in': {
      const tokens = items.map((s) => `'${escSql(s)}'`);
      output = tokens.length ? `IN (\n  ${chunkJoin(tokens, ', ')}\n)` : '';
      break;
    }
    case 'sql-num-in': {
      const tokens = items.map((s) => (/^-?\d+(\.\d+)?$/.test(s) ? s : `'${escSql(s)}'`));
      output = tokens.length ? `IN (${chunkJoin(tokens, ', ')})` : '';
      break;
    }
    case 'comma-single':
      output = chunkJoin(items.map((s) => `'${escSql(s)}'`), ', ');
      break;
    case 'comma-double':
      output = chunkJoin(items.map((s) => JSON.stringify(s)), ', ');
      break;
    case 'comma':
      output = chunkJoin(items, ', ');
      break;
    case 'json-array':
      output = JSON.stringify(items, null, 2);
      break;
    case 'lines':
      output = items.join('\n');
      break;
  }

  return { output, inputCount, outputCount: items.length, duplicateCount };
}

// ---------- 2. Unicode & HTML Entity Escaper ----------

export function encodeUnicode(input: string, asciiOnly = true): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (asciiOnly && code < 128) {
      out += input[i];
    } else {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
    }
  }
  return out;
}

export function decodeUnicode(input: string): string {
  return input
    .replace(/\\u\{([0-9a-fA-F]+)\}/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
}

export function encodeHtmlEntities(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number.parseInt(num, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

// ---------- 3. Linux chmod Calculator ----------

export interface ChmodBits {
  owner: [boolean, boolean, boolean]; // r, w, x
  group: [boolean, boolean, boolean];
  other: [boolean, boolean, boolean];
}

const triToNum = (t: [boolean, boolean, boolean]) => (t[0] ? 4 : 0) + (t[1] ? 2 : 0) + (t[2] ? 1 : 0);
const numToTri = (n: number): [boolean, boolean, boolean] => [(n & 4) !== 0, (n & 2) !== 0, (n & 1) !== 0];
const triToSym = (t: [boolean, boolean, boolean]) => `${t[0] ? 'r' : '-'}${t[1] ? 'w' : '-'}${t[2] ? 'x' : '-'}`;

export function chmodBitsToOctal(bits: ChmodBits): string {
  return `${triToNum(bits.owner)}${triToNum(bits.group)}${triToNum(bits.other)}`;
}

export function chmodBitsToSymbolic(bits: ChmodBits): string {
  return `${triToSym(bits.owner)}${triToSym(bits.group)}${triToSym(bits.other)}`;
}

export function octalToChmodBits(raw: string): ChmodBits | null {
  const s = raw.trim().replace(/^0(?=[0-7]{3}$)/, '');
  if (!/^[0-7]{3}$/.test(s)) return null;
  return {
    owner: numToTri(Number(s[0])),
    group: numToTri(Number(s[1])),
    other: numToTri(Number(s[2])),
  };
}
