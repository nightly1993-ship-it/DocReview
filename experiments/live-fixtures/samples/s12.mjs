import report from './s3.mjs';
import notice from './s6.mjs';

const intro = [
  { role: 'title', text: '关于复核设备维护情况的报告' },
  { role: 'blank', text: '' },
  { role: 'recipient', text: '市行政服务局：' },
  { role: 'body', text: '我单位对各站点设备逐一复核，现将维护分工报告如下。' },
];
const nested = report.blocks.filter(b => b.table).at(-1);
const appendix = notice.blocks.slice(notice.blocks.findIndex(b => b.text?.startsWith('附件：')));
export default [
  { id: 's12', name: '嵌套表和附件间空行', track: true,
    blocks: [...intro, nested, { text: '各站点于周五前报送复核结果。' }, ...appendix],
    expected: ['核对外表版心宽度和内表原始网格，核对附件间的空行修订及后续两行的首字位置。'] },
  { id: 's12a', name: '正文内的独立嵌套表', track: true,
    blocks: [...intro, nested, { text: '特此报告。' }],
    expected: ['保留内表、嵌套层级、表中文字和表后段落。'] },
  { id: 's12b', name: '连续两个附件空行与修订', track: true,
    blocks: [...intro, appendix[0], { text: '' }, ...appendix.slice(1)],
    expected: ['删除两个空行产生的隐藏段标仍保留，附件序号位置一致。'] },
];
