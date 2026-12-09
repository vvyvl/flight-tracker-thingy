// Copies third-party browser assets from node_modules into public/vendor so the site
// loads NO scripts from any CDN (strict CSP: script-src 'self').
import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('public/vendor', { recursive: true });
copyFileSync('node_modules/three/build/three.min.js', 'public/vendor/three.min.js');
copyFileSync('node_modules/topojson-client/dist/topojson-client.min.js', 'public/vendor/topojson-client.min.js');
copyFileSync('node_modules/world-atlas/countries-110m.json', 'public/vendor/countries-110m.json');
console.log('vendor files updated');
