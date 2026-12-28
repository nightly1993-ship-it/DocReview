// UTF-16 boundary tests for the raw HTML paste path. The editor retains a final
// empty paragraph. Verify actual length before testing, never send a long case.
function make(size, id) {
  const blocks = [
    { role: 'title', text: '关于服务站巡回检查工作的报告' },
    { role: 'blank', text: '' },
    { role: 'recipient', text: '市公共服务局：' },
  ];
  const sites = ['北河', '东园', '南桥', '西岭', '中街'];
  let remaining = size - 1 - blocks.reduce((n,p) => n + p.text.length + 1, 0);
  for (let i = 1; remaining > 120; i++) {
    const text = `第${i}批由${sites[i % sites.length]}站负责，共核对${20 + i % 13}份申请。本批退回${i % 3}份补充证明，其余材料当日完成登记。请复核组在核实纸质记录和系统数据一致后，把办理情况写入总表。`;
    blocks.push({ text });
    remaining -= text.length + 1;
  }
  const end = '文末核对记录如下。';
  const marker = '编号校验完毕。';
  const count = remaining - end.length - marker.length - 1;
  if (count < 1) throw new Error('length');
  blocks.push({text: end + '甲乙丙丁戊己庚辛壬癸'.repeat(13).slice(0,count) + marker});
  return { id, name: `原始粘贴后 ${size} 字符的长稿`, blocks, track:true,
    description:'按原始 HTML 粘贴，保留末尾空段。若去掉这个空段，全文将短一个字符。核对侧栏计数和核稿入口，不发送模型请求。',
    expected:[size === 20000 ? '达到上限时允许发起核稿。' : '超出一个字符时阻止发送，仍可检查版式。'] };
}
export default [make(20000,'s10'), make(20001,'s10a')];
