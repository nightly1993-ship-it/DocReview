// 虚构测试材料。分别核对批量停止、忽略、修订后坐标、编号与表格边界。
import numbered from './s4c.mjs';
const body = text => ({ role: 'body', text });
const head = [
  { role: 'title', text: '关于开展便民服务站设备巡检工作的通知' },
  { role: 'blank', text: '' },
  { role: 'recipient', text: '各服务站：' },
];
const errors = [
  '为确保设备正常运转，现将有关事项通知如吓。',
  '请各站站长于周三前完成设备登计，并逐台核对设备编好。',
  '巡检人员应当认真认真填写巡检记录。',
  '北站应及时更焕老化的电源线。',
  '南站负责检察打印机的运行状况。',
  '东站务必按时上抱故障清单。',
  '西站应在维修结束后复和设备数量。',
  '中站须将维修凭证妥善保官。',
  '请各站对照清单逐项整该。',
  '巡检结果由办公室统一汇总，并于月底前存当。',
].map(body);
const broken = [...head, body('请各服务站于本周五前将设备清单报送至'), { role: 'blank', text: '' },
  body('市公共服务中心办公室。'), body('联系人及联系电话详见附件。'), body('附件：各站人员名册')];
export default [
  { id: 's11', name: '一键接受与停止', track: true,
    blocks: [...head, ...errors, body('本次共检查48台设备，其中正常运转40台，待维修6台。'), body('特此通知。')],
    expected: ['停止后不再派发下一条。主动再次接受时先复核。忽略项和核实提醒保持原样，修订不丢失。'] },
  { id: 's11a', name: '编号修改、表格和一键接受', track: true, lists: numbered.lists,
    blocks: [...numbered.blocks.slice(0, 12), ...errors.slice(1, 5),
      { table: { rows: [['责任单位', '检查事项'], ['北站', '设备保养记绿'], ['南站', '配件采够']] } },
      body('填报后由办公室复合各站数据。'), ...numbered.blocks.slice(12)],
    expected: ['一键接受不转换自动编号。检查表内唯一错字及表后定位，核对行列、单元格和编号未错位。'] },
  { id: 's11b', name: '误断段与跨段修订', track: true,
    blocks: [...head, body('请各站对所有设备逐一进行检'), body('查，并在巡检记录上签字。'),
      body('本次检查不收取任何费用。'), body('登记时须写明设备的购置日'), body('期和保管人姓名。'),
      body('巡检报告请于本周五前交至办公室。'), body('特此通知。')],
    expected: ['如有建议合段，核对仅预期段标发生变化，后续段落可定位。'] },
  { id: 's11c', name: '短句中误插空行', track: true,
    blocks: broken,
    expected: ['若有逐字匹配的合段建议，核对被删段标和后续段落。未生成可写卡片时不能推断写入结果。'] },
  { id: 's11d', name: '短句中误插空行，预设固定行距', track: true, pasteExactLine: 28, blocks: broken,
    expected: ['控制正文变量，核对三段行距均为 28 磅时能否安全合段，保留修订。'] },
];
