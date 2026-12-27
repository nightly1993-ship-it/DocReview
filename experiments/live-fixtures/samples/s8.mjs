// S8 极端情况：空文档、只有一张表、只有标题、全部为自动编号段。全部虚构。
import { STANDARD_SECTION, OFFICIAL_LEVELS } from './common.mjs';

const base = { sections: [STANDARD_SECTION], planted: [] };
export default [
  {
    ...base, id: 's8a', name: 'S8a 空文档', description: '正文为空（只有一个段落标记）。',
    expected: ['读取提示没有正文；核稿按钮不可用并说明原因；格式检查与套用不报错、不写入。'],
    blocks: [{ role: 'blank', text: '' }],
  },
  {
    ...base, id: 's8b', name: 'S8b 只有一张表', description: '正文只有一张 3×3 表格（表后必有一个空段）。',
    expected: ['读取与核稿只含表内文字；格式检查跳过表格段；套用可做表格适应页宽或说明跳过。'],
    cellFmt: { font: '仿宋_GB2312', size: 12, align: 'center', first: 0, line: { exact: 20 }, before: 0, after: 0 },
    blocks: [{ table: { rows: [['项目', '负责人', '完成时间'], ['数据普查', '张敏', '2026年12月'], ['标准修订', '李强', '2027年3月']] } },
      { role: 'blank', text: '' }],
  },
  {
    ...base, id: 's8c', name: 'S8c 只有标题', description: '正文只有一行公文标题。',
    expected: ['格式检查只检查标题；没有落款时不报落款空行；核稿可运行。'],
    blocks: [{ role: 'title', text: '关于开展数据安全宣传周活动的通知' }],
  },
  {
    ...base, id: 's8d', name: 'S8d 全部为自动编号段', description: '每一段都是同一多级列表的自动编号，最后一段也是编号段。',
    lists: { l0: { levels: OFFICIAL_LEVELS } },
    planted: [{ where: '最后一段“（三）”', issue: '全文最后一段是自动编号段', kind: '编号', expect: '编号修改卡转换到最后一段时不卡死编辑器（本次修复）' }],
    expected: ['识别全部自动编号；编号修改卡对最后一段也能正常转换。'],
    blocks: [
      { role: 'h1', text: '工作目标', list: { id: 'l0', level: 1 } },
      { role: 'h2', text: '提升数据质量', list: { id: 'l0', level: 2 } },
      { role: 'h2', text: '扩大共享范围', list: { id: 'l0', level: 2 } },
      { role: 'h1', text: '重点任务', list: { id: 'l0', level: 1 } },
      { role: 'h2', text: '完善标准体系', list: { id: 'l0', level: 2 } },
      { role: 'h2', text: '强化安全保障', list: { id: 'l0', level: 2 } },
      { role: 'h2', text: '加强考核评价', list: { id: 'l0', level: 2 } },
    ],
  },
];
