/**
 * Build gate: the persistent MAIN-world content script only reads.
 *
 * It is injected into every WPS frame (`allFrames: true`) and stays there, so
 * PROJECT §4 forbids it from carrying any write path. Writes, restores,
 * numbering conversions and layout applies are one-shot `executeScript`
 * functions bound to one document. Any assignment to a Range's text or
 * formatting, or a WPS command / save / undo call, fails the build.
 */
import ts from 'typescript';

const FORMAT_OBJECTS = new Set(['Font', 'ParagraphFormat', 'PageSetup']);
function propertyName(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression)) {
    return node.argumentExpression.text;
  }
  return undefined;
}

// Keep scalar reads such as range.Font.Name legal. An assignment through
// a locally bound formatting object has the same effect as a direct write.
function hasAliasedFormatWrite(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const aliases = new Set();
  function isFormatObject(expr) {
    const node = ts.skipParentheses(expr);
    return FORMAT_OBJECTS.has(propertyName(node)) || (ts.isIdentifier(node) && aliases.has(node.text));
  }
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name) && isFormatObject(node.initializer)) {
      aliases.add(node.name.text);
    }
    if (ts.isBindingElement(node) && ts.isIdentifier(node.name) && FORMAT_OBJECTS.has((node.propertyName ?? node.name).text)) {
      aliases.add(node.name.text);
    }
    if (ts.isBinaryExpression(node) && ts.isAssignmentOperator(node.operatorToken.kind)) {
      const left = ts.skipParentheses(node.left);
      if (ts.isIdentifier(left) && isFormatObject(node.right)) aliases.add(left.text);
      if (FORMAT_OBJECTS.has(propertyName(left)) ||
        ((ts.isPropertyAccessExpression(left) || ts.isElementAccessExpression(left)) && isFormatObject(left.expression))) return true;
    }
    return ts.forEachChild(node, visit);
  }
  return visit(source) === true;
}

const WRITE_PATTERNS = [
  ['text assignment', /(?:\?\.|\.)Text\s*=(?!=)|\[\s*['"`]Text['"`]\s*\]\s*=(?!=)/u],
  ['formatting assignment', /(?:\?\.|\.)(?:Font|ParagraphFormat|PageSetup)\s*(?:\?\.\[|\?\.|\.|\[)\s*(?:['"`]?[A-Za-z]+['"`]?\]?\s*=(?!=)|Set[A-Za-z]+\s*(?:\?\.)?\s*\()|\[\s*['"`](?:Font|ParagraphFormat|PageSetup)['"`]\s*\]\s*(?:\?\.\[|\?\.|\.|\[)\s*['"`]?[A-Za-z]+['"`]?\]?\s*=(?!=)/u],
  ['format command', /\bformatOp\b|\bsendCommandBlock\b|\bAutoFitBehavior\b/u],
  ['document command', /(?:\?\.|\.)(?:Execute|Save|SaveAs|SaveAs2|Undo|Redo|Delete|InsertBefore|InsertAfter|InsertParagraph|TypeText|Paste)\s*(?:\?\.)?\s*\(|\[\s*['"`](?:Execute|Save|SaveAs|SaveAs2|Undo|Redo|Delete|InsertBefore|InsertAfter|InsertParagraph|TypeText|Paste)['"`]\s*\]\s*(?:\?\.)?\s*\(/u],
];

export function assertMainWorldReadOnly(fileRelativePath, text) {
  for (const [name, pattern] of WRITE_PATTERNS) {
    const match = pattern.exec(text);
    if (match !== null) {
      throw new Error(
        `${fileRelativePath} must stay read-only (found ${name} "${match[0]}"); writes belong in one-shot executeScript functions`,
      );
    }
  }
  if (hasAliasedFormatWrite(fileRelativePath, text)) {
    throw new Error(`${fileRelativePath} must stay read-only (found formatting assignment through a format object)`);
  }
}
