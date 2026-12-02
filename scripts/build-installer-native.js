'use strict';

const path = require('path');
const { arg, buildInstaller } = require('./lib/nsis-installer');

const app = arg('--app');
const out = arg('--out');
buildInstaller({
  appDir: app ? path.resolve(app) : undefined,
  distDir: out ? path.resolve(out) : undefined,
});
