var express = require('express');
var store = require('../lib/store');
var inventory = require('../lib/inventory');
var pricing = require('../lib/pricing');
var coupons = require('../lib/coupons');
var orders = require('../lib/orders');
var ledger = require('../lib/ledger');
var config = require('../config');

var router = express.Router();

// Interstate supply (customer GSTIN state != shop state) attracts IGST, not CGST+SGST.
function isInterstate(customer) {
  if (!customer || !customer.gstin) return false;
  var custState = String(customer.gstin).slice(0, 2).toUpperCase();
  var m = String(config.shop.stateCode || '').match(/^\d{2}/);
  return !!(m && custState !== m[0] && /^\d{2}$/.test(custState));
}

function priceFor(product, customer) {
  // Priority: per-customer contract price > wholesale tier > retail price.
  if (customer && customer.priceList && customer.priceList[String(product.id)] != null) {
    var contract = Number(customer.priceList[String(product.id)]);
    if (contract > 0) return contract;
  }
  if (customer && customer.type === 'Wholesale' && product.wholesalePrice) {
    return Number(product.wholesalePrice);
  }
  return product.price;
}

// Core order creation, shared by POST /orders and POST /orders/:id/repeat.
// Returns {status, body} instead of writing the response.
function createOrder(db, body) {
  body = body || {};
  // Idempotency: a retried submission with the same key returns the original order.
  var idemKey = body.idempotencyKey ? String(body.idempotencyKey) : '';
  if (idemKey && db.idempotencyKeys && db.idempotencyKeys[idemKey]) {
    var existingOrder = orders.get(db, db.idempotencyKeys[idemKey]);
    if (existingOrder) return { status: 200, order: existingOrder, idempotent: true };
  }
  if (!body.items || !body.items.length) {
    return { status: 400, error: 'Pick at least one item to place an order' };
  }

  var customerId = body.customerId ? Number(body.customerId) : null;
  var customer = customerId ? ledger.findCustomer(db, customerId) : null;

  // Quick-create: a typed walk-in name can become a Khata account on the spot.
  if (!customer && body.createCustomer && String(body.customer || '').trim()) {
    var createdCust = ledger.createCustomer(db, {
      name: String(body.customer).trim(),
      phone: body.phone || '',
      email: body.email || '',
      type: body.customerType === 'Wholesale' ? 'Wholesale' : 'Retail',
      creditLimit: body.creditLimit != null ? Number(body.creditLimit) : undefined
    });
    if (!createdCust.ok) return { status: 400, error: createdCust.error };
    customer = createdCust.customer;
    customerId = customer.id;
  }

  var items = [];
  for (var i = 0; i < body.items.length; i++) {
    var p = inventory.find(db.products, body.items[i].id != null ? body.items[i].id : body.items[i].productId);
    if (!p) return { status: 400, error: 'Unknown product ID ' + (body.items[i].id != null ? body.items[i].id : body.items[i].productId) };
    if (p.active === false) return { status: 400, error: 'Product is inactive: ' + p.name };
    var parsedQ = inventory.parseQty(p, body.items[i].qty != null ? body.items[i].qty : 1);
    if (!parsedQ.ok) {
      return { status: 400, error: 'Invalid quantity for ' + p.name + (inventory.isDecimalProduct(p) ? ' (positive number required)' : ' (whole number required)') };
    }
    var q = parsedQ.qty;

    var existing = null;
    for (var j = 0; j < items.length; j++) if (items[j].id === p.id) existing = items[j];
    if (existing) {
      existing.qty += q;
    } else {
      items.push({
        id: p.id, sku: p.sku, name: p.name, hsn: p.hsn, gstRate: p.gstRate,
        price: priceFor(p, customer), qty: q
      });
    }
  }

  items = inventory.applyOffers(items, db.products);

  var stock = inventory.check(db.products, items);
  if (!stock.ok) return { status: 409, error: stock.msg };

  var sub = pricing.subtotal(items);
  var minOrderValue = Number(config.shop.minOrderValue || 0);
  if (minOrderValue > 0 && sub < minOrderValue) {
    return { status: 400, error: 'Minimum order value is Rs.' + minOrderValue + ' (cart subtotal Rs.' + sub + ')' };
  }
  var rawCoupon = coupons.normalizeCode(body.coupon);
  if (rawCoupon) {
    var checkCoupon = coupons.validate(rawCoupon, sub, db);
    if (!checkCoupon.valid) return { status: 400, error: checkCoupon.error };
  }

  // Loyalty redemption: 1 point = Rs.1 off (capped at balance and subtotal).
  var redeemPoints = Math.max(0, Math.floor(Number(body.redeemPoints || 0)));
  var pointsDiscount = 0;
  if (redeemPoints > 0) {
    if (!customer) return { status: 400, error: 'Select a customer account to redeem points' };
    var balance = Math.floor(Number(customer.pointsBalance || 0));
    if (redeemPoints > balance) return { status: 400, error: 'Insufficient points: balance is ' + balance + ', requested ' + redeemPoints };
    redeemPoints = Math.min(redeemPoints, Math.floor(sub));
    pointsDiscount = redeemPoints;
  }

  var manualDiscount = Math.round(Math.min(Math.max(0, Number(body.manualDiscount || 0)), Math.max(0, sub - pointsDiscount)) * 100) / 100;
  // Approval threshold: cashiers cannot give >20% (points+manual) discount.
  if (body.actorRole === 'cashier' && sub > 0 && (pointsDiscount + manualDiscount) / sub > 0.2) {
    return { status: 403, error: 'Discount over 20% needs an admin PIN' };
  }
  var deliveryCharge = body.deliveryCharge != null && body.deliveryCharge !== ''
    ? Math.round(Math.max(0, Number(body.deliveryCharge) || 0) * 100) / 100 : 0;
  var customerTier = customer ? ledger.tierForLifetime(customer.totalBilled || 0) : null;
  var interstate = isInterstate(customer);
  var totals = pricing.computeTotals(items, rawCoupon, db, pointsDiscount + manualDiscount, { interstate: interstate });
  var paymentMode = (body.paymentMode || 'cash').toLowerCase();
  if (['cash', 'upi', 'card', 'khata', 'neft'].indexOf(paymentMode) === -1) {
    return { status: 400, error: 'Unsupported payment mode: ' + paymentMode };
  }
  var orderStatus = (body.status || 'completed').toLowerCase();
  if (['completed', 'pending'].indexOf(orderStatus) === -1) {
    return { status: 400, error: 'New orders can only be completed or pending' };
  }
  var orderSource = (body.source || 'counter').toLowerCase();
  if (['counter', 'phone', 'whatsapp', 'online'].indexOf(orderSource) === -1) {
    return { status: 400, error: 'Unsupported order source: ' + orderSource };
  }
  var deliveryDate = body.deliveryDate || '';
  if (deliveryDate && !require('../lib/dates').comparableKey(deliveryDate)) {
    return { status: 400, error: 'Invalid delivery date: ' + deliveryDate };
  }
  // Split payments: [{mode, amount}] — cash/upi/card/neft portions.
  var payments = [];
  var paymentsSum = 0;
  if (Array.isArray(body.payments)) {
    for (var pi = 0; pi < body.payments.length; pi++) {
      var pm = String((body.payments[pi] || {}).mode || '').toLowerCase();
      var pa = Math.round(Number(body.payments[pi].amount || 0) * 100) / 100;
      if (!(pa > 0)) continue;
      if (['cash', 'upi', 'card', 'neft'].indexOf(pm) === -1) {
        return { status: 400, error: 'Unsupported split payment mode: ' + pm };
      }
      payments.push({ mode: pm, amount: pa });
      paymentsSum = Math.round((paymentsSum + pa) * 100) / 100;
    }
  }
  var goodsTotal = totals.total;
  var freeAbove = Number(config.shop.freeDeliveryAbove || 0);
  if (deliveryCharge > 0 && freeAbove > 0 && goodsTotal >= freeAbove) {
    deliveryCharge = 0; // free-delivery threshold waived the charge
  }
  var grandTotal = Math.round((goodsTotal + deliveryCharge) * 100) / 100;
  if (payments.length) {
    if (paymentMode === 'khata') {
      if (paymentsSum > grandTotal) return { status: 400, error: 'Part payments exceed the bill total' };
    } else if (paymentsSum < grandTotal) {
      return { status: 400, error: 'Split payments (Rs.' + paymentsSum + ') are less than the bill total (Rs.' + grandTotal + ')' };
    }
  } else if (body.amountReceived != null && body.amountReceived !== '' && Number(body.amountReceived) < grandTotal && paymentMode !== 'khata') {
    return { status: 400, error: 'Amount received is less than the bill total' };
  }
  // Compatibility: paymentMode becomes the largest tendered portion.
  var effectiveMode = paymentMode;
  if (payments.length && paymentMode !== 'khata') {
    var best = payments[0];
    payments.forEach(function (p) { if (p.amount > best.amount) best = p; });
    effectiveMode = best.mode;
  }
  var effectiveReceived = payments.length ? paymentsSum : body.amountReceived;

  var customerName = customer ? customer.name : ((body.customer || '').trim() || 'Walk-in');

  if (paymentMode === 'khata') {
    if (!customerId || !customer) {
      return { status: 400, error: 'Select a registered Khata customer account for credit billing' };
    }
    var khataRes = ledger.chargeOrderToKhata(db, customerId, grandTotal);
    if (!khataRes.ok) return { status: 409, error: khataRes.error };
    // Part-payments at billing settle immediately against the new debit.
    payments.forEach(function (p) {
      ledger.recordSettlement(db, customerId, p.amount, p.mode, 'Part payment at billing');
    });
  }

  // Points are only spent/earned once the order is committed (on goods value,
  // multiplied by the customer's loyalty tier captured before this order).
  var pointsEarned = customer ? ledger.pointsForAmount(goodsTotal) * (customerTier ? customerTier.multiplier : 1) : 0;
  if (customer && redeemPoints) ledger.adjustPoints(db, customerId, -redeemPoints);
  if (customer && pointsEarned) ledger.adjustPoints(db, customerId, pointsEarned);

  var batchesTouched = require('../lib/core').consumeForOrder(db, items);

  inventory.reserve(db.products, items);

  var order = orders.add(db, {
    customer: customerName,
    customerId: customerId,
    gstin: customer ? (customer.gstin || '') : '',
    paymentMode: effectiveMode,
    payments: payments.length ? payments : null,
    status: orderStatus,
    items: items,
    coupon: rawCoupon,
    subtotal: totals.subtotal,
    discount: totals.discount,
    tax: totals.tax,
    cgst: totals.cgst,
    sgst: totals.sgst,
    igst: totals.igst,
    interstate: totals.interstate,
    taxable: totals.taxable,
    total: grandTotal,
    deliveryCharge: deliveryCharge,
    amountReceived: effectiveReceived != null && effectiveReceived !== '' ? Number(effectiveReceived) : null,
    notes: body.notes || '',
    phone: body.phone || (customer ? customer.phone : ''),
    email: body.email || (customer ? customer.email || '' : ''),
    pointsTier: customerTier ? customerTier.name : null,
    pointsEarned: pointsEarned,
    pointsRedeemed: redeemPoints,
    pointsDiscount: pointsDiscount,
    manualDiscount: manualDiscount,
    createdBy: body.createdBy || '',
    salesmanId: body.salesmanId || null,
    salesmanName: (function () {
      if (!body.salesmanId) return body.salesmanName || '';
      var sm = (db.salesmen || []).filter(function (x) { return String(x.id) === String(body.salesmanId); })[0];
      return sm ? sm.name : (body.salesmanName || '');
    })(),
    source: orderSource,
    deliveryDate: deliveryDate,
    shiftId: (function () { try { var cs = require('../lib/manage').currentShift(db); return cs ? cs.id : null; } catch (e) { return null; } })()
  });

  if (idemKey) {
    if (!db.idempotencyKeys) db.idempotencyKeys = {};
    db.idempotencyKeys[idemKey] = order.id;
  }

  if (batchesTouched && batchesTouched.length) order.batches = batchesTouched;
  return { status: 201, order: order };
}

