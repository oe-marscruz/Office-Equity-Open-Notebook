const fs = require('fs');
const { execFileSync } = require('child_process');
const path = require('path');

// dist also holds packaged installers. Clean only the compiler's output trees.
for (const directory of ['src', 'scripts']) {
  fs.rmSync(path.join(__dirname, '..', 'dist', directory), { recursive: true, force: true });
}

// Bypass npx by invoking the local tsc binary using node directly
const tscPath = path.join(__dirname, '../node_modules/typescript/bin/tsc');
execFileSync(process.execPath, [tscPath], { stdio: 'inherit', cwd: path.join(__dirname, '../') });
