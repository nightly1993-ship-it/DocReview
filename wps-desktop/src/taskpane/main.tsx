import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { resolveWpsRuntime } from '../host/wps-runtime';
import { App } from './App';
import './taskpane.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App runtime={resolveWpsRuntime()} />
  </StrictMode>,
);
