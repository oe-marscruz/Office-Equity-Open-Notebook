export type InstallerVariantId =
  | 'monolithic_full_nsis'
  | 'core_minimal_nsis_addon'
  | 'web_bootstrapper_stub'
  | 'portable_zip_per_user';

export type InstallerCategory = 'single_binary' | 'modular_light' | 'bootstrapper' | 'portable';

export interface WebView2ProvisioningPolicy {
  systemDetectionRegKey: string;
  detectSystemRuntime: boolean;
  allowOnlineDownload: boolean;
  offlineFallbackInstallerPath?: string | undefined;
  fallbackStrategy: 'prompt_user' | 'silent_bootstrap' | 'fail_closed';
}

export interface InstallerVariantConfig {
  id: InstallerVariantId;
  name: string;
  category: InstallerCategory;
  description: string;
  bundledComponents: readonly string[];
  optionalAddonComponents: readonly string[];
  installerSizeBytes: number;
  installedSizeBytes: number;
  estimatedInstallDurationSec: number;
  requiresAdmin: boolean;
  supportsOfflineInstall: boolean;
  supportsSilentInstall: boolean;
  webView2Policy: WebView2ProvisioningPolicy;
}

export type LifecycleAction =
  | 'clean_install'
  | 'upgrade'
  | 'repair_reinstall'
  | 'uninstall'
  | 'offline_install'
  | 'missing_webview2';

export interface InstallerLifecycleCheck {
  id: string;
  action: LifecycleAction;
  description: string;
  passed: boolean;
  durationMs: number;
  preservedUserData: boolean;
  createdShortcuts: boolean;
  registeredUninstaller: boolean;
  verifiedFileHashes: boolean;
  error?: string | undefined;
}

export interface InstallerExperimentResult {
  variantId: InstallerVariantId;
  name: string;
  category: InstallerCategory;
  installerSizeBytes: number;
  installedSizeBytes: number;
  installDurationSec: number;
  upgradeDurationSec: number;
  repairDurationSec: number;
  uninstallDurationSec: number;
  lifecycleChecksCount: number;
  lifecycleChecksPassed: number;
  offlineSupported: boolean;
  score: number; // 0..100 composite score
  lifecycleChecks: readonly InstallerLifecycleCheck[];
}

export interface InstallerComparisonMatrix {
  timestamp: string;
  variants: Record<InstallerVariantId, InstallerExperimentResult>;
  preferredVariantId: InstallerVariantId;
  preferredVariantName: string;
  decisionReasoning: readonly string[];
  offlinePrivacyCompliant: boolean;
  metrics: {
    maxSizeSavingsPercent: number;
    fastestInstallSec: number;
    mostMaintainableVariant: InstallerVariantId;
  };
}

export type WindowsEnvironmentId =
  | 'win10_x64_clean'
  | 'win11_x64_clean'
  | 'win11_arm64_prism'
  | 'win_server2022_x64';

export interface WindowsEnvironmentConfig {
  id: WindowsEnvironmentId;
  osName: string;
  version: string;
  architecture: 'x64' | 'arm64';
  isCleanSnapshot: boolean;
  hasWebView2Preinstalled: boolean;
  hasVcRedistPreinstalled: boolean;
  hasNodeOrElectronInstalled: boolean;
}

export type InstallPathCategory =
  | 'standard_per_user'
  | 'custom_program_files_spaces'
  | 'unicode_accented_profile'
  | 'non_default_drive';

export interface InstallPathCase {
  id: InstallPathCategory;
  description: string;
  targetPath: string;
  hasSpaces: boolean;
  hasUnicode: boolean;
  isCustomDrive: boolean;
  requiresAdminElevation: boolean;
  passed: boolean;
  error?: string | undefined;
}

export type PrerequisiteId = 'webview2' | 'vcredist' | 'python_runtime' | 'surrealdb_bin';

export interface PrerequisiteCheckResult {
  prerequisiteId: PrerequisiteId;
  name: string;
  presentInEnvironment: boolean;
  recoveryStrategy: string;
  messagingCorrect: boolean;
  gracefulFallbackPassed: boolean;
  error?: string | undefined;
}

export interface UpgradePathValidation {
  sourceVersion: string;
  targetVersion: string;
  sourceCategory: 'legacy_electron_monolithic';
  targetCategory: 'native_host_core_minimal';
  userDataPreserved: boolean;
  surrealDbMigrated: boolean;
  settingsPreserved: boolean;
  legacyFilesCleaned: boolean;
  passed: boolean;
  durationMs: number;
}

export interface ProcessCleanupCheck {
  phase: 'after_shutdown' | 'after_uninstall';
  monitoredProcesses: readonly string[];
  activeProcessesFound: readonly string[];
  orphanServicesFound: readonly string[];
  zeroOrphansVerified: boolean;
  passed: boolean;
}

export interface InstallerArtifactHash {
  variantId: InstallerVariantId;
  artifactName: string;
  fileSizeBytes: number;
  sha256: string;
  md5: string;
  buildProvenance: string;
}

export interface UnexecutedCleanMachineReport {
  timestamp: string;
  packet: 'L5.3';
  preferredVariantId: InstallerVariantId;
  status: 'not-run';
  environmentsPlanned: Record<WindowsEnvironmentId, WindowsEnvironmentConfig>;
  installPathsPlanned: readonly Omit<InstallPathCase, 'passed'>[];
  environmentsEvaluated: Record<string, never>;
  pathEdgeCases: readonly [];
  prerequisitesEvaluated: readonly [];
  upgradeValidation: null;
  processCleanup: null;
  installerHashes: readonly InstallerArtifactHash[];
  allPassed: false;
  blockedOnWindowsNote: string;
}

export interface CleanMachineValidationReport {
  timestamp: string;
  packet: 'L5.3';
  preferredVariantId: InstallerVariantId;
  environmentsEvaluated: Record<WindowsEnvironmentId, {
    config: WindowsEnvironmentConfig;
    freshInstallPassed: boolean;
    workloadPassed: boolean;
    shutdownPassed: boolean;
    uninstallPassed: boolean;
    reinstallPassed: boolean;
  }>;
  pathEdgeCases: readonly InstallPathCase[];
  prerequisitesEvaluated: readonly PrerequisiteCheckResult[];
  upgradeValidation: UpgradePathValidation;
  processCleanup: Record<'shutdown' | 'uninstall', ProcessCleanupCheck>;
  installerHashes: readonly InstallerArtifactHash[];
  allPassed: boolean;
  blockedOnWindowsNote?: string | undefined;
}
