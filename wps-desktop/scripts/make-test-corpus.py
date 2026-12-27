"""Synthetic test corpus for the DocReview WPS desktop add-in (docreview-test-*.docx).

Each document targets one structure the add-in must handle safely. Typos used by
the mock review: 文挡→文档, 贯切→贯彻, 既使→即使, 按排→安排, 部暑→部署.
Usage: python3 -I wps-desktop/scripts/make-test-corpus.py OUTPUT_DIR（输出目录放在仓库外，例如 /tmp）
"""
import os
import sys
import zipfile

W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
FONT = '仿宋_GB2312'


def rpr(east=FONT, size=32, bold=False):
    b = '<w:b/>' if bold else ''
    return f'<w:rPr><w:rFonts w:ascii="{east}" w:hAnsi="{east}" w:eastAsia="{east}"/>{b}<w:sz w:val="{size}"/><w:szCs w:val="{size}"/></w:rPr>'


def run(text, east=FONT, size=32, bold=False):
    return f'<w:r>{rpr(east, size, bold)}<w:t xml:space="preserve">{text}</w:t></w:r>'


def ppr(jc='both', first=200, right=0, num=None, extra=''):
    ind = f'<w:ind w:firstLineChars="{first}" w:firstLine="{first * 32 // 10 if first else 0}" w:rightChars="{right}" w:right="{right * 32 // 10 if right else 0}"/>'
    numpr = f'<w:numPr><w:ilvl w:val="{num[1]}"/><w:numId w:val="{num[0]}"/></w:numPr>' if num else ''
    return (f'<w:pPr>{numpr}<w:widowControl w:val="0"/><w:spacing w:before="0" w:beforeLines="0" w:beforeAutospacing="0" '
            f'w:after="0" w:afterLines="0" w:afterAutospacing="0" w:line="560" w:lineRule="exact"/>{ind}<w:jc w:val="{jc}"/>{extra}</w:pPr>')


def para(content='', **kw):
    body = content if content.startswith('<') or content == '' else run(content)
    return f'<w:p>{ppr(**kw)}{body}</w:p>'


def title(text):
    return f'<w:p>{ppr(jc="center", first=0)}{run(text, "方正小标宋简体", 44)}</w:p>'


def signature(org='某某办公室', date='2026年10月19日'):
    return ''.join([para('', first=200)] * 3) + para(org, jc='right', first=0, right=500) + para(date, jc='right', first=0, right=400)


def table(rows):
    cells = ''.join('<w:tr>' + ''.join(f'<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>{para(c, first=0, jc="left")}</w:tc>' for c in r) + '</w:tr>' for r in rows)
    return ('<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>'
            '<w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/>'
            '<w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/>'
            f'</w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>{cells}</w:tbl>')


SECT = ('<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
        '<w:pgMar w:top="2098" w:right="1474" w:bottom="1984" w:left="1588" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr>')

NUMBERING = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="{W}">'
             '<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="multilevel"/>'
             '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="chineseCounting"/><w:lvlText w:val="%1、"/><w:suff w:val="nothing"/>'
             f'<w:pPr><w:ind w:left="0" w:firstLine="640"/></w:pPr>{rpr("黑体")}</w:lvl>'
             '<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="chineseCounting"/><w:lvlText w:val="（%2）"/><w:suff w:val="nothing"/>'
             f'<w:pPr><w:ind w:left="0" w:firstLine="640"/></w:pPr>{rpr("楷体_GB2312")}</w:lvl>'
             '</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>')


