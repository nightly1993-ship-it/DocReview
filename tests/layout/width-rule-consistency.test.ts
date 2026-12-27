import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import applySource from '../../src/wps/one-shot-layout-apply.ts?raw';
import liveSource from '../../src/wps/one-shot-live-layout-read.ts?raw';

// The apply and live-check functions are injected self-contained, so the
// 全角/半角 rule (2.1.67) is written in both. Keep the two copies identical.
const ruleIn = (source: string): string => {
  const start = source.indexOf('// 全角/半角（2.1.67');
  const end = source.indexOf('return ordered;', start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end).split('\n').map(line => line.trim()).join('\n');
};

type WidthFixesFn = (text: string) => { at: number; to: string }[];

const compileWidthFixes = (source: string): WidthFixesFn => {
  const start = source.indexOf('const widthFixes =');
  const end = source.indexOf('return ordered;', start);
  const tail = source.indexOf('};', end);
  const snippet = source.slice(start, tail + 2);
  const compiled = ts.transpileModule(snippet, {
    compilerOptions: { target: ts.ScriptTarget.ESNext },
  }).outputText;
  return new Function(`${compiled}\nreturn widthFixes;`)() as WidthFixesFn;
};

const applyFixesToText = (fn: WidthFixesFn, text: string): string => {
  // Indexes from widthFixes are UTF-16 code units; apply directly on code units.
  let out = text;
  for (const fix of [...fn(text)].sort((a, b) => b.at - a.at)) {
    out = out.slice(0, fix.at) + fix.to + out.slice(fix.at + 1);
  }
  return out;
};

