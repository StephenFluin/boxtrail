/* Copyright(c) 2018-2021 Philip Mulcahy. */

/* eslint-disable @typescript-eslint/no-var-requires */

const webpack = require("webpack");
const path = require("path");
const env = require("./utils/env");
const CopyWebpackPlugin = require("copy-webpack-plugin");

const chrome_extension_options = {
    target: 'web',
    mode: process.env.NODE_ENV || "development",
    entry: {
        inject: path.join(__dirname, "src", "js", "inject.ts"),
        background: path.join(__dirname, "src", "js", "background.ts"),
        control: path.join(__dirname, "src", "js", "control.ts"),
    },
    output: {
        path: path.join(__dirname, "build"),
        filename: "[name].bundle.js",
        clean: true
    },
    module: {
        rules: [
            {
                test: /\.tsx?$/,
                exclude: /node_modules/,
                use: [
                    {
                        loader: 'ts-loader',
                        options: {
                            compilerOptions: {outDir: "./build"},
                            // Type-check only what the extension bundles.
                            // Otherwise watch mode reports stale errors from
                            // test files it never re-reads; npm run lint
                            // checks everything.
                            onlyCompileBundledFiles: true,
                        },
                    }
                ],
            }
        ]
    },
    resolve: {
        extensions: ['.tsx', '.ts', '.js'],
        alias: {
            // util.parseStringToDOM only needs jsdom under Node (tests); the
            // browser has DOMParser. Keep the Node-only library out of the
            // extension bundles.
            jsdom: false,
        },
    },
    plugins: [
        // expose and write the allowed env vars on the compiled bundle
        new webpack.EnvironmentPlugin({NODE_ENV: "development"}),
        new CopyWebpackPlugin({
            patterns: [
                {
                    from: "src/manifest.json",
                    transform: function (content, _path) {
                        // generates the manifest file using the package.json informations
                        return Buffer.from(
                            JSON.stringify({
                                description: process.env.npm_package_description,
                                version: process.env.npm_package_version,
                                ...JSON.parse(content.toString())
                            })
                        );
                    }
                },
                { from: "node_modules/datatables.net-dt/css/dataTables.dataTables.min.css" },
                { from: "src/html/popup.html" },
                { from: "src/img/icon128.png" },
                { from: "src/img/icon48.png" },
                { from: "src/img/icon32.png" },
                { from: "src/img/icon16.png" },
                { from: "src/styles/inject.css" },
                { from: "src/styles/popup.css" }
            ]
        })
    ]
};

const node_options = {
    target: 'node',
    mode: process.env.NODE_ENV || "development",
    entry: {
        nodejs_tests: path.join(__dirname, "src", "tests", "order_scraping", "order_scrape.test.ts"),
    },
    output: {
        path: path.join(__dirname, "build-node"),
        filename: "[name].bundle.js",
        clean: true
    },
    module: {
        rules: [
            {
                test: /\.tsx?$/,
                exclude: /node_modules/,
                use: [
                    {
                        loader: 'ts-loader',
                        options: {compilerOptions: {outDir: "./build-node"}}
                    }
                ],
            }
        ]
    },
    resolve: {
        alias: {},
        extensions: ['.tsx', '.ts', '.js'],
    },
    plugins: [
        // expose and write the allowed env vars on the compiled bundle
        new webpack.EnvironmentPlugin({NODE_ENV: "development"}),
        // Optional native add-ons that jsdom and ws probe for inside
        // try/catch. Ignoring them makes those probes see "not installed".
        new webpack.IgnorePlugin({
            resourceRegExp: /^(canvas|@napi-rs\/canvas|bufferutil|utf-8-validate)$/,
        }),
    ]
};

if (env.NODE_ENV === "development") {
    chrome_extension_options.devtool = "inline-source-map";
    node_options.devtool = "inline-source-map";
}

module.exports = [chrome_extension_options, node_options];
