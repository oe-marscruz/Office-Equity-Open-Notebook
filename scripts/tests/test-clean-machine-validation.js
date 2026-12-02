'use strict';

/**
 * Contract test suite for Clean Machine Installation & Upgrade Validation (L5.3).
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');

const PROJECT_DIR = path.resolve(__dirname, '../..');
const DIST_DIR = path.join(PROJECT_DIR, 'dist');
const contractsPath = path.join(DIST_DIR, 'src', 'contracts', 'clean-machine-validation.js');

if (!fs.existsSync(contractsPath)) {
  console.error('Built contract modules not found. Run `npm run build:types` first.');
  process.exit(1);
}

const {
  SUPPORTED_WINDOWS_ENVIRONMENTS,
  plannedInstallPaths,
  generateInstallerHashes,
  generateCleanMachineReport,
} = require(contractsPath);

function runTests() {
  console.log('Running Clean Machine Installation & Upgrade Validation Contract Tests (L5.3)...\n');

  // Test 1: Supported Windows Environments
  console.log('Test 1: Windows Environment Matrix');
  assert.ok(SUPPORTED_WINDOWS_ENVIRONMENTS.win10_x64_clean, 'Windows 10 x64 clean environment must exist');
  assert.ok(SUPPORTED_WINDOWS_ENVIRONMENTS.win11_x64_clean, 'Windows 11 x64 clean environment must exist');
  assert.ok(SUPPORTED_WINDOWS_ENVIRONMENTS.win11_arm64_prism, 'Windows 11 ARM64 Prism environment must exist');
  assert.ok(SUPPORTED_WINDOWS_ENVIRONMENTS.win_server2022_x64, 'Windows Server 2022 x64 environment must exist');
  console.log('✓ Windows Environment Matrix definitions verified.');

  // Test 2: Installation Path Edge Cases
  console.log('\nTest 2: Installation Path Edge Cases');
  const pathCases = plannedInstallPaths();
  assert.strictEqual(pathCases.length, 4, 'Must evaluate 4 path edge cases');

  const spacesCase = pathCases.find((c) => c.id === 'custom_program_files_spaces');
  assert.ok(spacesCase && spacesCase.hasSpaces, 'Program Files spaces case must be present and flagged');

  const unicodeCase = pathCases.find((c) => c.id === 'unicode_accented_profile');
  assert.ok(unicodeCase && unicodeCase.hasUnicode, 'Unicode profile case must be present and flagged');

  const driveCase = pathCases.find((c) => c.id === 'non_default_drive');
  assert.ok(driveCase && driveCase.isCustomDrive, 'Non-default drive case must be present and flagged');
  console.log('✓ Install path edge cases verified.');

  const report = generateCleanMachineReport();
  assert.strictEqual(report.status, 'not-run');
  assert.strictEqual(report.allPassed, false);
  assert.deepStrictEqual(report.environmentsEvaluated, {});
  assert.deepStrictEqual(report.installerHashes, []);
  assert.strictEqual(report.upgradeValidation, null);
  assert.strictEqual(report.processCleanup, null);
  assert.ok(pathCases.every(testCase => !('passed' in testCase)));

  const artifact = { variantId: 'portable_zip_per_user', artifactName: 'fixture.zip',
    buildProvenance: 'test', bytes: Buffer.from('abc') };
  const [hash] = generateInstallerHashes([artifact]);
  assert.strictEqual(hash.fileSizeBytes, 3);
  assert.strictEqual(hash.sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.strictEqual(hash.md5, '900150983cd24fb0d6963f7d28e17f72');
  assert.deepStrictEqual(generateCleanMachineReport([artifact]).installerHashes, [hash]);
}

runTests();
