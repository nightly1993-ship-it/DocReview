// S7b 超长单段（约 2300 字）里两处明显错字，用于真机验证 2026-11-06 用户决定第 3 项：
// 同段建议合成一张卡会超过单次 2048 字上限时，各条建议各自成卡、可分别接受。全部虚构。
import { STANDARD_SECTION } from './common.mjs';

const longParagraph = (() => {
  const parts = ['本次专项检查覆盖全市各区县和市直单位，', '检查组采取听取汇报、查阅资料、实地查看和随机抽查相结合的方式，',
    '重点核查数据归集、共享交换、开放利用和安全保护等环节的制度建设与落实情况，', '对发现的问题逐项登记并反馈责任单位，'];
  let text = '';
  for (let i = 0; text.length < 2300; i++) text += `${parts[i % parts.length]}${i % 4 === 3 ? `第${Math.floor(i / 4) + 1}轮核查共形成问题清单${12 + (i % 7)}项。` : ''}`;
  const nth = (s, find, n, repl) => { let at = -1; for (let k = 0; k < n; k++) at = s.indexOf(find, at + 1); return s.slice(0, at) + repl + s.slice(at + find.length); };
  return nth(nth(text.replace(/，$/u, '。'), '共享交换', 2, '共亨交换'), '反馈责任单位', 7, '反溃责任单位');
})();

export default {
  id: 's7b', name: 'S7b 超长单段内两处错字',
  description: '一份情况通报，正文主体是一段约 2300 字的长段，其中第 2 轮“共享交换”误为“共亨交换”、第 7 轮“反馈责任单位”误为“反溃责任单位”。',
  planted: [
    { where: '长段第 2 轮“共亨交换”', issue: '错字（享→亨）', kind: '错别字', expect: 'AI 建议改正；与同段另一条各自成卡（合卡会超过 2048 字），可单独接受' },
    { where: '长段第 7 轮“反溃责任单位”', issue: '错字（馈→溃）', kind: '错别字', expect: '同上' },
  ],
  expected: ['同一超长段内的两条建议各自成卡、都可接受（参与一键接受），不再整张转手动。'],
  sections: [STANDARD_SECTION],
  blocks: [
    { role: 'title', text: '关于数据共享专项检查情况的通报' },
    { role: 'blank', text: '' },
    { role: 'recipient', text: '各区县数据管理部门：' },
    { role: 'body', text: longParagraph },
    { role: 'body', text: '特此通报。' },
    { role: 'blank', text: '' },
    { role: 'blank', text: '' },
    { role: 'blank', text: '' },
    { role: 'signature', text: '青川市数据资源管理局' },
    { role: 'date', text: '2026年11月6日' },
  ],
};
