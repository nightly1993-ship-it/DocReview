import { automaticHeading } from './automatic-heading';
import { child, descendants, parseWordXml, value, type WordXmlNode } from './numbering-xml';
import { createNumberingCounter, type NumberingLevel } from './numbering-label';

export interface NumberedParagraph {
  text: string;
  numbering?: { level: number; pattern?: string; label?: string; kind?: 'h1' | 'h2' | 'h3' | 'h4' | 'unknown' };
}

export type SavedNumbering =
  | { ok: true; paragraphs: NumberedParagraph[] }
  | { ok: false; reason: 'unavailable' | 'unsupported'; detail?: 'complex-content' | 'styles' | 'definitions' | 'xml' };

/** Layout reads only numbering shape; it makes no visible-text/counter claim. */
export function parseNumberingParts(
  parts: { document: string; numbering?: string; styles?: string },
  layoutOnly = false,
): SavedNumbering {
  let detail: 'complex-content' | 'styles' | 'definitions' | 'xml' = 'xml';
  try {
    const document = parseWordXml(parts.document);
    const body = child(document, 'body');
    if (document.name !== 'document' || body === undefined) throw new Error('xml');
    // These representations need host-specific text projection. Never claim a
    // full-text match after silently discarding revisions, fields or text boxes.
    detail = 'complex-content';
    for (const name of ['ins', 'del', 'moveFrom', 'moveTo', 'pPrChange', 'numPrChange', 'fldChar', 'instrText', 'txbxContent', 'altChunk']) {
      if (layoutOnly && ['ins', 'del', 'moveFrom', 'moveTo', 'pPrChange', 'numPrChange', 'fldChar', 'instrText'].includes(name)) continue;
      if (descendants(body, name).length > 0) throw new Error('unsupported');
    }
    detail = 'xml';
    const styles = parts.styles === undefined ? undefined : parseWordXml(parts.styles);
    const numbering = parts.numbering === undefined ? undefined : parseWordXml(parts.numbering);
    if ((styles !== undefined && styles.name !== 'styles') || (numbering !== undefined && numbering.name !== 'numbering')) throw new Error('xml');
    const index = (nodes: WordXmlNode[], key: string): Map<string, WordXmlNode> => {
      const result = new Map<string, WordXmlNode>();
      for (const node of nodes) {
        const id = node.attrs[key];
        if (id === undefined || result.has(id)) throw new Error('duplicate');
        result.set(id, node);
      }
      return result;
    };
    const styleMap = index(styles?.children.filter((node) => node.name === 'style') ?? [], 'styleId');
    const nums = index(numbering?.children.filter((node) => node.name === 'num') ?? [], 'numId');
    const abstracts = index(numbering?.children.filter((node) => node.name === 'abstractNum') ?? [], 'abstractNumId');
    const defaults = [...styleMap.values()].filter((node) => node.attrs.type === 'paragraph' && ['1', 'true', 'on'].includes(node.attrs.default ?? ''));
    if (defaults.length > 1) throw new Error('style');
    const readNum = (pPr: WordXmlNode | undefined): { id?: string; level?: string } => {
      const num = child(pPr, 'numPr');
      return { id: value(num, 'numId'), level: value(num, 'ilvl') };
    };
    const paragraphs = descendants(body, 'p');
    if (paragraphs.length > 10_000) throw new Error('size');
    const result: NumberedParagraph[] = [];
    const lists = new Map<string, { levels: (NumberingLevel | undefined)[]; next: (level: number) => string | undefined }>();
    const resolveList = (id: string, seen = new Set<string>()): (NumberingLevel | undefined)[] => {
      if (seen.has(id) || seen.size >= 32) throw new Error('numbering');
      seen.add(id);
      const num = nums.get(id);
      const abstract = abstracts.get(value(num, 'abstractNumId') ?? '');
      if (num === undefined || abstract === undefined) throw new Error('numbering');
      const link = value(abstract, 'numStyleLink');
      let levels: (NumberingLevel | undefined)[] = Array.from({ length: 9 });
      if (link !== undefined) {
        const linkedStyle = styleMap.get(link);
        const linkedId = readNum(child(linkedStyle, 'pPr')).id;
        if (linkedStyle?.attrs.type !== 'numbering' || linkedId === undefined) throw new Error('numbering');
        levels = resolveList(linkedId, seen).slice();
      }
      const readLevel = (raw: string | undefined): number => {
        if (raw === undefined || !/^[0-8]$/u.test(raw)) throw new Error('level');
        return Number(raw);
      };
      const defined = new Set<number>();
      for (const definition of abstract.children.filter((node) => node.name === 'lvl')) {
        const index = readLevel(definition.attrs.ilvl);
        if (defined.has(index)) throw new Error('duplicate');
        defined.add(index);
        levels[index] = { definition };
      }
      const overridden = new Set<number>();
      for (const override of num.children.filter((node) => node.name === 'lvlOverride')) {
        const index = readLevel(override.attrs.ilvl);
        if (overridden.has(index)) throw new Error('duplicate');
        overridden.add(index);
        const definition = child(override, 'lvl') ?? levels[index]?.definition;
        if (definition === undefined || readLevel(definition.attrs.ilvl) !== index) throw new Error('level');
        const startOverride = value(override, 'startOverride') ?? levels[index]?.startOverride;
        levels[index] = { definition, ...(startOverride === undefined ? {} : { startOverride }) };
      }
      return levels;
    };
    // Office extension restart-after-break cannot be inferred from text alone.
    const unsupportedRestart = /restartNumberingAfterBreak/u.test(parts.numbering ?? '');
    for (const paragraph of paragraphs) {
      detail = 'styles';
      const pPr = child(paragraph, 'pPr');
      const direct = readNum(pPr);
      const inherited: { id?: string; level?: string } = {};
      const styleId = value(pPr, 'pStyle') ?? defaults[0]?.attrs.styleId;
      let style = styleId;
      const visited = new Set<string>();
      while (style !== undefined) {
        if (visited.has(style) || visited.size >= 32) throw new Error('style');
        visited.add(style);
        const current = styleMap.get(style);
        if (current === undefined) throw new Error('style');
        const props = readNum(child(current, 'pPr'));
        inherited.id ??= props.id;
        // OOXML ignores ilvl inside paragraph styles; the definition's pStyle
        // establishes the level instead.
        style = value(current, 'basedOn');
      }
      const defaultsPr = child(child(child(styles, 'docDefaults'), 'pPrDefault'), 'pPr');
      const id = direct.id ?? inherited.id ?? readNum(defaultsPr).id;
      let detected: NumberedParagraph['numbering'];
      if (id !== undefined && id !== '0') {
        detail = 'definitions';
        let list = lists.get(id);
        if (list === undefined) {
          const resolved = resolveList(id);
          list = { levels: resolved, next: createNumberingCounter(resolved) };
          lists.set(id, list);
        }
        const levels = list.levels;
        const styleLevel = [...visited].flatMap((visitedId) => levels.filter((item) => value(item?.definition, 'pStyle') === visitedId))[0]?.definition;
        const rawLevel = direct.level ?? styleLevel?.attrs.ilvl ?? '0';
        if (!/^[0-8]$/u.test(rawLevel)) throw new Error('level');
        const level = Number(rawLevel);
        if (!Number.isInteger(level) || level < 0 || level > 8) throw new Error('level');
        const definition = levels[level]?.definition;
        if (definition === undefined) throw new Error('level');
        const pattern = value(definition, 'lvlText');
        const label = layoutOnly ? undefined : list.next(level);
        // ilvl is a list nesting level, not a GB/T heading level. Classify the
        // actual template and number format, including a level-0 Chinese (一).
        const legal = child(definition, 'isLgl');
        const fmt = legal !== undefined && !['0', 'false', 'off'].includes(legal.attrs.val ?? '')
          ? 'decimal' : value(definition, 'numFmt') ?? 'decimal';
        const token = fmt === 'chineseCounting' ? '一'
          : ['decimal', 'decimalZero', 'decimalFullWidth'].includes(fmt) ? '1' : undefined;
        const unsupportedShape = child(definition, 'lvlPicBulletId') !== undefined
          || child(definition, 'legacy') !== undefined
          || ['1', 'true', 'on'].includes(child(definition, 'lvlText')?.attrs.null ?? '');
        const representative = token === undefined || pattern === undefined || unsupportedShape
          ? undefined : pattern.replace(`%${String(level + 1)}`, token);
        const kind = representative === undefined ? undefined : automaticHeading(representative);
        detected = {
          level,
          ...(layoutOnly ? { kind: kind ?? 'unknown' as const } : {}),
          ...(pattern !== undefined && pattern.length > 0 && pattern.length <= 64 && ![...pattern].some((char) => char.charCodeAt(0) < 32) ? { pattern } : {}),
          ...(!unsupportedRestart && label !== undefined ? { label } : {}),
        };
      }
      let text = '';
      const walk = (node: WordXmlNode): void => {
        // Layout matching compares with saved paragraphs whose deleted and
        // moved-from text is history (withoutRevisionHistory), so it projects
        // the same text. The review path rejects these elements above.
        if (node.name === 'pPr' || (layoutOnly && (node.name === 'del' || node.name === 'moveFrom'))) return;
        if (node.name === 't') { text += node.text; return; }
        if (node.name === 'tab') { text += '\t'; return; }
        if (node.name === 'br' || node.name === 'cr') { text += '\n'; return; }
        if (node.name === 'noBreakHyphen') { text += '\u2011'; return; }
        if (node.name === 'softHyphen') { text += '\u00ad'; return; }
        for (const next of node.children) walk(next);
      };
      walk(paragraph);
      result.push({ text, ...(detected === undefined ? {} : { numbering: detected }) });
    }
    return { ok: true, paragraphs: result };
  } catch {
    return { ok: false, reason: 'unsupported', detail };
  }
}
