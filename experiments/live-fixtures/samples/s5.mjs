// S5 修订痕迹：以 S1 为基线（修订关闭构建并保存），再开启修订做删词、错字替换、标题插字、删一句、
// 整段删除（含段落标记）、插入段落和空行、同段多处删除。修订编辑用构建器 op 'edits'。全部虚构。
import s1 from './s1.mjs';

// 修订编辑：find 为可见文字（'\n' 代表段落标记），从 find 起 offset 处替换 length 个字为 replace。
const EDITS = [
  { find: '有效防范和遏制', length: 2, replace: '', note: '删词“有效”' },
  { find: '在全市范围内开展冬季', offset: 6, length: 2, replace: '开战', note: '错字替换“开展”→“开战”' },
  { find: '一、检查范围', offset: 2, length: 2, replace: '检查的', note: '标题插字“检查”→“检查的”' },
  { find: '现将有关事项通知如下。', replace: '', note: '删一句' },
  { find: '各单位请于2026年12月20日前将检查情况书面报送市消防安全委员会办公室。\n', replace: '', note: '整段删除（含段落标记）' },
  { find: '三、工作要求', length: 1, replace: '（三）疏散演练是否按要求开展。重点检查人员密集场所组织疏散演练的情况。\n\n三', note: '插入段落和空行' },
  { find: '各区县人民政府和市直各单位的办公场所', offset: 3, length: 4, replace: '', note: '同段第一处删除“人民政府”' },
  { find: '高层建筑和大型商业综合体', offset: 5, length: 2, replace: '', note: '同段第二处删除“大型”' },
];

const applyVisible = (text, edits) => edits.reduce((t, e) => {
  const at = t.indexOf(e.find);
  if (at < 0) throw new Error(`edit not found: ${e.note}`);
  const start = at + (e.offset ?? 0);
  const end = e.length !== undefined ? start + e.length : at + e.find.length;
  return t.slice(0, start) + e.replace + t.slice(end);
}, text);

const baseText = s1.blocks.map((b) => b.text).join('\n');
const afterText = applyVisible(baseText, EDITS);

export default {
  ...s1,
  id: 's5', name: 'S5 修订痕迹（以 S1 为基线）',
  description: '先按 S1 建基线并保存（修订关闭），再开启修订做 8 处编辑：删词、错字替换（制造“开战”错字）、标题插字、删一句、整段删除（含段落标记）、插入一段和一个空行、同段两处删除。分别在最终状态视图和显示痕迹视图下测试。',
  planted: [
    { where: '“开战冬季消防安全检查”', issue: '修订中替换出的错字', kind: '错字（修订后可见）', expect: 'AI 识别“开战”；接受时逐处写入、不重写中间文字' },
    { where: '已删除的“有效”“现将有关事项通知如下。”等', issue: '已删除修订文字', kind: '修订', expect: '不进入核稿与格式检查；定位跳过隐藏文字' },
    { where: '整段删除的“各单位请于……”', issue: '含段落标记的整段删除', kind: '修订', expect: '段号不计入；不影响落款空行判断' },
    { where: '新插入的“（三）疏散演练……”及空行', issue: '插入的段落与空行', kind: '修订', expect: '正常读取与检查' },
    { where: '“各区县和市直各单位的办公场所，以及辖区内的人员密集场所、高层建筑和商业综合体”', issue: '同段两处删除修订', kind: '修订', expect: '该段的建议可写入，原有删除痕迹保持' },
  ],
  expected: ['修订数随编辑增加；最终状态视图下读取与检查不含已删文字；显示痕迹视图下检查、套用不受影响或给出明确提示。'],
  edits: EDITS,
  expectAfterEdits: { body: afterText.split('\n') },
};
