// S4c 与 S4b 内容相同，但一级标题用粘贴得到的多级列表（Word 剪贴板格式 mso-list，编号后跟制表符），
// 用于真机验证编号修改卡在“编号后为制表符”的列表上转文字编号（2026-11-06 用户决定第 1 项）。全部虚构。
import { STANDARD_SECTION, OFFICIAL_LEVELS } from './common.mjs';

const L = (id, level) => ({ id, level });
export default {
  id: 's4c', name: 'S4c 粘贴列表（制表符跟随）与手打编号混用',
  description: '与 S4b 相同的通知，一级标题“总体要求”“保障措施”“工作要求”为粘贴得到的自动编号（编号后跟制表符），中间夹手打“二、主要任务”，自动编号“二、保障措施”与之重号、“三、工作要求”随之错位。',
  lists: { l0: { levels: OFFICIAL_LEVELS } },
  planted: [
    { where: '“二、保障措施”', issue: '自动编号与前面手打“二、”重号，应为“三、”', kind: '编号重号', expect: 'AI 建议改为“三、”，为编号修改卡；接受后同组自动编号转文字编号（制表符跟随按无分隔写入）、缩进不变，该处改号' },
    { where: '“三、工作要求”', issue: '随之错位，应为“四、”', kind: '编号错位', expect: '前一卡接受后按文字修改处理' },
  ],
  expected: ['编号修改卡单独接受，修订开启、最终状态视图下转换成功；转换后其余序号显示不变、缩进不变，页面不锁定。'],
  sections: [STANDARD_SECTION],
  blocks: [
    { role: 'title', text: '关于做好政务数据共享工作的通知' },
    { role: 'blank', text: '' },
    { role: 'recipient', text: '各区县数据管理部门：' },
    { role: 'body', text: '为推进政务数据共享，现就有关事项通知如下。' },
    { role: 'h1', text: '总体要求', list: L('l0', 1) },
    { role: 'body', text: '坚持统筹规划、分步实施，逐步实现数据按需共享。' },
    { role: 'h1', text: '二、主要任务' },
    { role: 'body', text: '建立数据共享目录，明确各部门共享责任和更新时限。' },
    { role: 'h1', text: '保障措施', list: L('l0', 1) },
    { role: 'body', text: '各单位要加强组织领导，确保各项工作落到实处。' },
    { role: 'h1', text: '工作要求', list: L('l0', 1) },
    { role: 'body', text: '请于12月15日前报送工作进展情况。' },
    { role: 'body', text: '特此通知。' },
    { role: 'blank', text: '' },
    { role: 'blank', text: '' },
    { role: 'blank', text: '' },
    { role: 'signature', text: '青川市数据资源管理局' },
    { role: 'date', text: '2026年11月6日' },
  ],
};
