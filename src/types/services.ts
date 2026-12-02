export type ServiceName = 'surrealdb' | 'api' | 'worker' | 'frontend' | (string & {});

export type PortName = 'surreal' | 'api' | 'frontend';

export type ServicePorts = Record<PortName, number>;

export interface ServiceReadinessPolicy {
  type: 'port' | 'http' | 'process' | 'none';
  port?: number | undefined;
  httpUrl?: string | undefined;
  httpStatusExpected?: number | '2xx' | undefined;
  timeoutMs?: number | undefined;
  label?: string | undefined;
}

export interface ServiceDefinition {
  name: ServiceName;
  command: string;
  args: readonly string[];
  cwd?: string | undefined;
  env?: Record<string, string | undefined> | undefined;
  readinessPolicy?: ServiceReadinessPolicy | undefined;
}

export interface ServiceHandle {
  name: ServiceName;
  pid?: number | undefined;
  killed: boolean;
  exitCode: number | null;
  signal?: string | null | undefined;
}

export interface ServiceExitEvent {
  serviceName: ServiceName;
  exitCode: number | null;
  signal: string | null;
  unexpected: boolean;
  timestamp: string;
}

export interface ServiceTable {
  version: string;
  defaultPorts: ServicePorts;
  services: readonly ServiceDefinition[];
}

export interface StartServicesConfig {
  runtimePath: string;
  dataDir: string;
  encryptionKey: string;
  waitReady?: boolean | undefined;
  customPorts?: Partial<ServicePorts> | undefined;
}

export interface StartServicesResult {
  children: readonly ServiceHandle[];
  ports: ServicePorts;
  stop: () => Promise<ShutdownResult>;
}

export interface ShutdownResult {
  success: boolean;
  stoppedServices: readonly ServiceName[];
  errors?: readonly string[] | undefined;
  durationMs?: number | undefined;
}

export interface ProcessIdentity {
  pid: number;
  name: string;
  commandLine?: string | undefined;
  parentPid?: number | undefined;
  startTime?: string | undefined;
}

export type ProcessOwnershipClassification =
  | 'current_app'
  | 'orphaned_app'
  | 'external_process'
  | 'unknown';

export interface ProcessHandle {
  identity: ProcessIdentity;
  ownership: ProcessOwnershipClassification;
}

export type ProblemSeverity = 'fatal' | 'error' | 'warning' | 'info';

export interface ProblemReport {
  code: string;
  title: string;
  message: string;
  severity: ProblemSeverity;
  timestamp: string;
  details?: Record<string, unknown> | undefined;
  suggestedAction?: string | undefined;
}

export interface PortConflict {
  port: number;
  serviceName: ServiceName;
  occupyingProcess?: ProcessIdentity | undefined;
}

export type PortConflictResolutionStrategy = 'fail' | 'rebind' | 'terminate_orphan';

export interface PortConflictResolutionResult {
  resolved: boolean;
  strategyUsed: PortConflictResolutionStrategy;
  boundPort: number;
  error?: string | undefined;
}

export interface StartupRetryPolicy {
  maxAttempts: number;
  initialDelayMs: number;
  maxDelayMs: number;
  backoffFactor: number;
}
