// Syntax-check every JS file in the repo (excluding node_modules/data).
// Usage: npm run check
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ROOT = path.join(__dirname, '..');
var SKIP = new Set(['node_modules', 'data', '.git']);
var failures = 0;
var checked = 0;

function walk(dir) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
    if (SKIP.has(entry.name)) return;
    var full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    if (entry.isFile() && entry.name.endsWith('.js')) {
      checked++;
      try {
        new vm.Script(fs.readFileSync(full, 'utf8'), { filename: full });
      } catch (e) {
        failures++;
        console.error('SYNTAX ERROR ' + path.relative(ROOT, full) + ': ' + e.message);
      }
    }
  });
}

walk(ROOT);
if (failures) {
  console.error('check failed: ' + failures + ' file(s) of ' + checked);
  process.exit(1);
}
console.log('check passed: ' + checked + ' files');
