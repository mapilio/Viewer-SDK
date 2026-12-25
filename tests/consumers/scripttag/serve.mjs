import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { serveFolders } from '../shared/serve.mjs';

const DIST = 'node_modules/@mapilio/viewer/dist';
const integrity = JSON.parse(readFileSync(`${DIST}/integrity.json`, 'utf8'));

const pages = {
  viewer: [
    'mapilio-viewer-map.min.js',
    'mapilio-viewer.min.js',
    'mapilio-viewer-providers.min.js',
    'locales/tr.min.js',
  ],
  core: ['mapilio-viewer-core.min.js', 'mapilio-viewer-providers.min.js'],
  both: ['mapilio-viewer-core.min.js', 'mapilio-viewer.min.js'],
  embed: ['mapilio-embed.min.js'],
};

mkdirSync('public');
for (const [name, files] of Object.entries(pages)) {
  const scripts = files.map(
    (file) => `<script src="/dist/${file}" integrity="${integrity[file]}" crossorigin="anonymous"></script>`,
  );
  writeFileSync(
    `public/${name}.html`,
    `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Street</title>
${scripts.join('\n')}
</head>
<body><div id="street"></div></body>
</html>
`,
  );
}

serveFolders(
  { '/': 'public', '/dist/': DIST, '/shared/': '../shared' },
  { 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'" },
);
