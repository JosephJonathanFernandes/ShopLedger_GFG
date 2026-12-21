var config = require('./../config');

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Delivery challan / dispatch note: quantities only, no pricing (for warehouse handover).
exports.render = function (order) {
  var shop = config.shop;
  var totalQty = 0;
  var rows = (order.items || []).map(function (it, idx) {
    totalQty += Number(it.qty || 0);
    return '<tr><td>' + (idx + 1) + '</td><td><strong>' + esc(it.name) + '</strong>' +
      '<div style="font-size:11px;color:#64748b">SKU: ' + esc(it.sku || '-') + '</div></td>' +
      '<td>' + esc(it.hsn || '-') + '</td><td class="r"><strong>' + esc(it.qty) + '</strong> ' + esc(it.unit || '') + '</td></tr>';
  }).join('');
  return '<!doctype html><html><head><meta charset="utf-8"><title>Delivery Challan #' + order.id + '</title>' +
    '<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:#f1f5f9;color:#0f172a;margin:0;padding:32px 16px}' +
    '.sheet{max-width:780px;margin:0 auto;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:32px}' +
    '.hdr{display:flex;justify-content:space-between;border-bottom:2px solid #0f172a;padding-bottom:18px;margin-bottom:20px}' +
    '.shop-title{font-size:22px;font-weight:700;margin:0}.meta{font-size:13px;color:#475569;line-height:1.5}' +
    '.badge{display:inline-block;padding:4px 10px;border-radius:4px;font-size:11px;font-weight:700;text-transform:uppercase;background:#fef3c7;color:#92400e}' +
    'table{width:100%;border-collapse:collapse;font-size:13px;margin-bottom:20px}th{background:#f1f5f9;text-align:left;padding:10px 8px}' +
    'td{padding:10px 8px;border-bottom:1px solid #e2e8f0}.r{text-align:right}' +
    '.sign{display:flex;justify-content:space-between;margin-top:48px;font-size:13px;color:#334155}' +
    '.sign div{border-top:1px solid #0f172a;padding-top:8px;width:200px}' +
    '.btn-print{background:#0f172a;color:#fff;border:none;padding:8px 16px;border-radius:5px;cursor:pointer;font-weight:600}' +
    '@media print{body{background:#fff;padding:0}.sheet{border:none;padding:0}.btn-print{display:none}}</style></head><body>' +
    '<div class="sheet"><div class="hdr"><div><h1 class="shop-title">' + esc(shop.name) + '</h1>' +
    '<div class="meta">' + esc(shop.address) + '<br>Phone: ' + esc(shop.phone) + '</div></div>' +
    '<div style="text-align:right"><span class="badge">Delivery Challan</span>' +
    '<h2 style="margin:8px 0 2px;font-size:18px">CH-' + esc(order.id) + (order.token ? ' &middot; Token #' + esc(order.token) : '') + '</h2>' +
    '<div class="meta">Order Date: ' + esc(order.date) + '<br>Status: ' + esc((order.status || 'pending').toUpperCase()) + '</div></div></div>' +
    '<div style="font-size:13px;margin-bottom:16px"><strong>Deliver To:</strong> ' + esc(order.customer || 'Walk-in') +
    (order.phone ? ' &middot; ' + esc(order.phone) : '') +
    (order.deliveryDate ? '<br><strong>Delivery by:</strong> ' + esc(order.deliveryDate) : '') +
    (order.source ? '<br><strong>Channel:</strong> ' + esc(order.source.toUpperCase()) : '') +
    (order.notes ? '<br><strong>Note:</strong> ' + esc(order.notes) : '') + '</div>' +
    '<table><thead><tr><th>#</th><th>Item</th><th>HSN</th><th class="r">Qty to Dispatch</th></tr></thead><tbody>' + rows + '</tbody></table>' +
    '<div style="font-size:13px"><strong>Total units:</strong> ' + totalQty + ' across ' + (order.items || []).length + ' line(s). Prices are on the tax invoice.</div>' +
    '<div class="sign"><div>Prepared by</div><div>Received by (customer sign)</div></div>' +
    '<div style="margin-top:24px"><button class="btn-print" onclick="window.print()">Print Challan</button></div>' +
    '</div></body></html>';
};
