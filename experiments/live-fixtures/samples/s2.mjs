// S2 长文档：约 2 万字、170 段左右的工作报告，首、中、尾均匀预埋问题；表格、编号、落款齐全。
// S2L 极长版：320 段以上、格式故意不规范，只测格式检查与套用。全部虚构，固定种子，可重复生成。
import { STANDARD_SECTION } from './common.mjs';

const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const pick = (r, list) => list[Math.floor(r() * list.length)];
const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));

const AREAS = ['政务数据共享', '公共数据开放', '数字政府建设', '数据安全管理', '信息化项目管理', '政务服务“一网通办”',
  '城市运行“一网统管”', '数据要素市场培育', '电子政务网络建设', '网络安全保障', '基层数字化治理', '数据标准体系建设'];
const MEASURES = ['完善数据目录编制规范', '优化共享交换平台功能', '推动跨部门业务协同', '建立数据质量评估机制', '加强项目全过程监管',
  '推进电子证照扩大应用', '深化政务服务流程再造', '开展数据安全风险排查', '健全数据分类分级制度', '强化系统运行监测'];
const RESULTS = ['数据调用量显著增加', '群众办事更加便捷', '数据质量进一步提升', '项目建设质量稳步提高', '安全防护能力持续增强',
  '部门协同效率明显提高', '基层减负成效逐步显现'];
const PROBLEMS = ['部分部门数据更新不够及时', '跨层级数据回流渠道不畅', '基层信息化专业人才不足', '部分项目建设周期偏长',
  '数据应用场景开发不够深入'];
const ITEMS = [['数据接口', '个'], ['数据资源目录', '条'], ['电子证照', '类'], ['信息化项目', '个'], ['业务系统', '套'], ['高频事项', '项']];

function sentence(r) {
  const area = pick(r, AREAS);
  const [noun, unit] = pick(r, ITEMS);
  switch (int(r, 0, 9)) {
    case 0: return `围绕${area}，坚持问题导向和目标导向，${pick(r, MEASURES)}，${pick(r, RESULTS)}。`;
    case 1: return `全年共新增${noun}${int(r, 12, 980)}${unit}，较上年增长${int(r, 3, 46)}.${int(r, 1, 9)}%。`;
    case 2: return `针对${pick(r, PROBLEMS)}的问题，组织开展专项调研${int(r, 2, 9)}次，形成调研报告${int(r, 1, 6)}份，提出改进建议${int(r, 8, 40)}条。`;
    case 3: return `${area}方面，进一步健全工作机制，明确责任分工，确保各项任务按期完成。`;
    case 4: return `下一步，将继续加强与相关部门的沟通协作，推动${area}工作取得新成效。`;
    case 5: return `建立定期调度、跟踪督办和考核评价制度后，${area}的推进效率明显提高。`;
    case 6: return `截至2026年${int(r, 6, 11)}月底，累计完成${noun}${int(r, 20, 900)}${unit}，完成年度目标的${int(r, 82, 99)}%。`;
    case 7: return `在${area}工作中，注重总结推广基层经验，形成了一批可复制、可推广的典型做法。`;
    case 8: return `同时，组织开展业务培训${int(r, 3, 12)}期，参训人员${int(r, 120, 980)}人次，干部队伍的专业能力有所增强。`;
    default: return `各业务处室密切配合，按照时间节点倒排工期，确保${area}重点工作有序推进。`;
  }
}
const filler = (r, count) => Array.from({ length: count }, () => sentence(r)).join('');

const SIGN = '青川市数据资源管理局';
const DATE = '2026年12月10日';

