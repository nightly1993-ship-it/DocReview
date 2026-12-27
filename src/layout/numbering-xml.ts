/** Small, bounded XML tree for OOXML. Reject DTD/entities and malformed trees. */
export interface WordXmlNode {
  name: string;
  attrs: Record<string, string>;
  children: WordXmlNode[];
  text: string;
}

const WORD_NS = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
]);

export function decodeXmlEntities(text: string): string {
  return text.replace(/&([^;]*);/gu, (_whole, entity: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (Object.hasOwn(named, entity)) return named[entity]!;
    if (!/^#(?:[0-9]+|x[0-9a-f]+)$/iu.test(entity)) throw new Error('xml');
    const code = entity[1]?.toLowerCase() === 'x' ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    if (!Number.isInteger(code) || code < 1 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) throw new Error('xml');
    return String.fromCodePoint(code);
  });
}

export function parseWordXml(xml: string): WordXmlNode {
  if (xml.length > 1_000_000 || /<!/u.test(xml)) throw new Error('xml');
  const root: WordXmlNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [{ raw: '', node: root, namespaces: new Map<string, string>() }];
  const tokens = /<\?[\s\S]*?\?>|<[^>]*>|[^<]+/gu;
  let end = 0;
  let nodes = 0;
  for (const token of xml.matchAll(tokens)) {
    if (token.index !== end) throw new Error('xml');
    end += token[0].length;
    const text = token[0];
    const parent = stack[stack.length - 1]!;
    if (text.startsWith('<?xml ') && nodes === 0) continue;
    if (!text.startsWith('<')) {
      parent.node.text += decodeXmlEntities(text);
      continue;
    }
    if (text.startsWith('</')) {
      if (text !== `</${parent.raw}>` || stack.length === 1) throw new Error('xml');
      stack.pop();
      continue;
    }
    const open = /^<([A-Za-z_][\w.:-]*)([\s\S]*?)(\/?)>$/u.exec(text);
    if (open === null || ++nodes > 100_000 || stack.length > 64) throw new Error('xml');
    const raw = open[1]!;
    const attributes = Object.create(null) as Record<string, string>;
    let remainder = open[2]!;
    while (remainder.trim().length > 0) {
      const attr = /^\s+([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/u.exec(remainder);
      if (attr === null || Object.hasOwn(attributes, attr[1]!)) throw new Error('xml');
      attributes[attr[1]!] = decodeXmlEntities(attr[2] ?? attr[3]!);
      remainder = remainder.slice(attr[0].length);
    }
    // Namespace maps are immutable once attached to a node. Most elements
    // inherit without declarations; copy only when this element rebinds one.
    let namespaces = parent.namespaces;
    for (const [key, value] of Object.entries(attributes)) {
      if (key === 'xmlns' || key.startsWith('xmlns:')) {
        if (namespaces === parent.namespaces) namespaces = new Map(namespaces);
        namespaces.set(key === 'xmlns' ? '' : key.slice(6), value);
      }
    }
    const local = (name: string): string => {
      const colon = name.indexOf(':');
      const prefix = colon < 0 ? '' : name.slice(0, colon);
      return WORD_NS.has(namespaces.get(prefix) ?? '') ? name.slice(colon + 1) : `!${name}`;
    };
    const attrs = Object.create(null) as Record<string, string>;
    for (const [key, value] of Object.entries(attributes)) attrs[local(key)] = value;
    const node: WordXmlNode = { name: local(raw), attrs, children: [], text: '' };
    parent.node.children.push(node);
    if (open[3] !== '/') stack.push({ raw, node, namespaces });
  }
  if (end !== xml.length || stack.length !== 1 || root.children.length !== 1 || root.text.trim() !== '') throw new Error('xml');
  return root.children[0]!;
}

export function child(node: WordXmlNode | undefined, name: string): WordXmlNode | undefined {
  return node?.children.find((item) => item.name === name);
}

export function value(node: WordXmlNode | undefined, name: string): string | undefined {
  return child(node, name)?.attrs.val;
}

export function descendants(node: WordXmlNode, name: string): WordXmlNode[] {
  const result: WordXmlNode[] = [];
  const walk = (item: WordXmlNode): void => {
    if (item.name === name) result.push(item);
    for (const next of item.children) walk(next);
  };
  walk(node);
  return result;
}
