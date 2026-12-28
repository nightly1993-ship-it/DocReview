// 样本生成公共部分：把“块”（段落、表格、分页、分节）编译成
//   html（Word 剪贴板格式，含 @list 多级编号定义）
//   plan.body（逐个正文段的格式，按插件同一标准）
//   expect（逐段可见文字、表格单元格文字、自动编号标签、表格数、节数）
// 全部内容虚构。

export const FANGSONG = '仿宋_GB2312';
export const STANDARD_SECTION = { top: 37, bottom: 35, left: 28, right: 26 };

// 与插件 one-shot-live-layout-read.ts 相同的宽度计算与落款右缩进。
export const lineWidth = (line) => Array.from(line).reduce((total, ch) => {
  const code = ch.codePointAt(0) ?? 0;
  return total + (code <= 0x7e || (code >= 0xff61 && code <= 0xff9f) ? 0.5 : 1);
}, 0);
export const signatureRight = (signature, date) =>
  Math.round(Math.max(0, 4 + (lineWidth(date.trim()) - lineWidth(signature.trim())) / 2) * 100) / 100;

// 标题与正文同段：标题部分到第一个句号（含），其后按正文（2.1.66）。
const splitAt = (role, text) => {
  if (!['h1', 'h2', 'h3'].includes(role)) return undefined;
  const at = text.indexOf('。');
  return at < 0 || text.slice(at + 1).trim() === '' ? undefined : at + 1;
};

const COMMON = { style: 0, size: 16, bold: false, left: 0, right: 0, line: { exact: 28 }, before: 0, after: 0, widow: false };
// 整段基础格式（正文），构建器先按连续正文段写它，再逐段写差异。
export const BASE = { ...COMMON, font: '仿宋_GB2312', align: 'justify', first: 2 };
const HEAD_FONT = { title: '方正小标宋简体', h1: '黑体', h2: '楷体_GB2312' };

// 按插件标准给出某类段落的格式；signatureDate 用于落款右缩进。
export function standardFormat(role, text, context = {}) {
  const f = { ...COMMON, font: FANGSONG };
  switch (role) {
    case 'title': Object.assign(f, { font: HEAD_FONT.title, size: 22, align: 'center', first: 0 }); break;
    case 'blank': Object.assign(f, { align: 'justify', first: 0 }); break;
    case 'recipient': Object.assign(f, { align: 'left', first: 0 }); break;
    case 'h1': case 'h2': case 'h3': case 'h4': {
      Object.assign(f, { align: 'left', first: 2 });
      const at = splitAt(role, text);
      const head = HEAD_FONT[role] ?? FANGSONG;
      if (role === 'h1' || role === 'h2') {
        f.font = head;
        if (at !== undefined) f.runs = [{ from: at, to: text.length, font: FANGSONG }];
      }
      if (role === 'h3') f.runs = [{ from: 0, to: at ?? text.length, bold: true }];
      break;
    }
    case 'signature': Object.assign(f, { align: 'right', first: 0, right: signatureRight(text, context.date ?? '') }); break;
    case 'date': Object.assign(f, { align: 'right', first: 0, right: 4 }); break;
    case 'note': Object.assign(f, { align: 'left', first: 2 }); break;
    case 'caption': Object.assign(f, { align: 'center', first: 0 }); break;
    default: Object.assign(f, { align: 'justify', first: 2 }); // body、closing
  }
  return f;
}

const esc = (s) => s.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;');
const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const inline = (text) => esc(text)
  .replace(/\u000b/gu, '<br>')
  .replace(/\t/gu, "<span style='mso-tab-count:1'>&nbsp;&nbsp;&nbsp; </span>")
  .replace(/\u0001/gu, `<img width=24 height=24 src="${IMG}">`);

// 中文计数（一、二……十、十一……九十九）。
const CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
export const chineseCount = (n) => {
  if (n < 10) return CN[n];
  if (n < 20) return '十' + (n % 10 ? CN[n % 10] : '');
  if (n < 100) return CN[Math.floor(n / 10)] + '十' + (n % 10 ? CN[n % 10] : '');
  return String(n);
};

