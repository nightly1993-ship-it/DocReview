/**
 * Copy text from the task pane. Async Clipboard may be unavailable or refused
 * in the WPS CEF window, so fall back to a temporary textarea + execCommand.
 */
export async function copyText(text: string, doc: Document = document): Promise<boolean> {
  const clipboard = doc.defaultView?.navigator.clipboard;
  if (typeof clipboard?.writeText === 'function') {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the synchronous path.
    }
  }
  const field = doc.createElement('textarea');
  field.value = text;
  field.setAttribute('aria-label', '诊断信息临时复制区');
  field.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;';
  doc.body.append(field);
  try {
    field.select();
    return doc.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
  }
}
