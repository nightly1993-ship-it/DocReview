import type { UpstreamTransport } from './upstream.mjs';

export interface GatewayProcessInput {
  method: string;
  url: string;
  headers?: Record<string, string | string[] | undefined>;
  rawBody: Uint8Array;
}

export interface GatewayProcessOutput {
  status: number;
  body: string;
}

export interface GatewayApp {
  processRequest(input: GatewayProcessInput): Promise<GatewayProcessOutput>;
}

export interface GatewayAppConfig {
  token: string;
  mode?: 'mock' | 'live';
  upstreamTransport?: UpstreamTransport;
  nowMs?: () => number;
}

export declare function createGatewayApp(config: GatewayAppConfig): GatewayApp;
