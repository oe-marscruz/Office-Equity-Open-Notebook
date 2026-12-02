export interface RuntimePaths {
  runtimePath: string;
  backendPath: string;
  surrealExe: string;
  frontendDir: string;
  tiktokenCache: string;
  pythonExe: string;
  nodeExe: string;
}

export interface PythonResolution {
  path: string;
  source: 'bundled' | 'system';
  invalidVersion?: string | undefined;
}

export interface NodeResolution {
  path: string;
  source: 'bundled' | 'system';
  invalidVersion?: string | number | undefined;
}

export type ComponentCategory = 'required' | 'optional';

export interface RuntimeComponent {
  name: string;
  path: string;
  version?: string | undefined;
  status: 'present' | 'missing' | 'invalid';
  category?: ComponentCategory | undefined;
  description?: string | undefined;
  relativePaths?: readonly string[] | undefined;
  provenance?: string | undefined;
  fileCount?: number | undefined;
  sizeBytes?: number | undefined;
}

export interface RuntimeManifest {
  upstreamCommit: string;
  wrapperCommit?: string | undefined;
  buildTimestamp?: string | undefined;
  version?: string | undefined;
  targetArchitecture?: string | undefined;
  variant?: 'full' | 'core_minimal' | 'custom' | undefined;
  components?: Record<string, RuntimeComponent> | undefined;
  totalSizeBytes?: number | undefined;
  allowlistPassed?: boolean | undefined;
}

export interface RuntimeVerificationResult {
  valid: boolean;
  missingPaths: readonly string[];
  invalidComponents?: readonly string[] | undefined;
  unallowlistedPaths?: readonly string[] | undefined;
}

export interface AllowlistValidationResult {
  valid: boolean;
  unallowlistedPaths: readonly string[];
}

export interface ModularPackagingGraph {
  upstreamCommit: string;
  wrapperCommit: string;
  buildTimestamp: string;
  targetArchitecture: string;
  variant: 'full' | 'core_minimal' | 'custom';
  components: Record<string, RuntimeComponent>;
  totalSizeBytes: number;
  allowlistPassed: boolean;
  unallowlistedPaths: readonly string[];
}

export interface BackendEnvironment extends Record<string, string | undefined> {
  PYTHONPATH: string;
  PYTHONUNBUFFERED: string;
  PYTHONUTF8: string;
  DATA_FOLDER: string;
  SURREAL_URL: string;
  SURREAL_USER: string;
  SURREAL_PASSWORD: string;
  /**
   * Read by the SurrealDB CLI itself. Always carries the same value as
   * `SURREAL_PASSWORD`.
   */
  SURREAL_PASS: string;
  SURREAL_NAMESPACE: string;
  SURREAL_DATABASE: string;
  OPEN_NOTEBOOK_ENCRYPTION_KEY: string;
  OPEN_NOTEBOOK_ENABLE_DOCLING: string;
  TIKTOKEN_CACHE_DIR: string;
  API_HOST: string;
  API_PORT: string;
}
