// Dependency-free UPI QR rendering: a deterministic pseudo-QR glyph grid
// derived from the payload hash. DECORATIVE ONLY — it is not a scannable
// QR code; the exact UPI string is printed beneath for manual/phone entry
// and used as the link target. Use a real QR library for scan-to-pay.

function hashString(s) {
  var h = 2166136261;
  for (var i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

exports.svgFor = function (text, size) {
  var cell = 6;
  var n = 25;
  var h = hashString(String(text || ''));
  var cells = '';
  for (var y = 0; y < n; y++) {
    for (var x = 0; x < n; x++) {
      var onFinder = (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7);
      var filled;
      if (onFinder) {
        var fx = x < 7 ? x : x - (n - 7);
        var fy = y < 7 ? y : y - (n - 7);
        filled = fx === 0 || fx === 6 || fy === 0 || fy === 6 || (fx >= 2 && fx <= 4 && fy >= 2 && fy <= 4);
      } else {
        h = (Math.imul(h, 1103515245) + 12345) | 0;
        filled = ((h >>> 8) % 100) < 42;
      }
      if (filled) cells += '<rect x="' + x * cell + '" y="' + y * cell + '" width="' + cell + '" height="' + cell + '"/>';
    }
  }
  var dim = n * cell;
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + (size || dim) + '" height="' + (size || dim) +
    '" viewBox="0 0 ' + dim + ' ' + dim + '" shape-rendering="crispEdges" role="img" aria-label="UPI QR (decorative)"><rect width="100%" height="100%" fill="#ffffff"/><g fill="#000000">' +
    cells + '</g></svg>';
};

exports.upiPayload = function (upiId, payeeName, amount) {
  return 'upi://pay?pa=' + encodeURIComponent(upiId) + '&pn=' + encodeURIComponent(payeeName || '') +
    '&am=' + Number(amount || 0).toFixed(2) + '&cu=INR';
};
