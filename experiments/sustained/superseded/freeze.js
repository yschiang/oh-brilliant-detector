'use strict'; // node freeze.js：記下每一支程式和參數檔的雜湊 → frozen.json。特別的題目和最後一批，讀之前先核對
const fs = require('fs'), path = require('path'), crypto = require('crypto'), FILES = ['lib.js', 'fix.js', 'grid.js', 'table.js', 'picks.js', 'run.js', 'picks.json', 'fixed.json'];
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, f))).digest('hex'), walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const snap = () => { const h = crypto.createHash('sha256'); walk(path.join(__dirname, '_snapshot')).sort().forEach(f => h.update(path.relative(__dirname, f)).update(fs.readFileSync(f))); return h.digest('hex'); };
const now = () => Object.assign(Object.fromEntries(FILES.map(f => [f, sha(f)])), { _snapshot: snap() });
const diff = () => { const a = JSON.parse(fs.readFileSync(path.join(__dirname, 'frozen.json'), 'utf8')).sha256, b = now(); return Object.keys(b).filter(k => a[k] !== b[k]); };
function verify() { const d = diff(); if (d.length) throw new Error('凍結之後改過：' + d.join('、')); }
module.exports = { verify, diff, now };
if (require.main === module) { fs.writeFileSync(path.join(__dirname, 'frozen.json'), JSON.stringify({ at: new Date().toISOString(), sha256: now() }, null, 1)); console.log(fs.readFileSync(path.join(__dirname, 'frozen.json'), 'utf8')); }