def write(path, body, numbering=False, sect=SECT, settings=None):
    doc = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="{W}">'
           f'<w:body>{body}{sect}</w:body></w:document>')
    overrides = '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    if numbering:
        overrides += '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'
    if settings:
        overrides += '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>'
    ct = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
          f'<Default Extension="xml" ContentType="application/xml"/>{overrides}</Types>')
    rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', ct)
        z.writestr('_rels/.rels', rels)
        z.writestr('word/document.xml', doc)
        parts = ''
        if numbering:
            z.writestr('word/numbering.xml', numbering if isinstance(numbering, str) else NUMBERING)
            parts += '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>'
        if settings:
            z.writestr('word/settings.xml', f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="{W}">{settings}</w:settings>')
            parts += '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>'
        if parts:
            z.writestr('word/_rels/document.xml.rels',
                       '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                       f'{parts}</Relationships>')


def main(out):
    os.makedirs(out, exist_ok=True)
    common_head = title('关于开展桌面版综合测试的通知') + para('各部门：', jc='left', first=0)
    docs = {
        # 1. Plain body with several typos across paragraphs, one repeated phrase.
        'docreview-test-1-plain.docx': (common_head
            + para('为检验桌面版功能，现将本次测试文挡的有关事项通知如下。')
            + para('请各部门认真学习贯切文件精神，按排专人负责。')
            + para('既使工作繁忙，也要按时完成。')
            + para('特此通知。') + signature(), False),
        # 2. Typos inside a table and right next to it.
        'docreview-test-2-table.docx': (common_head
            + para('下表列出各部门测试文挡的提交要求。')
            + table([['部门', '要求'], ['办公室', '按排专人提交文挡'], ['财务部', '贯切执行']])
            + para('请认真部暑落实。') + para('特此通知。') + signature(), False),
        # 3. Existing tracked changes (an insertion and a deletion) plus a typo elsewhere.
        'docreview-test-3-revisions.docx': (common_head
            + '<w:p>' + ppr() + run('本次测试')
            + '<w:ins w:id="1" w:author="测试" w:date="2026-10-19T00:00:00Z">' + run('新增的') + '</w:ins>'
            + '<w:del w:id="2" w:author="测试" w:date="2026-10-19T00:00:00Z"><w:r>' + rpr() + '<w:delText>被删除的</w:delText></w:r></w:del>'
            + run('文挡由办公室统一印发。') + '</w:p>'
            + para('请各部门认真学习贯切文件精神。') + para('特此通知。') + signature(), False),
        # 4. Automatic numbering headings (一、 /（一）) and a typo in a numbered heading.
        'docreview-test-4-numbering.docx': (common_head
            + para('为做好测试工作，现通知如下。')
            + para(run('总体按排', '黑体'), jc='left', first=200, num=(1, 0))
            + para(run('工作目标', '楷体_GB2312'), jc='left', first=200, num=(1, 1))
            + para('请各部门认真学习贯切文件精神。')
            + para(run('组织部暑', '黑体'), jc='left', first=200, num=(1, 0))
            + para('特此通知。') + signature(), True),
        # 5. Mixed formatting inside a sentence and a date field.
        'docreview-test-5-mixed.docx': (common_head
            + para(run('请各部门') + run('认真学习', bold=True) + run('贯切文件精神。'))
            + para(run('测试文挡已于') + '<w:fldSimple w:instr=" DATE \\@ &quot;yyyy年M月d日&quot; ">' + run('2026年10月19日') + '</w:fldSimple>' + run('印发。'))
            + para('特此通知。') + signature(), False),
    }
    for name, (body, numbering) in docs.items():
        write(os.path.join(out, name), body, numbering)
    # 6. Two sections, the second with wrong margins and landscape-like size.
    second = ('<w:p><w:pPr><w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
              '<w:pgMar w:top="2098" w:right="1474" w:bottom="1984" w:left="1588" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:pPr></w:p>')
    bad_sect = ('<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
                '<w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr>')
    write(os.path.join(out, 'docreview-test-6-sections.docx'),
          common_head + para('第一节正文，测试文挡。') + second + para('第二节正文，页边距不符合要求。') + para('特此通知。') + signature(),
          sect=bad_sect)
    # 8. Blank lines and spaces the text steps of the apply must fix.
    write(os.path.join(out, 'docreview-test-8-spacing.docx'),
          para('') + para('') + title('关于开展桌面版空行与空格测试的通知') + para('各部门：', jc='left', first=0)
          + para('　　为检验空行与空格的处理，现通知如下。') + para('')
          + para('特此通知。') + para('')
          + para('某某办公室   ', jc='right', first=0, right=500) + para('')
          + para('  2026年10月19日 ', jc='right', first=0, right=400) + para('（联系人：张三）  '))
    # 9. Two-line title with surplus blank lines below it (the apply keeps exactly one).
    write(os.path.join(out, 'docreview-test-9-title-gap.docx'),
          title('关于开展桌面版标题与正文间距测试工作') + title('有关事项的通知') + para('') + para('') + para('')
          + para('各部门：', jc='left', first=0) + para('为检验标题下方空行的处理，现通知如下。')
          + para('特此通知。') + signature())
    # 11. A numbering chain (一、二、（一）三、) for number changes: the items after 二、 get frozen.
    write(os.path.join(out, 'docreview-test-11-numbering-chain.docx'),
          common_head + para('为检验编号修改，现通知如下。')
          + para(run('总体要求', '黑体'), jc='left', first=200, num=(1, 0))
          + para(run('组织部署', '黑体'), jc='left', first=200, num=(1, 0))
          + para(run('具体分工', '楷体_GB2312'), jc='left', first=200, num=(1, 1))
          + para(run('工作安排', '黑体'), jc='left', first=200, num=(1, 0))
          + para('特此通知。') + signature(), numbering=True)
    # 10. Number fonts: level 1 correct, level 2 in 宋体 14 pt, a second list whose level sets no font.
    number_fonts = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="{W}">'
                    '<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="multilevel"/>'
                    '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="chineseCounting"/><w:lvlText w:val="%1、"/><w:suff w:val="nothing"/>'
                    f'<w:pPr><w:ind w:left="0" w:firstLine="640"/></w:pPr>{rpr("黑体")}</w:lvl>'
                    '<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="chineseCounting"/><w:lvlText w:val="（%2）"/><w:suff w:val="nothing"/>'
                    f'<w:pPr><w:ind w:left="0" w:firstLine="640"/></w:pPr>{rpr("宋体", 28)}</w:lvl></w:abstractNum>'
                    '<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="multilevel"/>'
                    '<w:lvl w:ilvl="0"><w:start w:val="3"/><w:numFmt w:val="chineseCounting"/><w:lvlText w:val="%1、"/><w:suff w:val="nothing"/>'
                    '<w:pPr><w:ind w:left="0" w:firstLine="640"/></w:pPr></w:lvl></w:abstractNum>'
                    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>')
    write(os.path.join(out, 'docreview-test-10-number-font.docx'),
          common_head + para('为检验编号字体，现通知如下。')
          + para(run('总体要求', '黑体'), jc='left', first=200, num=(1, 0))
          + para(run('工作目标', '楷体_GB2312'), jc='left', first=200, num=(1, 1))
          + para('请各部门认真落实。')
          + para(run('其他事项', '黑体'), jc='left', first=200, num=(2, 0))
          + para('特此通知。') + signature(), numbering=number_fonts)
    # 12/13. Track changes on, with an earlier insertion and deletion, typos, surplus blank lines under the title and a
    # wrong body size; 12 shows the revision marks, 13 opens in the final view (deleted text hidden).
    tracked = (title('关于开展桌面版修订模式测试的通知') + para('') + para('') + para('各部门：', jc='left', first=0)
               + '<w:p>' + ppr() + run('本次测试')
               + '<w:ins w:id="1" w:author="测试" w:date="2026-10-19T00:00:00Z">' + run('新增的') + '</w:ins>'
               + '<w:del w:id="2" w:author="测试" w:date="2026-10-19T00:00:00Z"><w:r>' + rpr() + '<w:delText>被删除的</w:delText></w:r></w:del>'
               + run('内容由办公室统一按排。') + '</w:p>'
               + para(run('请各部门认真学习贯切文件精神。', size=28)) + para('特此通知。') + signature())
    write(os.path.join(out, 'docreview-test-12-tracked.docx'), tracked, settings='<w:trackRevisions/>')
    write(os.path.join(out, 'docreview-test-13-tracked-final.docx'), tracked,
          settings='<w:revisionView w:markup="0" w:insDel="0" w:formatting="0"/><w:trackRevisions/>')
    # 7. Long document for performance (about 1200 paragraphs).
    body = common_head + ''.join(para(f'第{i}条，这是用于性能测试的正文段落，请认真学习贯彻文件精神。') for i in range(1, 1200)) + para('特此通知。') + signature()
    write(os.path.join(out, 'docreview-test-7-long.docx'), body)
    print('\n'.join(sorted(os.listdir(out))))


if __name__ == '__main__':
    main(sys.argv[1])
