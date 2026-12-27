// S7c 内容不重复的超长单段（约 2300 字）里两处明显错字。S7b 的长段是同四句循环，模型会提“删去重复”
// 的大段改写并与错字建议冲突；本样本逐句不同，用于验证不冲突时同段建议各自成卡（用户决定第 3 项）。全部虚构。
import { STANDARD_SECTION } from './common.mjs';

const longParagraph = (() => {
  const places = ['东城区', '西城区', '南湖区', '北岸区', '青山区', '白沙区', '金川县', '石门县', '临江县', '柳溪县', '松岭县', '桃源县'];
  const units = ['市发展改革委', '市教育局', '市公安局', '市民政局', '市财政局', '市人社局', '市自然资源局', '市生态环境局', '市住建局', '市交通运输局', '市水务局', '市农业农村局'];
  const templates = [
    (p, n, m) => `${p}已完成${n}个业务系统的数据目录梳理，接入共享平台的数据项达到${m}个，并按期报送了整改台账。`,
    (u, n, m) => `${u}围绕高频事项开放了${n}类数据接口，月均调用约${m}万次，但部分接口的更新频率仍低于要求。`,
    (p, n) => `${p}在核查中发现${n}条重复登记的法人信息，已会同市场监管部门逐条比对并完成清理。`,
    (u, n, m) => `${u}建立了数据质量责任清单，把${n}项校核规则嵌入日常填报流程，退回率比上季度下降${m}个百分点。`,
    (p, n, m) => `${p}针对基层反映的多头填报问题合并了${n}张报表，平均每月为社区减少填报约${m}小时。`,
    (u, n, m) => `${u}对存量的${n}个历史数据库开展安全评估，发现弱口令和权限过宽问题${m}处，均已限期整改。`,
  ];
  const out = [];
  for (let i = 0; out.join('').length < 2300; i++) {
    const who = i % 2 === 0 ? places[(i / 2) % places.length] : units[((i - 1) / 2) % units.length];
    out.push(templates[i % templates.length](who, 3 + (i * 7) % 17, 5 + (i * 11) % 23));
  }
  const text = out.join('');
  const once = (s, find, n, repl) => { let at = -1; for (let k = 0; k < n; k++) at = s.indexOf(find, at + 1); return s.slice(0, at) + repl + s.slice(at + find.length); };
  return once(once(text, '共享平台', 2, '共亨平台'), '限期整改', 4, '限期整该');
})();

export default {
  id: 's7c', name: 'S7c 不重复的超长单段内两处错字',
  description: '一份情况通报，正文主体是一段约 2300 字、逐句不同的长段，其中一处“共享平台”误为“共亨平台”、一处“限期整改”误为“限期整该”。',
  planted: [
    { where: '长段中的“共亨平台”', issue: '错字（享→亨）', kind: '错别字', expect: 'AI 建议改正；与同段另一条各自成卡（合卡会超过 2048 字），可单独接受' },
    { where: '长段中的“限期整该”', issue: '错字（改→该）', kind: '错别字', expect: '同上' },
  ],
  expected: ['同一超长段内互不冲突的建议各自成卡、都可接受（参与一键接受），不再整张转手动。'],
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
