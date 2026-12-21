// On-disk JSON snapshot backups with rotation (keeps the newest 10).
// Backups live next to the DB file: <dbDir>/backups/shopledger-<timestamp>.json

var fs = require('fs');
var path = require('path');

var NAME_RE = /^shopledger-[0-9TZ.:-]+-?\d*\.json$/;
var KEEP = 10;

function stamp(d) {
  return d.toISOString().replace(/[:.]/g, '-');
}

exports.backupDirFor = function (dbFile) {
  return path.join(path.dirname(dbFile), 'backups');
};

exports.createBackup = function (db, dir) {
  fs.mkdirSync(dir, { recursive: true });
  var name = 'shopledger-' + stamp(new Date()) + '.json';
  var file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(db, null, 2));
  // rotate: keep newest KEEP
  var names = exports.listBackups(dir).map(function (b) { return b.name; });
  names.slice(KEEP).forEach(function (old) {
    try { fs.unlinkSync(path.join(dir, old)); } catch (e) {}
  });
  var st = fs.statSync(file);
  return { name: name, path: file, size: st.size, createdAt: st.mtime.toISOString() };
};

exports.listBackups = function (dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(function (n) { return NAME_RE.test(n); })
    .map(function (n) {
      var st = fs.statSync(path.join(dir, n));
      return { name: n, size: st.size, createdAt: st.mtime.toISOString() };
    })
    .sort(function (a, b) { return a.name < b.name ? 1 : -1; });
};

exports.parseBackup = function (dir, name) {
  var safe = path.basename(String(name || ''));
  if (!NAME_RE.test(safe)) return { ok: false, error: 'Invalid backup name' };
  var file = path.join(dir, safe);
  if (!fs.existsSync(file)) return { ok: false, error: 'Backup not found: ' + safe };
  var parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return { ok: false, error: 'Backup file is corrupt: ' + safe };
  }
  if (!parsed || !Array.isArray(parsed.products) || !Array.isArray(parsed.orders)) {
    return { ok: false, error: 'Backup file does not look like a ShopLedger DB: ' + safe };
  }
  return { ok: true, name: safe, db: require('./store').ensureStructure(parsed) };
};
