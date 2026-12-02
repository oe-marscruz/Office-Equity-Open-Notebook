export interface CppNativeCandidateContract {
  inputs: readonly string[];
  outputs: readonly string[];
  lifecycle: string;
}

export interface CppNativeCandidateEvaluation {
  candidate: string;
  targetFunction: string;
  contract: CppNativeCandidateContract;
  pythonBaselineLatencyMs: number;
  estimatedCppExtensionLatencyMs: number;
  ffiOverheadMs: number;
  netSpeedupPercent: number;
  packagingImpactMb: number;
  safetyRisks: readonly string[];
  decision: 'ACCEPT_REWRITE' | 'REJECT_REWRITE';
  rationale: string;
}

export interface CppNativeSafetyAndAuditEvidence {
  asanUbsanStatus: string;
  abiStability: string;
  isolationMechanism: string;
}

export interface CppNativeEvaluationReport {
  packetId: 'L7.3';
  title: string;
  status: 'ACCEPTED' | 'REJECTED_SKIPPED';
  reason: string;
  dependencies: {
    l6HotspotIdentified: boolean;
    topL6Bottleneck: string;
    recommendedL6Mitigation: string;
    approvedNativeLibraryRequirement: boolean;
  };
  evaluatedNativeCandidates: readonly CppNativeCandidateEvaluation[];
  safetyAndAuditEvidence: CppNativeSafetyAndAuditEvidence;
  verdict: {
    integrateCppLeaf: boolean;
    retainPythonFallback: boolean;
    action: string;
  };
}

export type HelperLanguage = 'Go' | 'C#' | 'Rust_Native_Host';

export interface HelperContractSpec {
  ipcProtocol: 'JSON_RPC_STDIO' | 'CLI_FLAGS' | 'HTTP_REST_LOOPBACK';
  singleResponsibility: string;
  inputs: readonly string[];
  outputs: readonly string[];
  errorAndTimeoutBehavior: {
    timeoutMs: number;
    failureRecoveryStrategy: string;
    versionCompatibilityCheck: string;
  };
}

export interface HelperCandidateEvaluation {
  candidateId: string;
  name: string;
  language: HelperLanguage;
  targetFunction: string;
  contract: HelperContractSpec;
  standaloneJustification: string;
  startupLatencyMs: number;
  memoryRssMb: number;
  binaryPackageImpactMb: number;
  ipcTransitLatencyMs: number;
  toolchainRequirement: string;
  hostIntegrationAlternative: {
    implementationLocation: string;
    advantagesOverHelper: readonly string[];
  };
  decision: 'ACCEPT_HELPER' | 'REJECT_HELPER';
  rationale: string;
}

export interface HelperEvaluationReport {
  packetId: 'L7.4';
  title: string;
  status: 'ACCEPTED' | 'REJECTED_SKIPPED';
  reason: string;
  dependencies: {
    l6HotspotIdentified: boolean;
    approvedHelperBoundary: boolean;
    primaryNativeHostSelected: string;
  };
  evaluatedHelperCandidates: readonly HelperCandidateEvaluation[];
  overheadMetrics: {
    averageHelperPackageSizeMb: number;
    averageHelperMemoryRssMb: number;
    averageHelperStartupMs: number;
    hostIntegrationPackageSizeDeltaMb: number;
  };
  verdict: {
    buildSeparateHelper: boolean;
    retainInHostIntegration: boolean;
    action: string;
  };
}

export type WorkerExecutionCategory =
  | 'heavy_ml_extraction'
  | 'cpu_tokenization'
  | 'llm_prompt_pipeline'
  | 'audio_inference'
  | 'db_maintenance';

export interface WorkerCommandMapping {
  commandHandler: string;
  pythonModule: string;
  downstreamDependencies: readonly string[];
  executionCategory: WorkerExecutionCategory;
  averageExecutionTimeMs: number;
  peakMemoryRssMb: number;
}

export interface WorkerResponsibilitySplit {
  category: 'queue_and_lease' | 'business_workflow';
  responsibilities: readonly string[];
  currentOwner: string;
  potentialOwner: string;
  decouplingComplexity: 'low' | 'medium' | 'high';
}

export interface NativeCoordinatorQuantification {
  replacedCapabilities: readonly string[];
  retainedPythonWorkflows: readonly string[];
  idleMemorySavingsRssMb: number;
  pollingLatencyReductionPercent: number;
  gilContentionEliminated: boolean;
}

export interface IpcProcessStartEstimate {
  cpythonColdStartMs: number;
  cpythonWarmStartMs: number;
  cpythonImportHeavyMlStartMs: number;
  ipcTransitLatencyMs: number;
  payloadSizeLimitKb: number;
  analysisNote: string;
}

