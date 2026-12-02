'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

module.exports = function createTestOutput() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oe-test-output-'));
  process.once('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