router.get('/orders', function (req, res) {
  var db = store.read();
  var filters = {
    status: req.query.status || 'all',
    search: req.query.search || '',
    from: req.query.from || '',
    to: req.query.to || '',
    paymentMode: req.query.paymentMode || '',
    customerId: req.query.customerId || ''
  };
  var list = orders.list(db, filters);
  // Optional pagination: ?page=1&limit=25 returns an envelope; default stays a plain array.
  if (req.query.page != null || req.query.limit != null) {
    var limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 25));
    var page = Math.max(1, parseInt(req.query.page, 10) || 1);
    var total = list.length;
    var pages = Math.max(1, Math.ceil(total / limit));
    return res.json({
      orders: list.slice((page - 1) * limit, page * limit),
      total: total, page: page, pages: pages, limit: limit
    });
  }
  res.json(list);
});

router.get('/orders/:id', function (req, res) {
  var db = store.read();
  var o = orders.get(db, req.params.id);
  if (!o) return res.status(404).json({ error: 'Order not found' });
  res.json(o);
});

router.post('/orders', function (req, res) {
  var db = store.read();
  var payload = Object.assign({}, req.body || {});
  if (!payload.createdBy && req.user) payload.createdBy = req.user.name;
  if (req.user) payload.actorRole = req.user.role;
  var result = createOrder(db, payload);
  if (!result.order) {
    // A failed Khata charge may have mutated nothing; stock is only reserved on success.
    return res.status(result.status).json({ error: result.error });
  }
  if (!result.idempotent) {
    store.appendAudit(db, 'ORDER_CREATED', (req.user ? req.user.name + ' · ' : '') + 'Order #' + result.order.id + ' (' + result.order.customer + ') Rs.' + result.order.total.toFixed(2));
  }
  store.write(db);
  res.status(result.status || 201).json(result.order);
});

