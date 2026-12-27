const path = require('node:path');
const HtmlWebpackPlugin = require('html-webpack-plugin');

const root = path.resolve(__dirname, '../..');

module.exports = {
  mode: 'development',
  devtool: false,
  entry: path.join(__dirname, 'preview.ts'),
  output: { path: path.join(root, 'artifacts/spiral-preview'), filename: 'preview.js', publicPath: './' },
  resolve: { extensions: ['.ts', '.js'] },
  module: {
    rules: [{
      test: /\.ts$/,
      exclude: /node_modules/,
      loader: 'ts-loader',
      options: { configFile: path.join(root, 'tsconfig.guest.json'), onlyCompileBundledFiles: true },
    }],
  },
  plugins: [new HtmlWebpackPlugin({ template: path.join(__dirname, 'index.html') })],
};
