// Builds victoria-plus.user.js from src/victoria.js + data/districts.json
// Usage: node build.js   (bump VERSION for every update so Tampermonkey offers it)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const VERSION = '0.1.1';
const RAW = 'https://raw.githubusercontent.com/Ethan-TK/victoria-plus/main/victoria-plus.user.js';
const code = fs.readFileSync(path.join(__dirname, 'src', 'victoria.js'), 'utf8');
const data = fs.readFileSync(path.join(__dirname, 'data', 'districts.json'));
const packed = zlib.deflateRawSync(data, { level: 9 }).toString('base64');

const out = `// ==UserScript==
// @name         Victoria 2026 results map
// @namespace    victoria-plus
// @version      ${VERSION}
// @description  A live map of the 88 Victorian Legislative Assembly districts on the VEC's 2026 results pages: who is ahead where, counted so far, tap a district for the numbers.
// @homepageURL  https://github.com/Ethan-TK/victoria-plus
// @downloadURL  ${RAW}
// @updateURL    ${RAW}
// @match        https://www.vec.vic.gov.au/results/2026-results/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==
// Boundaries: Vicmap Admin State Assembly polygons (Victorian Electoral Commission), licensed CC BY 4.0, thinned for display.
// Results: read from the VEC's own district result pages (provisional, as published). Not affiliated with the VEC.
(() => {
const VIC_DATA = "${packed}";
${code}
})();
`;
fs.writeFileSync(path.join(__dirname, 'victoria-plus.user.js'), out);
console.log('built victoria-plus.user.js', VERSION, out.length, 'bytes');