describe('全角/半角 rule', () => {
  it('is the same in the apply path and the live check', () => {
    expect(ruleIn(liveSource)).toBe(ruleIn(applySource));
  });

  it('W06: protects non-ASCII URLs, IDN domains, queries, fragments, percent escapes, and matched brackets while normalizing outside punctuation', () => {
    const applyFn = compileWidthFixes(applySource);
    const liveFn = compileWidthFixes(liveSource);
    const cases: [string, string][] = [
      // Exact W06 repro: Chinese path followed by ?query&x=1 must not rewrite ? to ？.
      ['详见https://example.invalid/公告?year=2026&x=1。', '详见https://example.invalid/公告?year=2026&x=1。'],
      // Non-ASCII IDN domain + path + percent-escape + query + fragment + outside punctuation.
      ['请访问https://示例.测试/政务/%E5%85%AC%E5%91%8A?a=1&b=通知#第一条，并核对!',
        '请访问https://示例.测试/政务/%E5%85%AC%E5%91%8A?a=1&b=通知#第一条，并核对！'],
      ['详见https://example.invalid/通知（修订版）?year=２０２６，查收!', '详见https://example.invalid/通知（修订版）?year=２０２６，查收！'],
      ['详见https://abc政务.中国/公告?year=２０２６，查收!', '详见https://abc政务.中国/公告?year=２０２６，查收！'],
      ['详见https://例子.中国/通知【附件】?x=２。', '详见https://例子.中国/通知【附件】?x=２。'],
      ['详见https://例子.中国/通知（附件，第二版）?x=２。', '详见https://例子.中国/通知（附件，第二版）?x=２。'],
      // Bare www. URL with Chinese path/query.
      ['详见www.example.invalid/公告?year=2026&x=1，按要求办理;',
        '详见www.example.invalid/公告?year=2026&x=1，按要求办理；'],
      // Balanced parens inside URL preserved; outer parens around URL converted to full-width.
      ['详见(https://example.invalid/wiki/通知(2026)?k=1)通知,请查收!',
        '详见（https://example.invalid/wiki/通知(2026)?k=1）通知，请查收！'],
      // ASCII domain immediately followed by Chinese prose stops after TLD.
      ['请登录https://www.gov.cn查阅,并按时上报!',
        '请登录https://www.gov.cn查阅，并按时上报！'],
      // Email protected while surrounding Chinese punctuation normalizes.
      ['联系test.user+1@example.co.uk,请查收!',
        '联系test.user+1@example.co.uk，请查收！'],
      // IDN email, bare-domain URL, and Chinese mild separator inside URL path (2026-12-26 audit #03).
      ['请发至office@示例.中国。', '请发至office@示例.中国。'],
      ['请发至office@示例.中国,谢谢!', '请发至office@示例.中国，谢谢！'],
      ['联系test@example.com请查收!', '联系test@example.com请查收！'],
      ['详见gov.example.cn/公告?year=2026。', '详见gov.example.cn/公告?year=2026。'],
      ['详见https://示例.中国/第一章，第二节?lang=zh。', '详见https://示例.中国/第一章，第二节?lang=zh。'],
      ['请访问https://a.com/x，(另见)https://b.com/y，请核对!', '请访问https://a.com/x，（另见）https://b.com/y，请核对！'],
      ['1.公告/通知,请查收!', '1.公告/通知，请查收！'],
      // Standard GB/T 15834 / 15835 rules still hold.
      ['１．金额为1,234.56万元(约25~30%),请于14:30前报送"初稿".',
        '1.金额为1,234.56万元（约25～30%），请于14:30前报送“初稿”。'],
    ];
    for (const [input, expected] of cases) {
      expect(liveFn(input)).toEqual(applyFn(input));
      expect(applyFixesToText(applyFn, input)).toBe(expected);
      expect(applyFixesToText(liveFn, input)).toBe(expected);
    }
  });

  it('F01: handles long ASCII runs and nested URL brackets in linear time with zero fixes', () => {
    const applyFn = compileWidthFixes(applySource);
    const liveFn = compileWidthFixes(liveSource);
    const longAscii = 'a'.repeat(20_000);
    const manyParens = `详见https://example.invalid/a${'('.repeat(200)}x${')'.repeat(500)}通知。`;
    const manySlashes = `${'a/'.repeat(5_000)}b`;
    const manyCommas = `https://example.invalid/a${'，x'.repeat(3_000)}`;
    expect(applyFn(longAscii)).toEqual([]);
    expect(liveFn(longAscii)).toEqual([]);
    expect(liveFn(manyParens)).toEqual(applyFn(manyParens));
    expect(liveFn(manySlashes)).toEqual(applyFn(manySlashes));
    expect(liveFn(manyCommas)).toEqual(applyFn(manyCommas));
  });

  it('A-09/A-11: handles repeated bare-domain queries under 50ms and avoids swallowing Chinese punctuation', () => {
    const applyFn = compileWidthFixes(applySource);
    const liveFn = compileWidthFixes(liveSource);
    for (const input of ['a.cn?x，'.repeat(3_000), 'a.cn?x，（'.repeat(2_000), 'gov.cn/a?b=1，'.repeat(2_000)]) {
      const startApply = performance.now();
      const applyOut = applyFn(input);
      const applyMs = performance.now() - startApply;
      const startLive = performance.now();
      const liveOut = liveFn(input);
      const liveMs = performance.now() - startLive;
      expect(liveOut).toEqual(applyOut);
      expect(applyMs).toBeLessThan(50);
      expect(liveMs).toBeLessThan(50);
    }
    const proseCases: [string, string][] = [
      ['联系user@example.com,请查收!', '联系user@example.com，请查收！'],
      ['详见https://示例.中国，请查收!', '详见https://示例.中国，请查收！'],
      ['工作已完成.是否同意?请批示,谢谢!', '工作已完成。是否同意？请批示，谢谢！'],
      ['请于２０２６年前发至office@example.com。', '请于2026年前发至office@example.com。'],
      ['请访问https://a.com/x，如:1/2比例，请核实!', '请访问https://a.com/x，如：1/2比例，请核实！'],
      ['甲.乙/丙,测试!', '甲。乙/丙，测试！'],
      ['1.公告/通知,请查收!', '1.公告/通知，请查收！'],
    ];
    for (const [input, expected] of proseCases) {
      expect(liveFn(input)).toEqual(applyFn(input));
      expect(applyFixesToText(applyFn, input)).toBe(expected);
    }
  });
});
