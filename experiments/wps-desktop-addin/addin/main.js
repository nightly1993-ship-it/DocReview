// 加载项入口：WPS 隐藏加载 index.html，ribbon.xml 回调这里的全局函数。
const TASK_PANE_KEY = 'docreview_poc_taskpane_id';

function OnAddinLoad() {
  return true;
}

function taskPaneUrl() {
  return new URL('taskpane.html', document.location.href).href;
}

function OnAction(control) {
  if (control.Id !== 'btnShowTaskPane') return true;
  const savedId = wps.PluginStorage.getItem(TASK_PANE_KEY);
  if (savedId) {
    const existing = wps.GetTaskPane(savedId);
    if (existing) {
      existing.Visible = !existing.Visible;
      return true;
    }
  }
  const pane = wps.CreateTaskPane(taskPaneUrl());
  pane.DockPosition = 2; // msoCTPDockPositionRight
  pane.Visible = true;
  wps.PluginStorage.setItem(TASK_PANE_KEY, pane.ID);
  return true;
}

window.OnAddinLoad = OnAddinLoad;
window.OnAction = OnAction;
