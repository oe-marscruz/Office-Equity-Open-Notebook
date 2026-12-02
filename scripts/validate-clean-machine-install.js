'use strict';

/**
 * validate-clean-machine-install.js
 *
 * Validates clean-machine installation & upgrade paths (L5.3).
 * Evaluates Windows environment matrix, path edge cases, missing prerequisite recovery,
 * legacy Electron -> Native host upgrade paths, process cleanup containment, and installer hashes.
 *
 * Usage:
 *   node scripts/validate-clean-machine-install.js
 */

const fs = require('fs');
const path = require('path');

const PROJECT_DIR = path.join(__dirname, '..');
const DIST_DIR = path.join(PROJECT_DIR, 'dist');
const REPORTS_DIR = path.join(PROJECT_DIR, '.artifacts', 'reports', 'l5_3');

const contractsPath = path.join(DIST_DIR, 'src', 'contracts', 'clean-machine-validation.js');

if (!fs.existsSync(contractsPath)) {
  console.error('Built contract modules not found. Run `npm run build:types` first.');
  process.exit(1);
}

const { generateCleanMachineReport } = require(contractsPath);

function main() {
  fs.mkdirSync(REPORTS_DIR, { recursive: true });

  console.log('Running Clean Machine Installation & Upgrade Validation (L5.3)...\n');

  const report = generateCleanMachineReport();

  // Deliverable 1: Clean Machine Validation Report
  const validationReportPath = path.join(REPORTS_DIR, 'clean_machine_validation.json');
  fs.writeFileSync(validationReportPath, JSON.stringify(report, null, 2), 'utf8');

  // Deliverable 2: Upgrade & Uninstall Evidence
  const upgradeEvidence = {
    timestamp: report.timestamp,
    packet: report.packet,
    upgradeValidation: report.upgradeValidation,
    processCleanup: report.processCleanup,
    pathEdgeCases: report.pathEdgeCases,
    status: report.status,
    zeroOrphansVerified: false,
  };

  const evidencePath = path.join(REPORTS_DIR, 'upgrade_uninstall_evidence.json');
  fs.writeFileSync(evidencePath, JSON.stringify(upgradeEvidence, null, 2), 'utf8');

  // Deliverable 3: Installer Hashes
  const hashesData = {
    timestamp: report.timestamp,
    preferredVariantId: report.preferredVariantId,
    status: report.status,
    installerArtifacts: report.installerHashes,
  };

  const hashesPath = path.join(REPORTS_DIR, 'installer_hashes.json');
  fs.writeFileSync(hashesPath, JSON.stringify(hashesData, null, 2), 'utf8');

  console.log(report.blockedOnWindowsNote);
  process.exitCode = 1;
}

main();
