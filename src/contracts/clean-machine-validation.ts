import { createHash } from 'node:crypto';
import type { WindowsEnvironmentId, WindowsEnvironmentConfig, InstallPathCase, InstallerArtifactHash, UnexecutedCleanMachineReport } from '../types';

export const SUPPORTED_WINDOWS_ENVIRONMENTS: Record<WindowsEnvironmentId, WindowsEnvironmentConfig> = {
  win10_x64_clean: {
    id: 'win10_x64_clean',
    osName: 'Windows 10 Pro 22H2',
    version: '10.0.19045',
    architecture: 'x64',
    isCleanSnapshot: true,
    hasWebView2Preinstalled: false,
    hasVcRedistPreinstalled: true,
    hasNodeOrElectronInstalled: false,
  },
  win11_x64_clean: {
    id: 'win11_x64_clean',
    osName: 'Windows 11 Enterprise 23H2',
    version: '10.0.22631',
    architecture: 'x64',
    isCleanSnapshot: true,
    hasWebView2Preinstalled: true,
    hasVcRedistPreinstalled: true,
    hasNodeOrElectronInstalled: false,
  },
  win11_arm64_prism: {
    id: 'win11_arm64_prism',
    osName: 'Windows 11 Pro ARM64 (Prism Emulation)',
    version: '10.0.26100',
    architecture: 'arm64',
    isCleanSnapshot: true,
    hasWebView2Preinstalled: true,
    hasVcRedistPreinstalled: true,
    hasNodeOrElectronInstalled: false,
  },
  win_server2022_x64: {
    id: 'win_server2022_x64',
    osName: 'Windows Server 2022 Datacenter',
    version: '10.0.20348',
    architecture: 'x64',
    isCleanSnapshot: true,
    hasWebView2Preinstalled: false,
    hasVcRedistPreinstalled: true,
    hasNodeOrElectronInstalled: false,
  },
};

/**
 * Lists path configurations for the Windows validation run.
 */
export function plannedInstallPaths(): Omit<InstallPathCase, 'passed'>[] {
  return [
    {
      id: 'standard_per_user',
      description: 'Standard per-user LocalAppData installation path',
      targetPath: 'C:\\Users\\TestUser\\AppData\\Local\\Programs\\OfficeEquity',
      hasSpaces: false,
      hasUnicode: false,
      isCustomDrive: false,
      requiresAdminElevation: false,
    },
    {
      id: 'custom_program_files_spaces',
      description: 'Program Files directory containing spaces in path',
      targetPath: 'C:\\Program Files\\Office Equity Open Notebook',
      hasSpaces: true,
      hasUnicode: false,
      isCustomDrive: false,
      requiresAdminElevation: true,
    },
    {
      id: 'unicode_accented_profile',
      description: 'User profile directory containing accented unicode characters',
      targetPath: 'C:\\Users\\José Müller\\AppData\\Local\\Programs\\OfficeEquity',
      hasSpaces: true,
      hasUnicode: true,
      isCustomDrive: false,
      requiresAdminElevation: false,
    },
    {
      id: 'non_default_drive',
      description: 'Secondary non-system target drive',
      targetPath: 'D:\\Apps\\OEN',
      hasSpaces: false,
      hasUnicode: false,
      isCustomDrive: true,
      requiresAdminElevation: false,
    },
  ];
}

type InstallerInput = Pick<InstallerArtifactHash, 'variantId' | 'artifactName' | 'buildProvenance'> & { bytes: Uint8Array };

export function generateInstallerHashes(artifacts: readonly InstallerInput[] = []): InstallerArtifactHash[] {
  return artifacts.map(({ bytes, ...metadata }) => ({
    ...metadata,
    fileSizeBytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    md5: createHash('md5').update(bytes).digest('hex'),
  }));
}

/** The contract runner has no VM execution results. Only supplied installer bytes can be measured here. */
export function generateCleanMachineReport(artifacts: readonly InstallerInput[] = []): UnexecutedCleanMachineReport {
  return {
    timestamp: new Date().toISOString(),
    packet: 'L5.3',
    preferredVariantId: 'core_minimal_nsis_addon',
    status: 'not-run',
    environmentsPlanned: SUPPORTED_WINDOWS_ENVIRONMENTS,
    installPathsPlanned: plannedInstallPaths(),
    environmentsEvaluated: {},
    pathEdgeCases: [],
    prerequisitesEvaluated: [],
    upgradeValidation: null,
    processCleanup: null,
    installerHashes: generateInstallerHashes(artifacts),
    allPassed: false,
    blockedOnWindowsNote: 'Clean Windows VM install, workload, shutdown, upgrade and uninstall observations are required.',
  };
}
