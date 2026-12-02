/* Rebuild the extension into build/ whenever a source file changes. */

/* eslint-disable @typescript-eslint/no-var-requires */

process.env.NODE_ENV = process.env.NODE_ENV || 'development';

const webpack = require('webpack');

// Only the Chrome extension config; skip the Node test bundle.
const config = require('../webpack.config')[0];
delete config.chromeExtensionBoilerplate;

// Keep the files Chrome has loaded in place between rebuilds.
config.plugins = config.plugins.filter(
  p => p.constructor.name !== 'CleanWebpackPlugin');

webpack(config).watch({ aggregateTimeout: 300 }, (err, stats) => {
  const time = new Date().toLocaleTimeString();

  if (err) {
    console.error(`[${time}] build crashed:`, err);
    return;
  }

  const { errors } = stats.toJson({ all: false, errors: true });
  const seconds = ((stats.endTime - stats.startTime) / 1000).toFixed(1);

  console.log(
    `[${time}] rebuilt build/ in ${seconds}s` +
    (errors.length ? `, ${errors.length} error(s):` : '')
  );

  errors.forEach(e =>
    console.log(`  ${e.moduleName || 'build'}: ${e.message.trim()}`));
});

console.log('Watching src/ for changes. Load build/ as an unpacked extension.');
