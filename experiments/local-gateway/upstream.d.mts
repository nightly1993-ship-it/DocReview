export interface UpstreamTransport {
  (input: {
    url: string;
    headers: Readonly<Record<string, string>>;
    body: string;
    timeoutMs: number;
  }): Promise<{ status: number; bodyText: string }>;
}

export interface ReviewUpstreamResult {
  ok: boolean;
  value?: unknown;
  error?: 'timeout' | 'upstream-failed';
}

export interface MockGatewayIssue {
  ruleId: string;
  originalText: string;
  suggestedText: string;
  explanation: string;
}

export interface MockGatewayResponse {
  schemaVersion: 1;
  requestId: string;
  issues: MockGatewayIssue[];
}

export declare function mockReviewResponse(
  requestId: string,
  text: string,
): MockGatewayResponse;

export declare function createNodeHttpsTransport(): UpstreamTransport;

export declare function createLiveUpstream(
  transport: UpstreamTransport,
): (input: { text: string }) => Promise<ReviewUpstreamResult>;
