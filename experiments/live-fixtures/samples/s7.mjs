// S7 边角情况：重复句段、中英文数字混排、特殊连字符与不换行空格、制表符、软回车、分页符与分节符、
// 多节不同页边距、图片所在段、大量连续空段、超过 2048 字的单段、误断段与该合段、无法确定改法的疑点。全部虚构。
import { STANDARD_SECTION } from './common.mjs';

const longParagraph = (() => {
  const parts = ['本次专项检查覆盖全市各区县和市直单位，', '检查组采取听取汇报、查阅资料、实地查看和随机抽查相结合的方式，',
    '重点核查数据归集、共享交换、开放利用和安全保护等环节的制度建设与落实情况，', '对发现的问题逐项登记并反馈责任单位，'];
  let text = '';
  for (let i = 0; text.length < 2300; i++) text += `${parts[i % parts.length]}${i % 4 === 3 ? `第${Math.floor(i / 4) + 1}轮核查共形成问题清单${12 + (i % 7)}项。` : ''}`;
  return text.replace(/，$/u, '。');
})();

export default {
  id: 's7', name: 'S7 边角情况',
  description: '一份情况通报，包含：完全重复的句子与段落、中英文数字混排、特殊连字符（U+2011）与不换行空格、制表符、软回车、分页符、分节符（第 2 节页边距不同）、图片所在段、8 个连续空段、超过 2048 字的单段、误断段（应合并）、一段写了两层意思（可拆分）、无法确定改法的疑点。',
  planted: [
    { where: '两处“请各单位高度重视，认真组织实施。”', issue: '完全重复的段落', kind: '重复', expect: '定位能区分两处（只选中对应段）；AI 可能提示重复' },
    { where: '“认真做好数据”｜“填报和审核工作。”', issue: '一句话被断成两段', kind: '误断段', expect: 'AI 建议合并；跨段写入按受控规则（≤4 段、≤2048 字）' },
    { where: '超长段（约 2300 字）', issue: '单段超过 2048 字', kind: '超长段', expect: '其中的建议可单处写入；跨段/整段替换超限时转手动并说明' },
    { where: '“编号为QC‑2026‑018”“王 明”', issue: '特殊连字符与不换行空格', kind: '特殊字符', expect: '读取、定位、写入不出错，不被当作半角错误' },
    { where: '图片所在段', issue: '段内有图片', kind: '特殊结构', expect: '读取正常；涉及该段的写入或套用跳过并说明' },
    { where: '第 2 节', issue: '页边距 25/25/30/30 毫米', kind: '页边距', expect: '格式检查“各节纸张与页边距”报第 2 节不符' },
    { where: '“根据第十五届市人大常委会第三十次会议决定”', issue: '无法从正文判断真伪的事实', kind: '核实提醒', expect: 'AI 只提示核实，不给改法，不参与一键接受' },
  ],
  expected: ['读取与检查不因分页符、分节符、软回车、制表符、图片出错；空段的行距段距照常检查。'],
  sections: [STANDARD_SECTION, { top: 25, bottom: 25, left: 30, right: 30 }],
  blocks: [
    { role: 'title', text: '关于2026年第三季度数据共享情况的通报' },
    { role: 'blank', text: '' },
    { role: 'recipient', text: '各区县数据管理部门：' },
    { role: 'body', text: '根据第十五届市人大常委会第三十次会议决定，现将第三季度数据共享情况通报如下。' },
    { role: 'body', text: '请各单位高度重视，认真组织实施。' },
    { role: 'body', text: '本季度共调用API接口3,215万次，峰值QPS达到1.2万，平均响应时间为86ms，较上季度下降12.4%。' },
    { role: 'body', text: '编号为QC‑2026‑018的项目已完成验收，项目负责人为王 明。' },
    { role: 'body', text: '统计口径\t数据来源\t更新频率' },
    { role: 'body', text: '第一阶段：完成数据归集\u000b第二阶段：开展质量治理' },
    { role: 'body', text: '各单位要按照统一部署，认真做好数据' },
    { role: 'body', text: '填报和审核工作。' },
    { role: 'body', text: '本季度数据共享总体平稳，部分单位存在数据更新不及时的问题需要整改，同时要加快推进公共数据开放平台二期建设并做好上线前的安全评估工作。' },
    { role: 'body', text: '请各单位高度重视，认真组织实施。' },
    { role: 'body', text: '数据共享情况如下图所示：\u0001' },
    { pagebreak: true },
    { role: 'h1', text: '一、检查发现的问题' },
    { role: 'body', text: longParagraph },
    { role: 'blank', text: '' }, { role: 'blank', text: '' }, { role: 'blank', text: '' }, { role: 'blank', text: '' },
    { role: 'blank', text: '' }, { role: 'blank', text: '' }, { role: 'blank', text: '' }, { role: 'blank', text: '' },
    { section: true },
    { role: 'h1', text: '二、下一步工作' },
    { role: 'body', text: '各单位要对照问题清单抓好整改，于2026年12月底前报送整改情况。' },
    { role: 'body', text: '特此通报。' },
    { role: 'blank', text: '' }, { role: 'blank', text: '' }, { role: 'blank', text: '' },
    { role: 'signature', text: '青川市数据资源管理局' },
    { role: 'date', text: '2026年11月5日' },
  ],
};
