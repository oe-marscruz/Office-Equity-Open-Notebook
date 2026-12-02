export type NavigationAction = 'allow' | 'deny' | 'external';

export interface NavigationDecision {
  action: NavigationAction;
  targetUrl: string;
  reason?: string | undefined;
}

export interface ProxiedApiFixtureRequest {
  headers?: Record<string, string> | undefined;
  body?: unknown | undefined;
}

export interface ProxiedApiFixtureResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface ProxiedApiFixture {
  id: string;
  route: string;
  method: string;
  description: string;
  request: ProxiedApiFixtureRequest;
  expectedResponse: ProxiedApiFixtureResponse;
}

export interface UploadFilePart {
  fieldName: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

export interface UploadFixtureRequest {
  contentType: string;
  filePart: UploadFilePart | null;
}

export interface UploadFixture {
  id: string;
  route: string;
  method: string;
  description: string;
  maxAllowedSizeBytes: number;
  request: UploadFixtureRequest;
  expectedResponse: ProxiedApiFixtureResponse;
}

export interface SseChunk {
  deltaMs: number;
  raw: string;
}

export interface SseCancellationExpected {
  upstreamHalted: boolean;
  connectionClosedCleanly: boolean;
  memoryLeakDetected: boolean;
}

export interface SseStreamingFixture {
  id: string;
  route: string;
  method: string;
  description: string;
  requiredHeaders: Record<string, string>;
  maxAllowedLatencyMs?: number | undefined;
  maxInterFrameDelayMs?: number | undefined;
  chunks?: readonly SseChunk[] | undefined;
  simulateDisconnectAfterChunkIndex?: number | undefined;
  expectedCancellation?: SseCancellationExpected | undefined;
}

export interface ApiProxyFixtureSet {
  version: string;
  proxyCases: readonly ProxiedApiFixture[];
  uploadCases: readonly UploadFixture[];
  sseCases: readonly SseStreamingFixture[];
}

export interface ApiProxyTestResultDetail {
  id: string;
  category: 'proxy' | 'upload' | 'sse';
  description: string;
  passed: boolean;
  error?: string | undefined;
  expected?: unknown | undefined;
  actual?: unknown | undefined;
}

export interface ApiProxyCompatibilityResult {
  implementation: string;
  suite: string;
  version: string;
  passed: number;
  failed: number;
  total: number;
  durationMs: number;
  timestamp: string;
  details: readonly ApiProxyTestResultDetail[];
}

export interface StaticClientConfig {
  apiBaseUrl: string;
  proxyBasePath: string;
  spaFallbackRoute: string;
  routes: readonly string[];
  envSource: 'client-runtime-config' | 'server-process-env';
  isStaticExport: boolean;
}

export interface SpaFallbackRule {
  matchPattern: string;
  destination: string;
  route: string;
  isDynamicRoute: boolean;
}

export interface StaticClientRouteCase {
  id: string;
  requestedPath: string;
  expectedRoute: string;
  isDynamic: boolean;
  expectedFallbackToSpa: boolean;
}

export interface StaticClientFixtureSet {
  version: string;
  routes: readonly StaticClientRouteCase[];
  blockers: readonly {
    id: string;
    title: string;
    description: string;
    impact: string;
    mitigation: string;
  }[];
}

export interface StaticClientPocResultDetail {
  id: string;
  category: 'config' | 'routing' | 'fallback' | 'build' | 'proxy-compat';
  description: string;
  passed: boolean;
  error?: string | undefined;
}

export interface StaticClientPocResult {
  implementation: string;
  suite: string;
  version: string;
  buildTarget: string;
  staticRoutesCount: number;
  spaFallbackRulesCount: number;
  apiEndpointConfigured: boolean;
  nextStandalonePreserved: boolean;
  blockersIdentified: readonly string[];
  passed: number;
  failed: number;
  total: number;
  timestamp: string;
  details: readonly StaticClientPocResultDetail[];
}

export interface PathTraversalCheckResult {
  path: string;
  isSafe: boolean;
  canonicalPath?: string | undefined;
  error?: string | undefined;
}

export interface NativeProxyConfig {
  bindHost: string;
  bindPort: number;
  backendTargetUrl: string;
  staticRootDir: string;
  maxUploadSizeBytes: number;
  spaFallbackFile: string;
}

export interface NativeProxyResultDetail {
  id: string;
  category: 'static-serving' | 'path-security' | 'api-proxy' | 'upload-limit' | 'sse-streaming';
  description: string;
  passed: boolean;
  error?: string | undefined;
}

export interface NativeProxyCompatibilityResult {
  implementation: string;
  suite: string;
  version: string;
  bindPort: number;
  backendTarget: string;
  staticServingActive: boolean;
  pathTraversalProtected: boolean;
  apiProxyActive: boolean;
  uploadLimitEnforced: boolean;
  sseStreamingUnbuffered: boolean;
  passed: number;
  failed: number;
  total: number;
  durationMs: number;
  timestamp: string;
  details: readonly NativeProxyResultDetail[];
}
