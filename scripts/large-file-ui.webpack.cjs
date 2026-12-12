const path = require('node:path');
const base = require('./room-sync-ui.webpack.cjs');
module.exports = { ...base,
  entry: path.resolve(__dirname, 'fixtures/large-file-ui.tsx'),
  module: { rules: [...base.module.rules, { test: /\.svg$/, type: 'asset/resource' }] },
  output: { path: path.resolve(__dirname, '../dist/large-file-ui'), filename: 'fixture.js' },
};