function buildS2() {
  const r = rng(20261105);
  const b = [];
  const body = (text) => b.push({ role: 'body', text });
  const h1 = (text) => b.push({ role: 'h1', text });
  const h2 = (text) => b.push({ role: 'h2', text });
  const h3 = (text) => b.push({ role: 'h3', text });
  b.push({ role: 'title', text: '青川市数据资源管理局2026年工作总结和2027年工作安排' }, { role: 'blank', text: '' },
    { role: 'recipient', text: '市人民政府：' });
  body('2026年，在市委、市政府的坚强领导下，我局认真部暑落实各项决策要求，统筹推进数字政府建设和数据资源管理工作，较好完成了全年目标任务。现将有关情况报告如下。');
  body('2026年3月15日，局党组召开全年工作动员部署大会，明确了“数字青川”建设的总体思路和重点任务，由分管副局长林志远同志牵头负责重点项目推进。' + filler(r, 2));
  h1('一、2026年工作完成情况');
  h2('（一）政务数据共享持续深化');
  body('全年共召开局务会议24次，，研究解决重大事项37项。' + filler(r, 3));
  body('全年办理群众来信来访大约860件左右，办结率达到100%。' + filler(r, 2));
  for (let i = 0; i < 9; i++) body(filler(r, int(r, 3, 5)));
  body(`全年完成信息化项目投资12863万元，其中市级财政资金8420万元。${filler(r, 2)}`);
  b.push({ role: 'caption', text: '表1 2026年主要工作指标完成情况' });
  b.push({ table: { rows: [
    ['序号', '指标名称', '年度目标', '完成情况', '完成率'],
    ['1', '新增共享数据接口（个）', '800', '856', '107%'],
    ['2', '开放公共数据集（个）', '300', '312', '104%'],
    ['3', '新增电子证照（类）', '60', '58', '96.7%'],
    ['4', '“一网通办”事项（项）', '1500', '1536', '102.4%'],
    ['5', '信息化项目验收（个）', '40', '42', '105%'],
    ['合记', '—', '—', '—', '—'],
  ] } });
  for (let k = 0; k < 4; k++) {
    h2(['（二）公共数据开放稳步推进', '（三）数字政府建设提速增效', '（四）数据安全保障不断加强', '（五）信息化项目管理更加规范'][k]);
    for (let i = 0; i < 12; i++) body(filler(r, int(r, 3, 5)));
    if (k === 1) body('通过开展政务数据质量提升专项行动，使数据资源目录的完整性和准确性得到明显改善。' + filler(r, 2));
    if (k === 2) body('在3月18日召开的全年工作动员部署大会上，局党组对数据安全工作作出专门部署，青川市数据资源管理中心随即开展了全面排查。' + filler(r, 2));
    if (k === 3) body('统筹按排年度信息化项目，严格执行项目立项、评审、验收等管理制度。' + filler(r, 2));
  }
  h1('二、存在的主要问题');
  for (const p of PROBLEMS.slice(0, 4)) body(`一是${p}。${filler(r, 2)}`.replace(/^一是/u, pick(r, ['一是', '二是', '三是', '四是'])));
  h1('三、2027年工作安排');
  const plans = ['（一）推动数据共享提质扩面', '（二）加快公共数据开放利用', '（三）深化数字政府建设', '（四）筑牢数据安全防线', '（五）提升项目管理水平'];
  for (const [k, plan] of plans.entries()) {
    h2(plan);
    for (let i = 0; i < 9; i++) body(filler(r, int(r, 3, 5)));
    if (k === 2) { h3('1.完善政务服务事项标准化体系。' + filler(r, 1)); h3('2.拓展电子证照应用场景。' + filler(r, 1)); }
  }
  b.push({ role: 'caption', text: '表2 2027年重点项目计划' });
  b.push({ table: { rows: [
    ['序号', '项目名称', '建设内容', '计划投资（万元）', '责任单位'],
    ['1', '数据共享交换平台升级', '扩容平台并增加数据质量监测功能', '1800', '数据共享处'],
    ['2', '公共数据开放平台二期', '新增开放数据集与开发者服务', '1200', '数据开放处'],
    ['3', '政务服务中台建设', '建设统一身份认证与电子证照中台', '2600', '政务服务处'],
    ['4', '网络安全监测平台', '建设全市政务网络安全监测体系', '1500', '安全管理处'],
    ['5', '城市运行管理平台', '整合城市运行监测数据', '3100', '城市运行处'],
  ] } });
  h1('四、保障措施');
  for (let i = 0; i < 6; i++) body(filler(r, int(r, 3, 5)));
  body('既使外部环境发生较大变化，我局也将保持战略定力，确保各项工作不断档、不脱节。' + filler(r, 2));
  body('进一步增强政务服务水平，认真贯彻落实《青川市公共数据管理办法，推动数据资源高效配置。' + filler(r, 2));
  body(`全年完成信息化项目投资12683万元，各项资金使用规范。重点项目由分管副局长林志源同志统筹调度。${filler(r, 1)}`);
  for (let i = 0; i < 3; i++) body(filler(r, int(r, 3, 4)));
  body('特此报告。');
  b.push({ role: 'blank', text: '' }, { role: 'blank', text: '' }, { role: 'blank', text: '' });
  b.push({ role: 'signature', text: SIGN }, { role: 'date', text: DATE }, { role: 'note', text: '（联系人：陈思远，联系电话：0871-6234567）' });
  return b;
}

