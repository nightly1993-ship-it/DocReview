// Real PNGs, not text placeholders. Each segment is one observation.
import { crc32, deflateSync } from 'node:zlib';
import { Buffer } from 'node:buffer';
import { STANDARD_SECTION } from './common.mjs';

function bars(values) {
  const width = 640, height = 152, stride = width * 3 + 1;
  const scan = Buffer.alloc(stride * height, 255);
  for (let y = 0; y < height; y++) {
    scan[y * stride] = 0;
    const i = Math.floor(y / 38);
    if (y % 38 < 4 || y % 38 > 33) continue;
    for (let x = 0; x < width; x++) {
      if (x % 32 > 28) continue;
      const rgb = x < values[i] * 32 ? [26, 87, 140] : [225, 232, 238];
      scan.set(rgb, y * stride + 1 + x * 3);
    }
  }
  const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const chunk = (key, data) => {
    const payload = Buffer.concat([Buffer.from(key), data]);
    return Buffer.concat([u32(data.length), payload, u32(crc32(payload))]);
  };
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(width), u32(height), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(scan)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
  return { png, width: 400, height: 95 };
}
const text = (text, role = 'body') => ({ role, text });
const pic = values => ({ text: '\u0001', role: 'raw', picture: bars(values) });
const section = { section: true };
const landscape = { ...STANDARD_SECTION, width: 297, height: 210 };
const summary = [['站点', '抽查数', '首轮通过', '复核通过', '待整改', '责任组'],
  ['东站', '20', '14', '18', '2', '设施组'], ['南站', '20', '18', '20', '0', '服务组'],
  ['西站', '20', '9', '15', '5', '设施组'], ['北站', '20', '12', '17', '3', '运行组'],
  ['合计', '80', '53', '70', '10', '联合复核组']];
export default [
  {
    id: 's9', name: 'S9 主文、两份附件、图表与横向中间节', track: true,
    description: '三节。主文有联合署名和附件说明。附件一是横向统计表，附件二含两张不同的内嵌 PNG 和对照表。图片前后各有正文。',
    sections: [STANDARD_SECTION, landscape, STANDARD_SECTION],
    blocks: [
      text('关于公共服务站点复核情况的通报', 'title'), text('', 'blank'), text('各服务站：','recipient'),
      text('本轮在东、南、西、北四站各抽查20项，首轮通过53项，复核后通过70项。尚有10项需要整改，其中西站5项。'),
      text('请责任组核对附表，逐项填写完成时间，并在复核记录中附上现场照片。'),
      text('附件：1.各站点抽查及复核情况统计表'), text('2.两轮检查结果对照图及整改分工'),
      text('','blank'), text('','blank'), text('','blank'), text('青禾市公共服务中心','signature'),
      text('青禾市设施维护中心','signature'), text('2026年12月28日','date'),
      section, text('附件1'), text('各站点抽查及复核情况统计表','caption'), { table: {rows:summary} },
      text('注：复核通过数包括首轮通过且复核未发现问题的项目。'),
      section, text('附件2'), text('两轮检查结果对照图及整改分工','caption'),
      text('图中每行代表一个站点，自上而下依次为东站、南站、西站、北站。每格代表一项，蓝色表示通过。'),
      pic([14,18,9,12]), text('图1　首轮通过项目数（14、18、9、12）','caption'),
      pic([18,20,15,17]), text('图2　复核通过项目数（18、20、15、17）','caption'),
      text('两轮检查之间新增17项通过。西站新增6项，仍有5项待整改。'),
      {table:{rows:[['责任组','整改内容','待整改项数'],['设施组','东站标识、西站照明','7'],['运行组','北站排队引导','3']]}},
      text('请勿遗漏附表后的复核记录。'),
    ],
    expected:['保留两张图、两张表和两处节分隔，检查附件后的段落能否定位。表格及图像相邻段不应丢失。'],
  },
  { id: 's9a', name:'S9a 只有图片', blocks:[pic([4,9,16,20])], expected:['不得把图片当作可以修改的文字。'] },
  { id:'s9b', name:'S9b 行内图片与重复上下文', track:true, blocks:[
    text('关于样点复查情况的说明','title'),text('','blank'),text('各服务站：','recipient'),text('请按期复核。'),
    {role:'raw', text:'首轮进度\u0001复核节点', picture:bars([4,9,16,20])},
    text('请按期复核。'),text('图后校验位置仅出现一次，请核对登记信悉。'),
    text('附件：'),text('1.复核记录表'),text('2.整改进度表'),
  ], expected:['图后独有的错字能够定位，重复句不误改。复查图片和前后文字是否保留。'] },
];
