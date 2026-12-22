var config = require('./../config');

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function money(n) { return 'Rs.' + Number(n || 0).toFixed(2); }

// 80mm thermal receipt (monospace, auto-print friendly).
exports.render = function (order) {
  var shop = config.shop;
  var narrow = shop.receiptWidth === '58mm';
  var pageW = narrow ? '58mm' : '80mm';
  var bodyW = narrow ? '48mm' : '72mm';
  var rows = (order.items || []).map(function (it) {
    return '<tr><td>' + esc(it.name) + '<br><span class="dim">' + esc(it.qty) + ' x ' + money(it.price) + '</span></td>' +
      '<td class="r">' + money(Number(it.price) * Number(it.qty)) + '</td></tr>';
  }).join('');
  var tendered = order.amountReceived != null && order.amountReceived !== ''
    ? '<tr><td>Received</td><td class="r">' + money(order.amountReceived) + '</td></tr>' +
      '<tr><td>Change</td><td class="r">' + money(order.changeDue || 0) + '</td></tr>' : '';
  return '<!doctype html><html><head><meta charset="utf-8"><title>Receipt #' + order.id + '</title>' +
    '<style>@page{size:' + pageW + ' auto;margin:2mm}body{font-family:monospace;width:' + bodyW + ';margin:0 auto;font-size:12px;color:#000}' +
    '.c{text-align:center}.r{text-align:right}.dim{color:#555}table{width:100%;border-collapse:collapse}' +
    'td{padding:2px 0;vertical-align:top}hr{border:none;border-top:1px dashed #000;margin:8px 0}' +
    '.grand{font-size:15px;font-weight:bold}@media print{.no-print{display:none}}</style></head><body>' +
    '<div class="c"><strong>' + esc(shop.name) + '</strong>' + (order.status === 'cancelled' ? '<br><strong>*** CANCELLED ***</strong>' : '') + '<br>' + esc(shop.address) + '<br>' + esc(shop.phone) +
    '<br>GSTIN: ' + esc(shop.gstin) + '</div><hr>' +
    '<div>Bill #:' + order.id + ' &nbsp; Date: ' + esc(order.date) + '<br>Customer: ' + esc(order.customer || 'Walk-in') +
    '<br>Mode: ' + esc((order.paymentMode || 'cash').toUpperCase()) + (order.coupon ? '<br>Coupon: ' + esc(order.coupon) : '') + '</div><hr>' +
    '<table>' + rows + '</table><hr>' +
    '<table>' +
    '<tr><td>Subtotal</td><td class="r">' + money(order.subtotal) + '</td></tr>' +
    (order.discount ? '<tr><td>Discount</td><td class="r">-' + money(order.discount) + '</td></tr>' : '') +
    '<tr><td>GST</td><td class="r">' + money(order.tax) + '</td></tr>' +
    (order.deliveryCharge ? '<tr><td>Delivery</td><td class="r">' + money(order.deliveryCharge) + '</td></tr>' : '') +
    '<tr class="grand"><td>TOTAL</td><td class="r">' + money(order.total) + '</td></tr>' +
    '<tr><td colspan="2" style="font-size:10px">' + esc(require('./words').inWords(order.total)) + '</td></tr>' +
    tendered +
    '</table>' + (shop.upiId ? '<hr><div class="c">UPI: ' + esc(shop.upiId) + '<br>upi://pay?pa=' + encodeURIComponent(shop.upiId) + '&amp;am=' + Number(order.total || 0).toFixed(2) + '&amp;cu=INR</div>' : '') +
    '<hr><div class="c">Dhanyavaad! Visit again.<br>' + esc(shop.tagline || '') + '</div>' +
    '<button class="no-print" onclick="window.print()" style="width:100%;margin-top:10px;padding:8px">Print Receipt</button>' +
    '</body></html>';
};
