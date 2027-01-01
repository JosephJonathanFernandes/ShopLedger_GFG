var dates = require('./dates');
var inventory = require('./inventory');
var ledger = require('./ledger');

exports.add = function (db, orderData) {
  var orderDate = orderData.date || dates.today();
  var dailyToken = 1 + (db.orders || []).filter(function (o) { return o.date === orderDate; }).length;
  var order = {
    id: db.nextOrderId++,
    token: orderData.token != null ? orderData.token : dailyToken,
    createdAt: orderData.createdAt || new Date().toISOString(),
    shiftId: orderData.shiftId || null,
    manualDiscount: orderData.manualDiscount || 0,
    gstin: orderData.gstin || '',
    createdBy: orderData.createdBy || '',
    salesmanId: orderData.salesmanId || null,
    salesmanName: orderData.salesmanName || '',
    source: orderData.source || 'counter',
    deliveryDate: orderData.deliveryDate || '',
    date: orderDate,
    customer: orderData.customer || 'Walk-in',
    customerId: orderData.customerId || null,
    paymentMode: orderData.paymentMode || 'cash',
    status: orderData.status || 'completed',
    items: orderData.items || [],
    coupon: orderData.coupon || '',
    subtotal: orderData.subtotal,
    discount: orderData.discount,
    tax: orderData.tax,
    cgst: orderData.cgst != null ? orderData.cgst : undefined,
    sgst: orderData.sgst != null ? orderData.sgst : undefined,
    igst: orderData.igst != null ? orderData.igst : undefined,
    interstate: !!orderData.interstate,
    taxable: orderData.taxable != null ? orderData.taxable : undefined,
    total: orderData.total,
    amountReceived: orderData.amountReceived != null && orderData.amountReceived !== '' ? Number(orderData.amountReceived) : null,
    changeDue: orderData.amountReceived != null && orderData.amountReceived !== '' ? Math.round((Number(orderData.amountReceived) - Number(orderData.total)) * 100) / 100 : null,
    notes: orderData.notes || '',
    phone: orderData.phone || '',
    email: orderData.email || '',
    deliveryCharge: orderData.deliveryCharge ? Math.round(Number(orderData.deliveryCharge) * 100) / 100 : 0,
    dispatchedTo: orderData.dispatchedTo || '',
    pointsTier: orderData.pointsTier || null,
    payments: orderData.payments || null,
    pointsEarned: orderData.pointsEarned || 0,
    pointsRedeemed: orderData.pointsRedeemed || 0,
    pointsDiscount: orderData.pointsDiscount || 0
  };

  db.orders.push(order);
  return order;
};

exports.get = function (db, id) {
  for (var i = 0; i < db.orders.length; i++) {
    if (String(db.orders[i].id) === String(id)) return db.orders[i]; // loose-by-design id match
  }
  return null;
};

// Added Aug 2021 (Rohit): cancel an order and release its inventory
exports.cancel = function (db, id, reason) {
  var order = exports.get(db, id);
  if (!order) return { ok: false, error: 'Order not found' };
  if (order.status === 'cancelled') {
    return { ok: false, error: 'Order #' + order.id + ' is already cancelled' };
  }

  order.status = 'cancelled';
  order.cancelledAt = dates.today();
  order.cancelReason = reason || 'Cancelled by operator';

  // Return items to stock
  inventory.release(db.products, order.items);

  // If billed to customer khata, reverse the debit on their credit account
  if (order.paymentMode === 'khata' && order.customerId) {
    ledger.reverseOrderDebit(db, order.customerId, order.total);
  }
  // Loyalty: refund redeemed points first, then claw back earned points.
  if (order.customerId && (order.pointsRedeemed || order.pointsEarned)) {
    if (order.pointsRedeemed) ledger.adjustPoints(db, order.customerId, Number(order.pointsRedeemed));
    if (order.pointsEarned) ledger.adjustPoints(db, order.customerId, -Number(order.pointsEarned));
  }

  return { ok: true, order: order };
};

