#!/usr/bin/env node

/**
 * Mechanical Verifier for Antigravity-Android Studio Orchestrator.
 * Executes TypeScript builds and contract/regression test suites.
 */

const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const PROJECT_ROOT = path.resolve(__dirname, '../..');
function runScript(file) {
  try {
    const stdout = execFileSync(process.execPath, [file], {
      cwd: PROJECT_ROOT,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { passed: true, output: stdout.trim() };
  } catch (err) {
    return {
      passed: false,
      output: (err.stdout ? err.stdout : '') + (err.stderr ? err.stderr : err.message),
    };
  }
}

function runVerification() {
  const results = [];

  console.log('--- [1/2] Running TypeScript Type Check & Build ---');
  const typecheck = runScript('scripts/build-types.js');
  results.push({ name: 'build:types', passed: typecheck.passed, output: typecheck.output });
  if (typecheck.passed) {
    console.log('✓ TypeScript build succeeded.');
  } else {
    console.error('✗ TypeScript build failed:\n' + typecheck.output);
    return { allPassed: false, results };
  }

  console.log('\n--- [2/2] Running Mechanical Test Suites ---');
  const testDir = path.join(PROJECT_ROOT, 'scripts/tests');
  const testFiles = fs.readdirSync(testDir)
    .filter(file => file.startsWith('test-') && file.endsWith('.js'))
    .sort();

  for (const file of testFiles) {
    const res = runScript(path.join(testDir, file));
    results.push({ name: file, passed: res.passed, output: res.output });
    if (res.passed) {
      console.log(`✓ ${file}: PASSED`);
    } else {
      console.error(`✗ ${file}: FAILED\n${res.output}`);
    }
  }

  const allPassed = results.every(r => r.passed);
  console.log('\n========================================');
  console.log(`Verification Summary: ${allPassed ? 'ALL PASSED' : 'FAILURES DETECTED'}`);
  console.log(`Total Suites: ${results.length} | Passed: ${results.filter(r => r.passed).length} | Failed: ${results.filter(r => !r.passed).length}`);
  console.log('========================================');

  return { allPassed, results };
}

if (require.main === module) {
  const { allPassed } = runVerification();
  process.exit(allPassed ? 0 : 1);
}

module.exports = { runVerification };