router.post('/orders/:id/email', async function (req, res) {
  var db = store.read();
  var o = orders.get(db, req.params.id);
  if (!o) return res.status(404).json({ error: 'Order not found' });
  var cust = o.customerId ? ledger.findCustomer(db, o.customerId) : null;
  var to = (req.body || {}).to || o.email || (cust && cust.email) || '';
  if (!to) return res.status(400).json({ error: 'No email address: pass {to} or add an email to the customer' });
  var result = await require('../lib/mailer').sendInvoiceEmail(o, to, null, db);
  if (!result.ok) return res.status(result.error && result.error.indexOf('not configured') !== -1 ? 503 : 400).json({ error: result.error });
  store.appendAudit(db, 'INVOICE_EMAILED', 'Order #' + o.id + ' emailed to ' + to);
  store.write(db);
  res.json(result);
});

router.post('/orders/:id/dispatch', function (req, res) {
  var db = store.read();
  var result = orders.dispatch(db, req.params.id, (req.body || {}).assignedTo || '', (req.body || {}).deliveryCharge);
  if (!result.ok) return res.status(400).json({ error: result.error });
  store.appendAudit(db, 'ORDER_DISPATCHED', 'Order #' + result.order.id + ' dispatched' + (result.order.dispatchedTo ? ' to ' + result.order.dispatchedTo : ''));
  store.write(db);
  res.json(result.order);
});

