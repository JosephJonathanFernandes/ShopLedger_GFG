// Date utilities for ShopLedger (Indian DD/MM/YYYY stored format)

function pad2(n) {
  return ('0' + n).slice(-2);
}

exports.pad2 = pad2;

exports.today = function () {
  var d = new Date();
  return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear();
};

exports.normalizeDateKey = function (str) {
  if (!str) return '';
  var s = String(str).trim();
  if (s.indexOf('-') !== -1) {
    var p = s.split('-');
    if (p.length === 3) {
      return p[2] + '/' + p[1] + '/' + p[0];
    }
  }
  return s;
};

// Comparable YYYY-MM-DD key for chronological comparison (DD/MM/YYYY sorts wrongly as text)
exports.comparableKey = function (str) {
  var s = exports.normalizeDateKey(str);
  var parts = s.split('/');
  if (parts.length !== 3) return '';
  if (!parts.every(function (p) { return /^\d+$/.test(p); })) return '';
  var y = Number(parts[2]), m = Number(parts[1]), d = Number(parts[0]);
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900) return '';
  return parts[2] + '-' + pad2(parts[1]) + '-' + pad2(parts[0]);
};

exports.parseDate = function (str) {
  var key = exports.comparableKey(str);
  if (!key) return null;
  var p = key.split('-');
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
};

exports.getFiscalYear = function (dateStr) {
  var s = exports.normalizeDateKey(dateStr);
  var parts = s.split('/');
  if (parts.length !== 3) return 'FY21-22';
  var month = parseInt(parts[1], 10);
  var year = parseInt(parts[2], 10);
  if (month >= 4) {
    return 'FY' + String(year).slice(-2) + '-' + String(year + 1).slice(-2);
  }
  return 'FY' + String(year - 1).slice(-2) + '-' + String(year).slice(-2);
};

exports.daysBetween = function (a, b) {
  var da = exports.parseDate(a);
  var db = b ? exports.parseDate(b) : new Date();
  if (!da || !db) return 0;
  return Math.round((db - da) / 86400000);
};
