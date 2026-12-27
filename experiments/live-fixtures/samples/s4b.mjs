// S4b 编号库自动编号与手打编号混用：一级标题用编辑器编号库“一、二、三、”（与工具栏同一路径，
// 编号后无跟随字符），中间夹手打“二、”，使其后的自动编号与之重号。用于真机验证编号修改卡
// （转文字编号后改号）。全部虚构。
import { STANDARD_SECTION } from './common.mjs';

const GALLERY = { id: 1, gallery: 2 }; // “一、二、三、”
export default {
  id: 's4b', name: 'S4b 编号库自动编号与手打编号混用',
  description: '一份通知，一级标题“总体要求”“保障措施”“工作要求”为编号库自动编号（一、二、三、），中间夹手打“二、主要任务”，自动编号“二、保障措施”与之重号、“三、工作要求”随之错位。',
  planted: [
    { where: '“二、保障措施”', issue: '自动编号与前面手打“二、”重号，应为“三、”', kind: '编号重号', expect: 'AI 建议改为“三、”，为编号修改卡；接受后同组自动编号转文字编号、该处改号，其余序号显示不变' },
    { where: '“三、工作要求”', issue: '随之错位，应为“四、”', kind: '编号错位', expect: '前一卡接受后按文字修改处理' },
  ],
  expected: ['编号修改卡单独接受，修订开启、最终状态视图下转换成功；转换后其余序号显示不变，页面不锁定。'],
  sections: [STANDARD_SECTION],
  blocks: [
    { role: 'title', text: '关于做好政务数据共享工作的通知' },
    { role: 'blank', text: '' },
    { role: 'recipient', text: '各区县数据管理部门：' },
    { role: 'body', text: '为推进政务数据共享，现就有关事项通知如下。' },
    { role: 'h1', text: '总体要求', expectLabel: '一、' },
    { role: 'body', text: '坚持统筹规划、分步实施，逐步实现数据按需共享。' },
    { role: 'h1', text: '二、主要任务' },
    { role: 'body', text: '建立数据共享目录，明确各部门共享责任和更新时限。' },
    { role: 'h1', text: '保障措施', expectLabel: '二、' },
    { role: 'body', text: '各单位要加强组织领导，确保各项工作落到实处。' },
    { role: 'h1', text: '工作要求', expectLabel: '三、' },
    { role: 'body', text: '请于12月15日前报送工作进展情况。' },
    { role: 'body', text: '特此通知。' },
    { role: 'blank', text: '' },
    { role: 'blank', text: '' },
    { role: 'blank', text: '' },
    { role: 'signature', text: '青川市数据资源管理局' },
    { role: 'date', text: '2026年11月6日' },
  ],
  numbering: [{ para: 5, apply: GALLERY }, { para: 9, apply: GALLERY }, { para: 11, apply: GALLERY }],
};
