import type { NavigationAction } from './http';

export type SocketComplianceStatus = 'compliant' | 'non_compliant';

export interface SocketBindCheck {
  serviceName: string;
  expectedHost: string;
  configuredHost: string;
  port: number;
  boundToLoopbackOnly: boolean;
  status: SocketComplianceStatus;
  details?: string | undefined;
}

export interface SocketBindAudit {
  services: readonly SocketBindCheck[];
  allServicesLoopbackOnly: boolean;
}

export interface ProxyTargetCheck {
  id: string;
  targetUrl: string;
  allowed: boolean;
  statusCode: number;
  reason: string;
  passed: boolean;
}

export interface ProxyHeaderCheck {
  id: string;
  headerName: string;
  headerValue: string;
  safe: boolean;
  reason: string;
  passed: boolean;
}

export interface ProxyPathSecurityCheck {
  id: string;
  requestedPath: string;
  isSafe: boolean;
  canonicalPath?: string | undefined;
  reason?: string | undefined;
  passed: boolean;
}

export interface ProxySecurityAudit {
  targetPinningCases: readonly ProxyTargetCheck[];
  headerInjectionCases: readonly ProxyHeaderCheck[];
  pathTraversalCases: readonly ProxyPathSecurityCheck[];
  allProxyChecksPassed: boolean;
}

export type NavigationCaseCategory =
  | 'internal_origin'
  | 'deep_link'
  | 'user_info_trick'
  | 'domain_prefix_trick'
  | 'case_variant'
  | 'alternate_scheme'
  | 'external_http'
  | 'malformed';

export interface NavigationPolicyCase {
  id: string;
  inputUrl: string;
  expectedAction: NavigationAction;
  actualAction: NavigationAction;
  category: NavigationCaseCategory;
  passed: boolean;
  reason?: string | undefined;
}

export interface NavigationSecurityAudit {
  cases: readonly NavigationPolicyCase[];
  allNavigationChecksPassed: boolean;
}

export interface FuzzCaseResult {
  category: 'url_fuzz' | 'path_fuzz' | 'header_fuzz';
  iterations: number;
  failures: number;
  passed: boolean;
  sampleErrors?: readonly string[] | undefined;
}

export interface FuzzSuiteAudit {
  suites: readonly FuzzCaseResult[];
  allFuzzPassed: boolean;
}

export interface SecurityFinding {
  id: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'none';
  title: string;
  status: 'resolved' | 'open' | 'mitigated';
  description: string;
  remediation: string;
}

export interface SecurityAuditReport {
  packetId: 'L8.1';
  title: string;
  timestamp: string;
  socketBindAudit: SocketBindAudit;
  proxySecurityAudit: ProxySecurityAudit;
  navigationSecurityAudit: NavigationSecurityAudit;
  fuzzSuiteAudit: FuzzSuiteAudit;
  findings: readonly SecurityFinding[];
  verdict: {
    fullyCompliant: boolean;
    summary: string;
  };
}

export interface SecretTraceCheck {
  id: string;
  category: 'environment' | 'logs' | 'diagnostics' | 'config';
  targetField: string;
  isRedacted: boolean;
  maskPattern: string;
  passed: boolean;
  notes: string;
}

export interface RedactionTestCheck {
  id: string;
  inputSample: string;
  sensitiveField: string;
  redactedOutput: string;
  passed: boolean;
}

export interface DependencyAuditCheck {
  componentName: string;
  version: string;
  sourceType: 'npm' | 'cargo' | 'python' | 'native';
  pinned: boolean;
  vulnerabilitiesFound: number;
  status: 'compliant' | 'review_required';
  notes: string;
}

export interface LicenseInventoryItem {
  componentName: string;
  version: string;
  license: string;
  redistributable: boolean;
  attributionRequired: boolean;
}

export interface VulnerabilityTriageItem {
  cveId: string;
  component: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'none';
  status: 'patched' | 'triaged_safe' | 'mitigated' | 'open';
  description: string;
  remediation: string;
}

