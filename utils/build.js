/* Copyright(c) 2025 Philip Mulcahy. */

 
const webpack = require("webpack");
 
const config = require("../webpack.config");

delete config.chromeExtensionBoilerplate;

webpack(
    config,
    function (err, stats) {
        if (err) {
            throw err;
        }

        const info = stats.toJson({ all: false, errors: true, warnings: true });

        info.warnings.forEach(w => console.warn(`warning: ${w.message.trim()}`));

        if (stats.hasErrors()) {
            info.errors.forEach(e => console.error(
                `error in ${e.moduleName || 'build'}: ${e.message.trim()}`));
            console.error(`Build failed with ${info.errors.length} error(s).`);
            process.exitCode = 1;
        } else {
            console.log('Build succeeded.');
        }
    }
);
