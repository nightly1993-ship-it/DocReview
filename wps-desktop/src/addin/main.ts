import { resolveWpsRuntime } from '../host/wps-runtime';
import { createRibbonHandlers } from './ribbon';

declare const __DOCREVIEW_DESKTOP_PANE_PATH__: string | undefined;

// The release shell opens the pane from the app folder next to it (vite.config.mjs); other builds serve both pages together.
const panePath = typeof __DOCREVIEW_DESKTOP_PANE_PATH__ !== 'undefined' ? __DOCREVIEW_DESKTOP_PANE_PATH__ : 'taskpane.html';
const taskPaneUrl = new URL(panePath, document.location.href).href;
Object.assign(window, createRibbonHandlers(resolveWpsRuntime(), taskPaneUrl));
