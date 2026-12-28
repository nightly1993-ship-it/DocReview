const intro = [
  { role: 'title', text: '关于开展设施巡查复核工作的通知' },
  { role: 'blank', text: '' },
  { role: 'recipient', text: '各巡查组：' },
  { text: '本次复核以原始记录为准，请逐项核对以下信息。' },
];
const end = [{ text: '复核后请及时报送结果。' }];
const mixed = [
  { text: '资料原名为《橋樑修繕與維護紀錄》，原件落款为𠮷野、龘森。' },
  { text: '控制限为−5.0℃～+30.0℃，测量误差≤±0.1℃，面积为13.6㎡，坡度为2‰。' },
  { text: '换算公式为Δp＝ρgh，参考值为π≈3.14159，样本范围为0≤x≤10，x²+y²=25。' },
  { text: '编号为B-2026-09，材料为β-Ti，产地为São Paulo，备用名称为Cafe\u0301，标记为🟢。' },
];
const deep = { table: { rows: [
  [{ text: '主站', nested: { rows: [
    [{ text: '分站', nested: { rows: [['东区', '通过'], ['西区', '待查']] } }, '日检'],
    ['维修组', '周检'],
  ] } }, '负责人'],
  ['支线', '技术组'],
] } };
const illustrated = { table: { rows: [
  ['点位', '示意图', '说明'],
  ['入口', '\u0001', '独立图'],
  ['出口', '左\u0001右', '同行文字'],
] } };
const merged = { table: { rows: [
  [{ text: '全市复核登记表', colspan: 3 }],
  ...Array.from({ length: 64 }, (_, i) => [
    i % 32 === 0 ? { text: i ? '午班' : '早班', rowspan: 32 } : null,
    '点位' + (i + 1), i % 3 ? '符合要求' : '定期复核',
  ]),
] } };
const sheet = i => [
  { pagebreak: true },
  { text: '巡查记录单（第' + i + '号）' },
  ...['排水设施', '照明设备', '无障碍通道'].map((item, k) => ({
    text: '本次核对第' + i + '片区' + item + (k + 2) + '处。现场人员检查了日常巡查记录、故障报修台账和维护情况，并对照站点清单核对责任人及处理时限。请将现场照片与记录单一并整理，留存备查。',
  })),
];
export default [
  { id: 's14', name: '三级嵌套表与表内图片', track: true,
    description: '三级嵌套与另一张含两张内嵌图片的表并存，第二张图前后均有文字。',
    blocks: [...intro, deep, { text: '另附现场示意图。' }, illustrated, ...end],
    expected: ['核对深层内表网格与表中文字、图片和图前后文本。'] },
  { id: 's14a', name: '跨页纵向合并与横向合并', track: true,
    description: '标题横跨三列，两处纵向合并各跨32行，核对实际分页。',
    blocks: [...intro, merged, ...end],
    expected: ['核对行列、合并位置与表后正文。'] },
  { id: 's14b', name: '罕用字、组合字符与公式文本', track: true,
    description: '包含繁体、扩展汉字、重音组合、表情、希腊字母与量纲。公式为普通字符。',
    blocks: [...intro, ...mixed, ...end],
    expected: ['按原始字符逐段比对，不折叠组合字符。'] },
  { id: 's14c', name: '百页巡查记录册', track: true,
    description: '通知及102张分单，每张用硬分页符分隔，含独立编号和三类巡查记录。',
    blocks: [...intro, ...Array.from({ length: 102 }, (_, i) => sheet(i + 1)).flat(), ...end],
    expected: ['核对实际页数、硬分页符、首尾及全部记录。超过模型入口字数上限时禁止发起核稿。'] },
];
