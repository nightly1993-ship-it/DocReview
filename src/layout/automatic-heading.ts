/** Automatic labels must match in full: a nested label such as 1.1 is not 1. */
export function automaticHeading(label: string): 'h1' | 'h2' | 'h3' | 'h4' | undefined {
  if (label.length > 64 || /[\r\n]/u.test(label)) return undefined;
  const text = label.trim();
  if (/^[零〇一二三四五六七八九十百千]+、$/u.test(text)) return 'h1';
  if (/^(?:（[零〇一二三四五六七八九十百千]+）|\([零〇一二三四五六七八九十百千]+\))$/u.test(text)) return 'h2';
  if (/^[0-9０-９]+[.．]$/u.test(text)) return 'h3';
  if (/^(?:（[0-9０-９]+）|\([0-9０-９]+\))$/u.test(text)) return 'h4';
  return undefined;
}
