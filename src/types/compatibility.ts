export interface TestResultDetail {
  id: string;
  category: 'service-table' | 'runtime-manifest' | 'runtime-resolution' | 'window-policy' | 'process-manager' | 'supervision-scenario' | 'property-case';
  description: string;
  passed: boolean;
  error?: string | undefined;
  expected?: unknown;
  actual?: unknown;
}

export interface CompatibilityResult {
  implementation: string;
  suite: string;
  version: string;
  passed: number;
  failed: number;
  total: number;
  durationMs: number;
  timestamp: string;
  details: readonly TestResultDetail[];
}
