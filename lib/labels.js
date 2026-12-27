// Printable shelf/barcode labels (HTML): product name, price, SKU, barcode bars.

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function bars(code) {
  var s = String(code || '');
  var out = '';
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    out += '<span style="display:inline-block;width:' + (1 + (c % 3)) + 'px;height:26px;background:#000;margin-right:' + (1 + (c % 2)) + 'px;vertical-align:top"></span>';
  }
  return out || '<span style="display:inline-block;width:40px;height:26px;background:#000"></span>';
}

exports.render = function (products) {
  var cells = (products || []).map(function (p) {
    var code = p.barcode || p.sku || ('SKU-' + p.id);
    return '<div class="label"><div class="name">' + esc(p.name) + '</div>' +
      '<div class="price">Rs.' + Number(p.price || 0).toFixed(2) + (p.unit ? ' / ' + esc(p.unit) : '') + '</div>' +
      '<div class="bars">' + bars(code) + '</div>' +
      '<div class="code">' + esc(code) + ' · ' + esc(p.sku || '') + '</div></div>';
  }).join('');
  return '<!doctype html><html><head><meta charset="utf-8"><title>Shelf Labels</title>' +
    '<style>@page{margin:6mm}body{font-family:Arial,sans-serif;margin:0}' +
    '.grid{display:flex;flex-wrap:wrap;gap:8px}.label{width:58mm;border:1px dashed #94a3b8;padding:8px 10px;page-break-inside:avoid}' +
    '.name{font-weight:700;font-size:13px}.price{font-size:12px;margin:2px 0}.bars{margin:4px 0}.code{font-size:10px;color:#475569}' +
    '@media print{body{margin:0}}</style></head><body><div class="grid">' + cells + '</div>' +
    '<script>window.onload=function(){/* print manually */}<\/script></body></html>';
};
