import { expect, it } from 'vitest';
import { decodeXmlEntities, parseWordXml } from '../../src/layout/numbering-xml';
import { WORD_NS } from '../fixtures/numbering-fixtures';

it('isolates child and default namespace rebinding from subsequent siblings', () => {
  const tree = parseWordXml(`<w:document xmlns:w="${WORD_NS}" xmlns="${WORD_NS}"><w:body><w:p xmlns:w="urn:other"><w:t/></w:p><w:p/><p xmlns="urn:other"><t/></p><p/></w:body></w:document>`);
  expect(tree.children[0]?.children.map(node => node.name)).toEqual(['!w:p', 'p', '!p', 'p']);
  expect(tree.children[0]?.children[0]?.children[0]?.name).toBe('!w:t');
});

it('decodes each entity exactly once without altering escaped numeric literals', () => {
  expect(decodeXmlEntities('&amp;#65; &amp;#x41; &#65; &#x41; &#X41; &lt; &quot;')).toBe('&#65; &#x41; A A A < "');
});
