/**
 * M3a standalone local Gateway entrypoint. Loads
 * experiments/local-gateway/.env if present (a tiny local loader; no
 * dependency), refuses to start on invalid config, and listens only on
 * 127.0.0.1:8787. Default mode is mock with no outbound network; live mode
 * requires DEEPSEEK_API_KEY and is opt-in.
 *
 * Run: node experiments/local-gateway/server.mjs
 */

import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { GATEWAY_HOST, GATEWAY_PORT, MIN_GATEWAY_TOKEN_LENGTH } from './constants.mjs';
import { createGatewayApp } from './app.mjs';
import { createNodeHttpsTransport } from './upstream.mjs';

function loadDotEnv() {
  const here = dirname(fileURLToPath(import.meta.url));
  const envPath = join(here, '.env');
  if (!existsSync(envPath)) {
    return;
  }
  const lines = readFileSync(envPath, 'utf8').split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    if (line.length === 0 || line.startsWith('#')) {
      continue;
    }
    const eq = line.indexOf('=');
    if (eq === -1) {
      continue;
    }
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (key.length > 0 && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function fail(reason) {
  console.error(`DocReview Gateway refused to start: ${reason}`);
  process.exit(1);
}

loadDotEnv();

const mode = process.env.DOCREVIEW_GATEWAY_MODE ?? 'mock';
const token = process.env.DOCREVIEW_GATEWAY_TOKEN ?? '';

if (typeof token !== 'string' || token.length < MIN_GATEWAY_TOKEN_LENGTH) {
  fail(
    `DOCREVIEW_GATEWAY_TOKEN must be a string of at least ${MIN_GATEWAY_TOKEN_LENGTH} characters`,
  );
}

if (mode === 'live' && !process.env.DEEPSEEK_API_KEY) {
  fail('DEEPSEEK_API_KEY is required in live mode');
}

let app;
try {
  const upstreamTransport = mode === 'live' ? createNodeHttpsTransport() : undefined;
  app = createGatewayApp({ token, mode, upstreamTransport });
} catch (err) {
  fail(err instanceof Error ? err.message : 'invalid configuration');
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    app
      .processRequest({
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        rawBody: Buffer.concat(chunks),
      })
      .then((result) => {
        res.writeHead(result.status, { 'Content-Type': 'application/json' });
        res.end(result.body);
      })
      .catch(() => {
        // Fail closed without echoing payload details.
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: { code: 'internal-error' } }));
      });
  });
  req.on('error', () => {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: { code: 'internal-error' } }));
  });
});

server.listen({ host: GATEWAY_HOST, port: GATEWAY_PORT }, () => {
  console.log(
    `DocReview Gateway listening on http://${GATEWAY_HOST}:${GATEWAY_PORT} (mode: ${mode})`,
  );
});
