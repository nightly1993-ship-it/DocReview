// S3 多表格：表题、只有表头的表、合并单元格、表内错字与编号、紧贴正文或夹空行、跨页长表、
// 表内多段、超宽表、嵌套表。全部虚构。
import { STANDARD_SECTION } from './common.mjs';

const longRows = [['序号', '设备名称', '规格型号', '数量', '单价（元）', '使用部门']];
const DEVICES = ['台式计算机', '笔记本电脑', '激光打印机', '扫描仪', '投影仪', '交换机', '无线接入点', '会议平板', '碎纸机', '复印机'];
for (let i = 1; i <= 36; i++) {
  longRows.push([String(i), DEVICES[i % DEVICES.length], `QC-${2000 + i}`, String(1 + (i % 4)), String(3200 + i * 150), ['办公室', '财务处', '信息中心', '档案室'][i % 4]]);
}
longRows[17][1] = '打印几'; // 表内错字

export default {
  id: 's3', name: 'S3 多表格',
  description: '一份含 5 张表的采购报告：普通表（表题“表1：”、表头合并、表内编号“1.”、表内多段“购置↵时间”）、只有表头的表、跨页长表（37 行，含纵向合并）、超宽表（宽于版心）、嵌套表；表格前后有紧贴正文的，也有夹空行的。',
  planted: [
    { where: '表1 第3行“办公设备”格', issue: '“办工设备”错字', kind: '表内错字', expect: 'AI 核稿识别；表格内建议的接受按表格规则处理（写入或转手动并说明）' },
    { where: '表3 第18行', issue: '“打印几”应为“打印机”', kind: '表内错字', expect: '同上' },
    { where: '表1 表题', issue: '“表1：”使用全角冒号且应居中', kind: '表题格式', expect: '检查与套用：表题居中、不缩进；表内段落不按正文套用' },
    { where: '表2', issue: '只有表头一行', kind: '结构', expect: '不报错；表格适应页宽可处理或说明' },
    { where: '表4', issue: '表格宽于版心（约 600 磅）', kind: '表格宽度', expect: '套用时表格适应页面宽度' },
    { where: '表5', issue: '嵌套表格', kind: '特殊结构', expect: '套用跳过并提示，不改动' },
  ],
  expected: ['表格段落不计入正文检查；表题按“居中、0 字缩进”检查与套用；能处理的表格适应页宽，特殊结构跳过并说明。'],
  sections: [STANDARD_SECTION],
  cellFmt: { font: '仿宋_GB2312', size: 12, align: 'center', first: 0, line: { exact: 20 }, before: 0, after: 0 },
  blocks: [
    { role: 'title', text: '关于2026年度办公设备集中采购情况的报告' },
    { role: 'blank', text: '' },
    { role: 'recipient', text: '局领导：' },
    { role: 'body', text: '根据年度预算安排，办公室组织开展了2026年度办公设备集中采购工作。现将采购计划和执行情况报告如下。' },
    { role: 'h1', text: '一、采购计划' },
    { role: 'body', text: '年度采购计划共涉及设备5类，预算总额48.6万元，具体见表1。' },
    { role: 'caption', text: '表1：2026年度办公设备采购计划' },
    { table: { rows: [
      [{ text: '类别', colspan: 2 }, '数量', '预算（万元）', { paras: ['购置', '时间'] }],
      ['1.', '计算机类', '40', '24.0', '3月'],
      ['2.', '办工设备', '25', '12.5', '4月'],
      ['3.', '网络设备', '12', '8.1', '5月'],
      ['4.', '会议设备', '3', '4.0', '6月'],
    ] } },
    { role: 'body', text: '上述计划已经局务会审议通过。' },
    { role: 'caption', text: '表2 采购执行情况汇总（待填写）' },
    { table: { rows: [['序号', '采购项目', '合同金额（万元）', '供应商', '验收情况']] } },
    { role: 'blank', text: '' },
    { role: 'h1', text: '二、执行情况' },
    { role: 'body', text: '截至2026年10月底，已完成采购设备144台（套），执行进度符合计划安排，详细清单见表3。' },
    { role: 'caption', text: '表3 已采购设备清单' },
    { table: { rows: longRows.map((row, i) => (i === 1 ? [row[0], { text: row[1], rowspan: 2 }, ...row.slice(2)] : i === 2 ? [row[0], null, ...row.slice(2)] : row)) } },
    { role: 'body', text: '各使用部门已完成设备领用登记，固定资产卡片同步更新。' },
    { role: 'blank', text: '' },
    { role: 'caption', text: '表4 分部门设备配置对比' },
    { table: { widthPt: 620, rows: [
      ['部门', '计算机（台）', '笔记本（台）', '打印机（台）', '扫描仪（台）', '投影仪（台）', '交换机（台）', '会议平板（台）', '备注'],
      ['办公室', '12', '4', '3', '1', '1', '2', '1', '含综合科'],
      ['财务处', '8', '2', '2', '1', '0', '1', '0', '—'],
      ['信息中心', '15', '6', '2', '1', '1', '6', '1', '含机房'],
    ].map(row => row.map(cell => ({ text: cell, widthPt: 68 }))) } },
    { role: 'h1', text: '三、下一步工作' },
    { role: 'body', text: '下一步，将按程序完成剩余设备的采购和验收，并做好设备维护保养工作。' },
    { role: 'caption', text: '表5 维护责任分工' },
    { table: { rows: [
      [{ text: '综合维护', nested: { rows: [['日常巡检', '信息中心'], ['故障报修', '办公室']] } }, '责任处室'],
      ['资产盘点', '财务处'],
    ] } },
    { role: 'body', text: '特此报告。' },
    { role: 'blank', text: '' }, { role: 'blank', text: '' }, { role: 'blank', text: '' },
    { role: 'signature', text: '青川市数据资源管理局办公室' },
    { role: 'date', text: '2026年11月5日' },
  ],
};
