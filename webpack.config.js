const path = require("path");

/** @type {import('webpack').Configuration} */
module.exports = {
  target: "node",
  mode: "none",

  entry: "./src/extension.ts",

  output: {
    path: path.resolve(__dirname, "dist"),
    filename: "extension.js",
    libraryTarget: "commonjs2"
  },

  externals: {
    vscode: "commonjs vscode"
  },

  resolve: {
    extensions: [".ts", ".js"],
    alias: {
      "webview-ui": false
    }
  },

  module: {
    rules: [
      {
        test: /\.ts$/,
        include: path.resolve(__dirname, "src"),
        exclude: [
          /node_modules/,
          /webview-ui/
        ],
        use: [
          {
            loader: "ts-loader",
            options: {
              configFile: path.resolve(__dirname, "tsconfig.json"),
              onlyCompileBundledFiles: true
            }
          }
        ]
      }
    ]
  },

  devtool: "source-map",

  infrastructureLogging: {
    level: "log"
  }
};