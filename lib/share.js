// Share helpers: Indian phone normalization, bill text, WhatsApp deep links.

exports.normalizePhoneIN = function (phone) {
  var digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) return '91' + digits;
  if (digits.length === 11 && digits[0] === '0') return '91' + digits.slice(1);
  if (digits.length === 12 && digits.indexOf('91') === 0) return digits;
  if (digits.length > 12) return digits.slice(-12);
  return null;
};

function money(n) { return 'Rs.' + Number(n || 0).toFixed(2); }

exports.billText = function (order) {
  var lines = ['Bill #' + order.id + ' (' + order.date + ') - ' + (order.customer || 'Walk-in')];
  (order.items || []).forEach(function (it) {
    lines.push(it.qty + ' x ' + it.name + ' = ' + money(Number(it.qty) * Number(it.price)));
  });
  lines.push('Subtotal ' + money(order.subtotal) + (order.discount ? ' | Discount -' + money(order.discount) : '') + ' | GST ' + money(order.tax));
  if (order.pointsDiscount) lines.push('Points discount -' + money(order.pointsDiscount));
  if (order.manualDiscount) lines.push('Manual discount -' + money(order.manualDiscount));
  lines.push('TOTAL ' + money(order.total));
  return lines.join('\n');
};

exports.whatsappUrl = function (order, phoneOverride) {
  var phone = exports.normalizePhoneIN(phoneOverride != null ? phoneOverride : order.phone);
  if (!phone) return null;
  return 'https://wa.me/' + phone + '?text=' + encodeURIComponent(exports.billText(order));
};
