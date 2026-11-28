const path = require('path');

module.exports = {
  entry: { guest: './guest/index.ts', rendezvous: './guest/tracker.ts', 'guest-access': './guest/guest-access.ts' },
  target: 'web',
  output: {
    path: path.resolve(__dirname, 'dist/guest'),
    filename: '[name].js',
    iife: true,
    library: { name: 'HavvnBrowser', type: 'window' },
  },
  resolve: {
    extensions: ['.ts', '.js'],
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        use: {
          loader: 'ts-loader',
          options: { configFile: 'tsconfig.guest.json' },
        },
        exclude: /node_modules/,
      },
    ],
  },
  performance: { hints: false },
};
