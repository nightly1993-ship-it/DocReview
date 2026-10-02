import { buildDocxZip } from './docx-fixtures';

export const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export const NUMBERING_XML = `<w:numbering xmlns:w="${WORD_NS}">
<w:abstractNum w:abstractNumId="9"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="chineseCounting"/><w:lvlText w:val="（%1）"/></w:lvl>
<w:lvl w:ilvl="1"><w:start w:val="1"/><w:pStyle w:val="ListChild"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2"/></w:lvl></w:abstractNum>
<w:num w:numId="7"><w:abstractNumId w:val="9"/></w:num>
<w:num w:numId="8"><w:abstractNumId w:val="9"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="%1、"/></w:lvl></w:lvlOverride></w:num>
</w:numbering>`;

export function numberedP(text: string, properties = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="7"/></w:numPr>'): string {
  return `<w:p><w:pPr>${properties}</w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
}

export function numberingDocx(body: string, styles?: string, numbering = NUMBERING_XML): Uint8Array {
  return buildDocxZip([
    { name: 'word/document.xml', content: `<w:document xmlns:w="${WORD_NS}"><w:body>${body}</w:body></w:document>`, method: 8 },
    { name: 'word/numbering.xml', content: numbering },
    ...(styles === undefined ? [] : [{ name: 'word/styles.xml', content: styles }]),
  ]);
}