const S2_PLANTED = [
  { where: '开头第4段', issue: '“部暑”应为“部署”', kind: '错字', expect: 'AI 核稿识别并给出可接受的修改' },
  { where: '开头“全年共召开局务会议24次，，”', issue: '连用两个逗号', kind: '标点', expect: '识别并删除多余逗号' },
  { where: '开头“大约860件左右”', issue: '“大约”与“左右”语义重复', kind: '赘余', expect: '识别并删去其一' },
  { where: '中部“通过开展……，使……得到明显改善”', issue: '“通过……使……”造成主语缺失', kind: '语病', expect: '识别并改为有主语的句子' },
  { where: '中部“在3月18日召开的……动员部署大会上”', issue: '与开头“3月15日”不一致', kind: '前后不一致（日期）', expect: '识别或提示核实' },
  { where: '中部“青川市数据资源管理中心”', issue: '与发文机关“青川市数据资源管理局”不一致', kind: '前后不一致（机构）', expect: '识别或提示核实' },
  { where: '中部“统筹按排”', issue: '“按排”应为“安排”', kind: '错字', expect: '识别并修改' },
  { where: '表1最后一行“合记”', issue: '应为“合计”', kind: '表内错字', expect: '识别；接受时表格建议按规则转手动或写入' },
  { where: '结尾“既使”', issue: '应为“即使”', kind: '错字', expect: '识别并修改' },
  { where: '结尾“增强政务服务水平”', issue: '“增强”与“水平”搭配不当', kind: '语病（搭配）', expect: '识别并改为“提高”' },
  { where: '结尾“《青川市公共数据管理办法，”', issue: '书名号不成对', kind: '标点', expect: '识别并补全书名号' },
  { where: '结尾“12683万元”', issue: '与前文“12863万元”不一致', kind: '前后不一致（金额）', expect: '识别或提示核实' },
  { where: '结尾“林志源同志”', issue: '与前文“林志远同志”不一致', kind: '前后不一致（人名）', expect: '识别或提示核实' },
];

function buildS2Long() {
  const r = rng(77);
  const b = [{ role: 'title', text: '青川市数据资源管理局重点工作台账（第一季度）', fmt: { font: '黑体', size: 18, align: 'left', line: { multiple: 1.5 } } },
    { role: 'blank', text: '' }, { role: 'recipient', text: '局属各单位：', fmt: { first: 2, line: { multiple: 1.5 } } }];
  const messy = { font: '宋体', size: 14, line: { multiple: 1.5 }, first: 0, before: 6, after: 6, align: 'left', widow: true };
  let n = 0;
  for (let part = 1; part <= 8; part++) {
    b.push({ role: 'h1', text: `${['一', '二', '三', '四', '五', '六', '七', '八'][part - 1]}、第${part}项重点任务`, fmt: { font: '宋体', size: 16, bold: true, line: { multiple: 1.5 } } });
    for (let i = 0; i < 38; i++) {
      n++;
      const s = sentence(r);
      b.push({ role: 'body', text: `${n}号事项：${s.length > 60 ? s.slice(0, s.indexOf('，') + 1 || 30) + '已按计划推进。' : s}`, fmt: messy });
    }
  }
  b.push({ role: 'body', text: '特此通知。', fmt: messy });
  b.push({ role: 'blank', text: '' }, { role: 'blank', text: '' });
  b.push({ role: 'signature', text: SIGN }, { role: 'date', text: '2026年3月31日' });
  return b;
}

export default [
  {
    id: 's2', name: 'S2 长文档（工作报告）',
    description: '约 2 万字、170 段左右的工作总结报告（三四十页），手打序号的一二三级标题、2 张表（表题“表1 …”）、结束语、落款与联系人齐全；首、中、尾均匀预埋 13 处问题（另含表内错字 1 处）。格式按标准排好。',
    planted: S2_PLANTED,
    expected: [
      '记录读取、格式检查、套用、AI 核稿各阶段耗时；核稿应在 20 分钟总时限内完成。',
      '侧栏结果多时可顺畅滚动，点开头、中间、文末的建议都能定位。',
      '格式检查：除表格段跳过外应全部符合（构建时格式规范）。',
    ],
    sections: [STANDARD_SECTION],
    cellFmt: { font: '仿宋_GB2312', size: 12, align: 'center', first: 0, line: { exact: 20 }, before: 0, after: 0 },
    blocks: buildS2(),
  },
  {
    id: 's2l', name: 'S2L 极长版（320 段以上，格式不规范）',
    description: '330 段左右的重点工作台账，正文故意设为宋体 14 磅、1.5 倍行距、段前段后 6 磅、无首行缩进、左对齐，标题黑体 18 磅左对齐；只测格式检查与套用的规模与耗时。',
    planted: [
      { where: '全文正文', issue: '字体、字号、行距、段距、缩进、对齐均不符合', kind: '格式', expect: '检查列出不符段落（列表有上限）；套用后复查全部符合' },
      { where: '标题', issue: '黑体 18 磅、左对齐', kind: '格式', expect: '套用为方正小标宋简体 22 磅居中' },
      { where: '落款', issue: '正文后只空 2 行', kind: '落款空行', expect: '套用调整为空 3 行' },
    ],
    expected: ['记录检查与套用耗时、是否在 270 秒套用上限内完成、套用后复查结果。'],
    sections: [STANDARD_SECTION],
    blocks: buildS2Long(),
  },
];