export interface UpstreamSyncBurden {
  rewriteScope: string;
  upstreamSyncRisk: 'low' | 'medium' | 'high' | 'extreme';
  estimatedMaintenanceOverhead: string;
  reasonsForSyncBurden: readonly string[];
}

export type WorkerOptionRecommendation =
  | 'RECOMMENDED'
  | 'VIABLE_ALTERNATIVE'
  | 'NOT_RECOMMENDED'
  | 'REJECTED';

export interface WorkerMigrationOption {
  optionId: 'keep_current' | 'on_demand_recycling' | 'native_coordinator_python_executor' | 'deeper_native_rewrite';
  title: string;
  description: string;
  idleRssMb: number;
  peakRssMb: number;
  coldJobLatencyMs: number;
  upstreamSyncBurden: string;
  engineeringEffort: string;
  pros: readonly string[];
  cons: readonly string[];
  recommendationStatus: WorkerOptionRecommendation;
}

export interface WorkerMigrationStudyReport {
  packetId: 'L7.5';
  title: string;
  status: 'STUDY_COMPLETE_NO_REWRITE';
  summary: string;
  commandMappings: readonly WorkerCommandMapping[];
  responsibilitySplit: readonly WorkerResponsibilitySplit[];
  nativeCoordinatorQuantification: NativeCoordinatorQuantification;
  ipcProcessStartEstimate: IpcProcessStartEstimate;
  upstreamSyncBurden: UpstreamSyncBurden;
  optionsTable: readonly WorkerMigrationOption[];
  recommendation: {
    selectedOptionId: string;
    primaryRationale: string;
    actionableNextSteps: readonly string[];
  };
}

export type ApiRouteGroupId =
  | 'system_utility'
  | 'crud_data'
  | 'llm_chat_streaming'
  | 'upload_ingestion_trigger'
  | 'audio_podcast_streaming';

export interface ApiRouteGroupMapping {
  groupId: ApiRouteGroupId;
  groupName: string;
  description: string;
  routes: readonly string[];
  downstreamDependencies: readonly string[];
  pythonProcessRemovalPossible: boolean;
  removalReasoning: string;
}

export interface IpcStreamingComplexityAnalysis {
  ipcProtocolComplexity: string;
  serializationOverhead: string;
  streamingHandlingComplexity: string;
  multipartUploadHandling: string;
  overallIpcComplexityRating: 'low' | 'medium' | 'high' | 'extreme';
}

export interface UpstreamSyncAndTestBurden {
  upstreamSyncRisk: 'low' | 'medium' | 'high' | 'extreme';
  schemaDuplicationBurden: string;
  upstreamMaintenanceOverhead: string;
  reasonsForSyncBurden: readonly string[];
}

export interface ResourceWinEstimate {
  currentUvicornMemoryRssMb: number;
  projectedNativeBackendMemoryRssMb: number;
  netMemorySavingsMb: number;
  latencyImpactMs: number;
  coldStartImpactMs: number;
  measuredBenefitAssessment: string;
}

export interface ParityTestSuiteRequirement {
  suiteName: string;
  description: string;
  coveredEndpoints: readonly string[];
  verificationCriteria: readonly string[];
}

export interface ParityTestPlan {
  requiredSuites: readonly ParityTestSuiteRequirement[];
  totalEndpointsCovered: number;
  estimatedParityTestEffort: string;
}

export interface RouteGroupFeasibilityMatrixItem {
  groupId: ApiRouteGroupId;
  title: string;
  decision: 'NO_GO' | 'REJECT_REWRITE';
  rationale: string;
  pros: readonly string[];
  cons: readonly string[];
}

export interface FastApiNativeBackendStudyReport {
  packetId: 'L7.6';
  title: string;
  status: 'STUDY_COMPLETE_NO_REWRITE';
  summary: string;
  routeGroupMappings: readonly ApiRouteGroupMapping[];
  ipcStreamingComplexity: IpcStreamingComplexityAnalysis;
  upstreamSyncAndTestBurden: UpstreamSyncAndTestBurden;
  resourceWinEstimate: ResourceWinEstimate;
  parityTestPlan: ParityTestPlan;
  feasibilityMatrix: readonly RouteGroupFeasibilityMatrixItem[];
  overallRecommendation: {
    decision: 'REJECT_ALL_NATIVE_BACKEND_REWRITES';
    primaryRationale: string;
    recommendedArchitecture: string;
    actionableNextSteps: readonly string[];
  };
}
