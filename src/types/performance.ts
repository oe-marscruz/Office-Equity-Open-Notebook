export interface PerformanceBenchmarkEnvironment {
  os: string;
  nodeVersion: string;
  electronVersion: string;
  pythonVersion: string;
  surrealDbVersion: string;
  cpuModel: string;
  totalMemoryBytes: number;
}

export interface ArtifactSizes {
  installerBytes: number;
  installedBytes: number;
  runtimeDirectoryBytes: number;
  electronBytes: number;
  nodeRuntimeBytes: number;
  pythonRuntimeBytes: number;
  pythonSitePackagesBytes: number;
  doclingBytes: number;
  surrealDbBytes: number;
}

export interface RuntimeMetrics {
  idleProcessCount: number;
  idlePrivateWorkingSetRssBytes: number;
  idleTotalWorkingSetBytes: number;
  idleCpuPercent: number;
  coldStartToWindowMs: number;
  coldStartToApiReadyMs: number;
  coldStartToUsableUiMs: number;
  cleanShutdownDurationMs: number;
  restartAfterCrashSuccess: boolean;
}

export interface WorkloadMetrics {
  peakMemoryPdfIngestBytes: number;
  peakMemoryOcrIngestBytes: number;
  searchLatencyP95Ms: number;
  ragResponseLatencyP95Ms: number;
}

export interface PerformanceBenchmarkResult {
  packet: string;
  timestamp: string;
  host: string;
  environment: PerformanceBenchmarkEnvironment;
  artifactSizes: ArtifactSizes;
  runtimeMetrics: RuntimeMetrics;
  workloadMetrics: WorkloadMetrics;
}

export interface MetricComparison {
  metricName: string;
  baselineValue: number;
  candidateValue: number;
  deltaAbsolute: number;
  deltaPercent: number;
  withinNoiseBand: boolean;
  status: 'improved' | 'regressed' | 'unchanged';
}

export interface BenchmarkComparisonReport {
  baselineTimestamp: string;
  candidateTimestamp: string;
  candidateHost: string;
  noiseThresholdPercent: number;
  comparisons: Record<string, MetricComparison>;
  hasRegressions: boolean;
}

export type BottleneckClassification =
  | 'CPU'
  | 'allocation_copying'
  | 'I/O'
  | 'network'
  | 'model_inference'
  | 'database'
  | 'packaging_overhead';

export interface RankedBottleneck {
  rank: number;
  id: string;
  title: string;
  impactDescription: string;
  classification: BottleneckClassification;
  measuredMetrics: Record<string, string | number>;
  component: string;
}

export type CandidateRecommendation =
  | 'HOLD_AND_MEASURE'
  | 'RECOMMENDED_FUTURE_WORK'
  | 'REJECT_REWRITE';

export interface RewriteDecisionCandidate {
  id: string;
  bottleneckId: string;
  candidateName: string;
  proposalDescription: string;
  pros: readonly string[];
  cons: readonly string[];
  recommendation: CandidateRecommendation;
  decisionReason: string;
}

export interface SimplifiedAppProcessTree {
  activeServicesCount: number;
  processNames: readonly string[];
  totalProcessCount: number;
  nodeProcessesCount: number;
  electronProcessesCount: number;
}

export interface MilestoneComparison {
  milestoneId: string;
  milestoneName: string;
  installerSizeBytes: number;
  installedSizeBytes: number;
  idleRssBytes: number;
  coldStartUsableUiMs: number;
  installerSizeDeltaPercent: number;
  installedSizeDeltaPercent: number;
  idleRssDeltaPercent: number;
  coldStartUsableUiDeltaPercent: number;
}

export interface StandardScorecardReport {
  packet: 'L6';
  timestamp: string;
  host: string;
  environment: PerformanceBenchmarkEnvironment;
  processTree: SimplifiedAppProcessTree;
  artifactSizes: ArtifactSizes;
  runtimeMetrics: RuntimeMetrics;
  workloadMetrics: WorkloadMetrics;
  workerMemoryRetention: {
    peakExtractionMemoryBytes: number;
    postJobRetainedMemoryBytes: number;
    workerHeapFragmentationPercent: number;
    retainedMemoryBytes: number;
  };
  milestoneComparisons: Record<string, MilestoneComparison>;
}

export interface ReprofileReportBundle {
  scorecard: StandardScorecardReport;
  bottlenecks: readonly RankedBottleneck[];
  decisions: readonly RewriteDecisionCandidate[];
  summary: {
    dominantBottleneck: string;
    totalBottlenecksCount: number;
    recommendedOptimizationsCount: number;
    noImplementationsInThisPacketConfirmed: boolean;
  };
}
