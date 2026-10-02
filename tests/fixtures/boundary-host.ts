/** Synthetic capabilities, deliberately separate from evidence about real OA. */
export function plainBoundaryMetadata(text: string) {
  return {
    Information: () => false,
    Style: '正文',
    Paragraphs: { Count: text.replace(/\r\n?/gu, '\n').split('\n').length },
    Tables: { Count: 0 }, Fields: { Count: 0 }, Revisions: { Count: 0 }, InlineShapes: { Count: 0 },
    ContentControls: { Count: 0 }, Hyperlinks: { Count: 0 }, Bookmarks: { Count: 0 },
    ListFormat: { ListType: 0 },
    Font: { Name: '仿宋', NameFarEast: '仿宋', Size: 16, Bold: 0, Italic: 0, Underline: 0,
      Color: 0, StrikeThrough: 0, Superscript: 0, Subscript: 0, Spacing: 0, Scaling: 100 },
    ParagraphFormat: { Alignment: 0, FirstLineIndent: 32, LeftIndent: 0, RightIndent: 0,
      SpaceBefore: 0, SpaceAfter: 0, SpaceBeforeAuto: 0, SpaceAfterAuto: 0, LineUnitBefore: 0, LineUnitAfter: 0,
      LineSpacingRule: 4, LineSpacing: 28, KeepWithNext: 0,
      KeepTogether: 0, PageBreakBefore: 0, WidowControl: 0, OutlineLevel: 10 },
  };
}
