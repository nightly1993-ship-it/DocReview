import { expect, it, vi } from 'vitest';
import { parseLayoutFinding } from '../../src/review/messages';
const detail = {paragraph:1,observed:'8磅',expected:'0磅',status:'mismatch',anchor:'合成正文。\n第二段。'};
const item = {id:'live-before',label:'段前',observed:'1段不符',expected:'0磅',status:'mismatch',source:'live-editor',details:[detail]};
it('accepts bounded local detail fields and rejects oversized/getter payloads', () => {
  expect(parseLayoutFinding(item)).toEqual(item);
  for (const d of [{...detail,paragraph:0},{...detail,observed:'\n'},{...detail,anchor:'x'.repeat(2049)},{...detail,url:'https://not-allowed.invalid'}]) expect(parseLayoutFinding({...item,details:[d]})).toBeNull();
  expect(parseLayoutFinding({...item,details:Array(31).fill(detail)})).toBeNull();
  const getter=vi.fn();const malicious=Object.defineProperty({...detail},'anchor',{get:getter});
  expect(parseLayoutFinding({...item,details:[malicious]})).toBeNull();expect(getter).not.toHaveBeenCalled();
});