router.post('/orders/:id/repeat', function (req, res) {
  var db = store.read();
  var orig = orders.get(db, req.params.id);
  if (!orig) return res.status(404).json({ error: 'Order not found' });
  if (orig.status === 'cancelled') return res.status(400).json({ error: 'Cannot repeat a cancelled order; restore it instead' });
  var body = (req.body || {});
  var result = createOrder(db, {
    items: (orig.items || []).map(function (i) { return { id: i.id, qty: i.qty }; }),
    customerId: orig.customerId,
    customer: orig.customer,
    paymentMode: body.paymentMode || orig.paymentMode,
    status: body.status || 'completed',
    coupon: body.coupon != null ? body.coupon : orig.coupon,
    createdBy: req.user ? req.user.name : '',
    source: body.source || orig.source || 'counter',
    deliveryDate: body.deliveryDate != null ? body.deliveryDate : (orig.deliveryDate || ''),
    idempotencyKey: body.idempotencyKey || '',
    amountReceived: body.amountReceived,
    notes: body.notes || ('Repeated from order #' + orig.id)
  });
  if (!result.order) return res.status(result.status).json({ error: result.error });
  result.order.repeatOf = orig.id;
  store.appendAudit(db, 'ORDER_REPEATED', 'Order #' + result.order.id + ' repeated from #' + orig.id);
  store.write(db);
  res.status(201).json(result.order);
});

router.post('/orders/:id/restore', function (req, res) {
  var db = store.read();
  var result = orders.restore(db, req.params.id);
  if (!result.ok) return res.status(400).json({ error: result.error });
  store.appendAudit(db, 'ORDER_RESTORED', 'Order #' + result.order.id + ' restored');
  store.write(db);
  res.json(result.order);
});

router.post('/orders/:id/cancel', function (req, res) {
  var db = store.read();
  var reason = (req.body && req.body.reason) ? req.body.reason : 'Cancelled from order desk';
  var result = orders.cancel(db, req.params.id, reason);

  if (!result.ok) {
    return res.status(400).json({ error: result.error });
  }

  store.appendAudit(db, 'ORDER_CANCELLED', 'Order #' + result.order.id + ' cancelled');
  store.write(db);

  res.json(result.order);
});

module.exports = router;
module.exports.createOrder = createOrder;
module.exports.priceFor = priceFor;