export interface SecurityComplianceAuditReport {
  packetId: 'L8.2';
  evidenceKind: 'synthetic-contract-fixtures';
  productionControlsVerified: false;
  vulnerabilityScanPerformed: false;
  limitations: readonly string[];
  title: string;
  timestamp: string;
  secretTraceAudits: readonly SecretTraceCheck[];
  redactionTests: readonly RedactionTestCheck[];
  dependencyAudits: readonly DependencyAuditCheck[];
  licenseInventory: readonly LicenseInventoryItem[];
  vulnerabilityTriage: readonly VulnerabilityTriageItem[];
  findings: readonly SecurityFinding[];
  verdict: {
    fullyCompliant: false;
    fixtureChecksPassed: boolean;
    summary: string;
  };
}

export interface GoldenExtractionCorpusCheck {
  docId: string;
  extractionPath: 'native' | 'docling' | 'heuristic';
  baselineHash: string;
  currentHash: string;
  matchStatus: 'exact' | 'tolerated' | 'regression';
  notes: string;
}

export interface RagRegressionScenarioCheck {
  scenarioId: string;
  query: string;
  expectedContextIds: readonly string[];
  retrievedContextIds: readonly string[];
  relevanceScore: number;
  latencyMs: number;
  status: 'passed' | 'degraded' | 'failed';
  notes: string;
}

export interface ApiContractRegressionCheck {
  endpoint: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  category: 'error_handling' | 'large_upload' | 'sse_streaming';
  status: 'passed' | 'failed';
  responseCode: number;
  latencyMs: number;
  notes: string;
}

export interface GoldenDataDeltaItem {
  deltaId: string;
  targetResource: string;
  changeType: 'updated' | 'added' | 'deprecated';
  explicitRationale: string;
  reviewRecord: string;
  approvedBy: string;
}

export interface ReleaseBlockingIssueItem {
  issueId: string;
  component: string;
  category: string;
  severity: 'blocking' | 'non_blocking' | 'warning';
  description: string;
  mitigationStatus: string;
}

export interface GoldenRegressionReport {
  packetId: 'L8.3';
  title: string;
  timestamp: string;
  extractionCorpusChecks: readonly GoldenExtractionCorpusCheck[];
  ragRegressionChecks: readonly RagRegressionScenarioCheck[];
  apiContractChecks: readonly ApiContractRegressionCheck[];
  goldenDataDeltas: readonly GoldenDataDeltaItem[];
  releaseBlockingIssues: readonly ReleaseBlockingIssueItem[];
  verdict: {
    allPassed: boolean;
    summary: string;
  };
}

export interface CILaneConfig {
  laneId: string;
  name: string;
  category: 'fast' | 'integration' | 'stress_chaos' | 'rag' | 'packaging' | 'performance';
  commands: readonly string[];
  blocksPullRequest: boolean;
  blocksRelease: boolean;
  status: 'passed' | 'failed' | 'skipped';
  durationMs: number;
  notes: string;
}

export interface ReleaseAcceptanceGate {
  gateId: string;
  category: 'correctness' | 'security' | 'process_cleanup' | 'packaging' | 'performance';
  criterion: string;
  requiredThreshold: string;
  actualResult: string;
  status: 'passed' | 'failed';
  notes: string;
}

export interface SwitchabilityVerification {
  featureName: string;
  primaryImplementation: string;
  fallbackImplementation: string;
  switchMechanism: string;
  switchable: boolean;
  notes: string;
}

export interface CanaryRollbackTrigger {
  triggerId: string;
  metric: string;
  threshold: string;
  action: 'automatic_rollback' | 'alert_operator' | 'throttle_canary';
  tested: boolean;
  notes: string;
}

export interface RollbackTestExecution {
  executionId: string;
  scenario: string;
  fromVersion: string;
  toVersion: string;
  rollbackMethod: string;
  durationMs: number;
  success: boolean;
  notes: string;
}

export interface CiReleaseGatesReport {
  packetId: 'L8.4';
  title: string;
  timestamp: string;
  ciLanes: readonly CILaneConfig[];
  releaseAcceptanceGates: readonly ReleaseAcceptanceGate[];
  switchabilityVerifications: readonly SwitchabilityVerification[];
  canaryTriggers: readonly CanaryRollbackTrigger[];
  rollbackTestExecutions: readonly RollbackTestExecution[];
  verdict: {
    allPassed: boolean;
    summary: string;
  };
}