// 列表定义：levels[i] = { text: '%1、', format: 'chinese' | 'arabic', start }
export const OFFICIAL_LEVELS = [
  { text: '%1、', format: 'chinese' },
  { text: '（%2）', format: 'chinese' },
  { text: '%3.', format: 'arabic' },
  { text: '（%4）', format: 'arabic' },
];

function listCss(lists) {
  return Object.entries(lists).map(([name, def], index) => {
    const head = `@list ${name} {mso-list-id:${9001 + index};mso-list-type:hybrid;}`;
    const levels = def.levels.map((lv, i) => `@list ${name}:level${i + 1} {${lv.format === 'chinese' ? 'mso-level-number-format:chinese-counting;' : 'mso-level-number-format:arabic;'}`
      + `mso-level-text:"${lv.text}";mso-level-tab-stop:none;mso-level-number-position:left;mso-level-start-at:${lv.start ?? 1};`
      + `${lv.font ? `font-family:${lv.font};` : ''}}`);
    return [head, ...levels].join('\n');
  }).join('\n');
}

// 编译样本。sample = { id, name, sections, track, lists, blocks, cellFmt }
// 块：{ role, text, list?: { id, level }, fmt?: 覆盖, runs?: 覆盖 } | { table: {...} } | { pagebreak: true } | { section: true }
export function compile(sample) {
  const lists = sample.lists ?? {};
  const counters = {};
  const html = [];
  const body = [];
  const cells = [];
  const labels = [];
  let tables = 0;
  let sections = 1;
  // 落款右缩进需要紧随其后的成文日期。
  const blocks = sample.blocks;
  const dateAfter = (i) => {
    for (let k = i + 1; k < blocks.length && k <= i + 2; k++) if (blocks[k].role === 'date') return blocks[k].text;
    return '';
  };
  const label = (list) => {
    const def = lists[list.id];
    const c = (counters[list.id] ??= def.levels.map((lv) => (lv.start ?? 1) - 1));
    const i = list.level - 1;
    c[i] += 1;
    for (let k = i + 1; k < c.length; k++) c[k] = (def.levels[k].start ?? 1) - 1;
    const lv = def.levels[i];
    return lv.text.replace(/%(\d)/gu, (_, n) => {
      const value = c[Number(n) - 1];
      return def.levels[Number(n) - 1].format === 'chinese' ? chineseCount(value) : String(value);
    });
  };
  const paragraphHtml = (text, list, style = '', picture) => {
    let content = text === '' ? '<o:p>&nbsp;</o:p>' : inline(text);
    if (picture) {
      if (!/^[A-Za-z0-9+/]+=*$/u.test(picture.png) || !text.includes('\u0001')) throw new Error('invalid fixture image');
      content = content.replace(`<img width=24 height=24 src="${IMG}">`,
        `<img width=${picture.width} height=${picture.height} src="data:image/png;base64,${picture.png}">`);
    }
    if (!list) return `<p class=MsoNormal style='margin:0;${style}'>${content}</p>`;
    return `<p class=MsoListParagraph style='margin:0;mso-list:${list.id} level${list.level} lfo${Object.keys(lists).indexOf(list.id) + 1};${style}'>`
      + `<span style='mso-list:Ignore'>#<span>&nbsp;</span></span>${content}</p>`;
  };
  const tableHtml = (table, depth = 0) => {
    const width = table.widthPt ? `width:${table.widthPt}pt;` : '';
    const rows = table.rows.map((row) => `<tr>${row.map((cell) => {
      if (cell === null) return ''; // 被上方 rowspan 覆盖
      const c = typeof cell === 'string' ? { paras: [cell] } : cell;
      const paras = c.paras ?? [c.text ?? ''];
      const attrs = `${c.colspan ? ` colspan=${c.colspan}` : ''}${c.rowspan ? ` rowspan=${c.rowspan}` : ''}`;
      const w = c.widthPt ? `width:${c.widthPt}pt;` : '';
      return `<td${attrs} style='border:solid windowtext 1.0pt;${w}'>${paras.map((t) => paragraphHtml(t, null, 'text-align:center')).join('')}${c.nested ? tableHtml(c.nested, depth + 1) : ''}</td>`;
    }).join('')}</tr>`).join('');
    return `<table border=1 cellspacing=0 cellpadding=0 style='border-collapse:collapse;${width}'>${rows}</table>`;
  };
  // 单元格段落的读取顺序：逐行逐格；纵向合并的续格是空格；嵌套表在格内文字之后，格末另有一个空段。
  const collectCells = (table) => {
    const spans = [];
    const result = [];
    table.rows.forEach((row, r) => {
      let col = 0;
      const out = [];
      for (const cell of row) {
        while (spans[r]?.[col]) { out.push(''); col++; }
        if (cell === null) continue;
        const c = typeof cell === 'string' ? { paras: [cell] } : cell;
        const paras = c.paras ?? [c.text ?? ''];
        out.push(...paras);
        if (c.nested) { out.push(...collectCells(c.nested)); out.push(''); }
        if (c.rowspan > 1) for (let k = 1; k < c.rowspan; k++) { (spans[r + k] ??= [])[col] = true; }
        col += c.colspan ?? 1;
      }
      while (spans[r]?.[col]) { out.push(''); col++; }
      result.push(...out);
    });
    return result;
  };
  html.push(`<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><style>${listCss(lists)}</style></head><body><div class=WordSection1>`);
  blocks.forEach((block, i) => {
    if (block.table) {
      tables += 1;
      html.push(tableHtml(block.table));
      const before = cells.length;
      cells.push(...collectCells(block.table));
      block._cells = cells.length - before;
      return;
    }
    if (block.pagebreak) {
      html.push("<p class=MsoNormal style='margin:0'><br clear=all style='mso-special-character:line-break;page-break-before:always'></p>");
      return;
    }
    if (block.section) {
      sections += 1;
      html.push(`</div><span style='font-size:12pt'><br clear=all style='page-break-before:always;mso-break-type:section-break'></span><div class=WordSection${sections}>`);
      body.push({ text: '\u000c', fmt: null });
      labels.push(null);
      return;
    }
    const text = block.text ?? '';
    const spacing = sample.pasteExactLine === 28 ? 'mso-line-height-rule:exactly;line-height:28pt;' : '';
    html.push(paragraphHtml(text, block.list, spacing, block.picture));
    const std = block.role === 'raw' ? null : standardFormat(block.role ?? 'body', text, { date: block.role === 'signature' ? dateAfter(i) : undefined });
    const fmt = std ? { ...std, ...(block.fmt ?? {}) } : (block.fmt ?? null);
    if (fmt && block.list) delete fmt.style; // 对编号段设样式会不会去掉编号尚未核实，先不设
    if (fmt && block.runs) fmt.runs = block.runs;
    body.push({ text, role: block.role ?? 'body', fmt });
    // 编号库（界面同一路径）设置的自动编号没有 @list 定义，用 expectLabel 给出预期标签。
    labels.push(block.list ? label(block.list) : (block.expectLabel ?? null));
  });
  html.push('</div></body></html>');
  return {
    id: sample.id,
    name: sample.name,
    html: html.join(''),
    sections: sample.sections ?? [STANDARD_SECTION],
    track: !!sample.track,
    plan: { base: sample.base ?? BASE, body: body.map((b) => ({ fmt: b.fmt })), cellFmt: sample.cellFmt ?? null, numbering: sample.numbering ?? [] },
    expect: { body: body.map((b) => b.text), cells, labels, tables, sections },
    edits: sample.edits ?? [],
    expectAfterEdits: sample.expectAfterEdits ?? null,
  };
}
