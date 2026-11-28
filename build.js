// Builds victoria-plus.user.js from app/ (markup, styles, code) + data/districts.json
// Usage: node build.js   (bump VERSION for every update so Tampermonkey offers it)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const VERSION = '0.3.3';
const RAW = 'https://raw.githubusercontent.com/Ethan-TK/victoria-plus/main/victoria-plus.user.js';
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const ascii = s => s.replace(/[^\x00-\x7f]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const packed = zlib.deflateRawSync(fs.readFileSync(path.join(__dirname, 'data', 'districts.json')), { level: 9 }).toString('base64');
const html = read('app/body.html').replace(/[^\x00-\x7f]/g, c => '&#' + c.codePointAt(0) + ';');
const css = read('app/app.css').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/ ?([{};,>]) ?/g, '$1').replace(/;}/g, '}');

const out = `// ==UserScript==
// @name         VictoriaDesk Plus
// @namespace    victoria-plus
// @version      ${VERSION}
// @description  A ResultsDesk-style live results app for the 2026 Victorian state election, on the VEC's results pages: map, districts, trends, who is ahead and by how much.
// @homepageURL  https://github.com/Ethan-TK/victoria-plus
// @downloadURL  ${RAW}
// @updateURL    ${RAW}
// @match        https://www.vec.vic.gov.au/results/2026-results/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==
// Boundaries: Vicmap Admin State Assembly polygons (Victorian Electoral Commission), licensed CC BY 4.0, thinned for display.
// Results: read by your browser from the VEC's own district result pages (provisional, as published). Not affiliated with the VEC.
(() => {
const VIC_DATA = "${packed}";
const VD_CSS = ${JSON.stringify(css)};
const VD_HTML = ${JSON.stringify(html)};
${ascii(read('app/provider.js'))}
function VD_APP() {
${ascii(read('app/app.js'))}
}
${read('app/launcher.js')}
})();
`;
fs.writeFileSync(path.join(__dirname, 'victoria-plus.user.js'), out);
console.log('built victoria-plus.user.js', VERSION, out.length, 'bytes');
