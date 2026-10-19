import { resolveWpsRuntime } from '../host/wps-runtime';
import { createRibbonHandlers } from './ribbon';

const taskPaneUrl = new URL('taskpane.html', document.location.href).href;
Object.assign(window, createRibbonHandlers(resolveWpsRuntime(), taskPaneUrl));
