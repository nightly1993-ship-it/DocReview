import { child, value, type WordXmlNode } from './numbering-xml';

/** OOXML 17.9: counters belong to a concrete list, independent of its template. */
export interface NumberingLevel {
  definition: WordXmlNode;
  startOverride?: string;
}

function integer(raw: string | undefined, fallback: number): number | undefined {
  if (raw === undefined) return fallback;
  if (!/^\d{1,6}$/u.test(raw)) return undefined;
  return Number(raw);
}

function format(number: number, kind: string): string | undefined {
  if (!Number.isInteger(number) || number < 0 || number > 999_999) return undefined;
  if (kind === 'decimal') return String(number);
  if (kind === 'decimalZero') return String(number).padStart(2, '0');
  if (kind === 'decimalFullWidth') return String(number).replace(/\d/gu, (digit) => String.fromCharCode(0xff10 + Number(digit)));
  if ((kind === 'chineseCounting' || kind === 'chineseCountingThousand') && number <= 9999) {
    if (number === 0) return '零';
    let out = '';
    let zero = false;
    for (let place = 3; place >= 0; place -= 1) {
      const digit = Math.floor(number / 10 ** place) % 10;
      if (digit === 0) { if (out !== '') zero = true; continue; }
      if (zero) out += '零';
      zero = false;
      if (!(place === 1 && digit === 1 && out === '')) out += '零一二三四五六七八九'[digit];
      out += ['', '十', '百', '千'][place];
    }
    return out;
  }
  if ((kind === 'upperLetter' || kind === 'lowerLetter') && number > 0 && number <= 26) {
    const letters = String.fromCharCode(64 + number);
    return kind === 'lowerLetter' ? letters.toLowerCase() : letters;
  }
  if ((kind === 'upperRoman' || kind === 'lowerRoman') && number > 0 && number < 4000) {
    let rest = number;
    let out = '';
    const pairs: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    for (const [amount, symbol] of pairs) {
      while (rest >= amount) { out += symbol; rest -= amount; }
    }
    return kind === 'lowerRoman' ? out.toLowerCase() : out;
  }
  return undefined;
}

/** Unsupported counters/formats yield no label, never a guessed sequence. */
export function createNumberingCounter(levels: readonly (NumberingLevel | undefined)[]): (level: number) => string | undefined {
  const counters: (number | undefined)[] = [];
  const starts = levels.map((item) => item === undefined ? undefined : integer(item.startOverride ?? value(item.definition, 'start'), 0));
  const restarts = levels.map((item, level) => {
    const restart = integer(value(item?.definition, 'lvlRestart'), level);
    return restart !== undefined && restart > level ? level : restart;
  });
  let uncertain = false;
  return (level) => {
    const item = levels[level];
    if (item === undefined || starts[level] === undefined || restarts.some((restart, index) => levels[index] !== undefined && restart === undefined)) uncertain = true;
    const current = counters[level];
    counters[level] = current === undefined ? starts[level] : current + 1;
    // lvlRestart is one-based; zero means never restart; any higher level also restarts deeper levels (ECMA-376 §17.9.10).
    for (let next = level + 1; next < levels.length; next += 1) {
      const restartAt = restarts[next];
      if (restartAt !== undefined && restartAt > 0 && restartAt >= level + 1) counters[next] = undefined;
    }
    if (uncertain || item === undefined) return undefined;
    const definition = item.definition;
    const pattern = value(definition, 'lvlText');
    if (pattern === undefined || child(definition, 'lvlPicBulletId') !== undefined || child(definition, 'legacy') !== undefined) return undefined;
    if (['1', 'true', 'on'].includes(child(definition, 'lvlText')?.attrs.null ?? '')) return undefined;
    const kind = value(definition, 'numFmt') ?? 'decimal';
    if (kind === 'none' || (kind === 'bullet' && /%\d/u.test(pattern))) return undefined;
    // Private-use bullet glyphs require the font; don't invent their display.
    if (/[\uE000-\uF8FF]/u.test(pattern)) return undefined;
    let supported = true;
    const legal = child(definition, 'isLgl');
    const useDecimal = legal !== undefined && !['0', 'false', 'off'].includes(legal.attrs.val ?? '');
    const label = pattern.replace(/%([1-9])/gu, (_whole, digit: string) => {
      const index = Number(digit) - 1;
      if (index > level) return '';
      const n = counters[index] ?? starts[index];
      const formatKind = useDecimal ? 'decimal' : value(levels[index]?.definition, 'numFmt') ?? 'decimal';
      const part = n === undefined ? undefined : format(n, formatKind);
      if (part === undefined) supported = false;
      return part ?? '';
    });
    return supported && label.length > 0 && label.length <= 64 && !label.includes('%') && ![...label].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ? label : undefined;
  };
}