// Lists orders with optional search, status, and date range filters (newest first)
exports.list = function (db, filters) {
  var opts = filters || {};
  var list = db.orders.slice();

  if (opts.status && opts.status !== 'all') {
    list = list.filter(function (o) {
      return (o.status || 'completed') === opts.status;
    });
  }

  if (opts.search) {
    var q = String(opts.search).toLowerCase().trim();
    list = list.filter(function (o) {
      var idMatch = String(o.id).indexOf(q) !== -1;
      var custMatch = String(o.customer || 'Walk-in').toLowerCase().indexOf(q) !== -1;
      var couponMatch = String(o.coupon || '').toLowerCase().indexOf(q) !== -1;
      var phoneMatch = String(o.phone || '').indexOf(q) !== -1;
      var itemMatch = (o.items || []).some(function (i) { return String(i.name || '').toLowerCase().indexOf(q) !== -1; });
      var notesMatch = String(o.notes || '').toLowerCase().indexOf(q) !== -1;
      return idMatch || custMatch || couponMatch || phoneMatch || itemMatch || notesMatch;
    });
  }

  if (opts.from) {
    var fromKey = dates.comparableKey(opts.from);
    list = list.filter(function (o) {
      return dates.comparableKey(o.date) >= fromKey;
    });
  }

  if (opts.to) {
    var toKey = dates.comparableKey(opts.to);
    list = list.filter(function (o) {
      return dates.comparableKey(o.date) <= toKey;
    });
  }

  if (opts.paymentMode) {
    list = list.filter(function (o) { return (o.paymentMode || 'cash') === opts.paymentMode; });
  }
  if (opts.customerId) {
    list = list.filter(function (o) { return String(o.customerId) === String(opts.customerId); });
  }

  // newest first (chronological, then highest id)
  return list.sort(function (a, b) {
    var ka = dates.comparableKey(a.date);
    var kb = dates.comparableKey(b.date);
    if (ka !== kb) return ka < kb ? 1 : -1;
    return Number(b.id) - Number(a.id);
  });
};

var TRANSITIONS = {
  pending: ['dispatched', 'completed', 'cancelled'],
  dispatched: ['completed', 'cancelled'],
  completed: ['cancelled'],
  cancelled: ['completed']
};

// Mark a pending order as out for delivery, optionally assigning it to a person.
// deliveryCharge (optional) is added to the order total once, at dispatch.
exports.dispatch = function (db, id, assignedTo, deliveryCharge) {
  var order = exports.get(db, id);
  if (!order) return { ok: false, error: 'Order not found' };
  if ((order.status || 'completed') !== 'pending') {
    return { ok: false, error: 'Only pending orders can be dispatched (order #' + order.id + ' is ' + order.status + ')' };
  }
  if (deliveryCharge != null && deliveryCharge !== '') {
    var charge = Math.round(Number(deliveryCharge) * 100) / 100;
    if (!(charge >= 0)) return { ok: false, error: 'Delivery charge must be >= 0' };
    var previous = Number(order.deliveryCharge || 0);
    order.deliveryCharge = charge;
    order.total = Math.round((Number(order.total || 0) - previous + charge) * 100) / 100;
  }
  order.status = 'dispatched';
  order.dispatchedTo = String(assignedTo || '').trim();
  order.dispatchedAt = new Date().toISOString();
  return { ok: true, order: order };
};

// Undo a cancellation: re-check stock, re-deduct, re-charge Khata.
exports.restore = function (db, id) {
  var order = exports.get(db, id);
  if (!order) return { ok: false, error: 'Order not found' };
  if (order.status !== 'cancelled') return { ok: false, error: 'Order #' + order.id + ' is not cancelled' };
  var stock = inventory.check(db.products, order.items || []);
  if (!stock.ok) return { ok: false, error: stock.msg };
  if (order.paymentMode === 'khata' && order.customerId) {
    var khataRes = ledger.chargeOrderToKhata(db, order.customerId, order.total);
    if (!khataRes.ok) return { ok: false, error: khataRes.error };
  }
  inventory.reserve(db.products, order.items || []);
  if (order.customerId) {
    if (order.pointsRedeemed) ledger.adjustPoints(db, order.customerId, -Number(order.pointsRedeemed));
    if (order.pointsEarned) ledger.adjustPoints(db, order.customerId, Number(order.pointsEarned));
  }
  order.status = 'completed';
  order.restoredAt = dates.today();
  delete order.cancelledAt;
  delete order.cancelReason;
  return { ok: true, order: order };
};

exports.setStatus = function (db, id, next, reason) {
  var order = exports.get(db, id);
  if (!order) return { ok: false, error: 'Order not found' };
  var cur = order.status || 'completed';
  var allowed = TRANSITIONS[cur] || [];
  if (allowed.indexOf(next) === -1) {
    return { ok: false, error: 'Cannot move order #' + order.id + ' from ' + cur + ' to ' + next };
  }
  if (next === 'cancelled') return exports.cancel(db, id, reason);
  if (cur === 'cancelled' && next === 'completed') return exports.restore(db, id);
  order.status = next;
  order.updatedAt = new Date().toISOString();
  return { ok: true, order: order };
};
