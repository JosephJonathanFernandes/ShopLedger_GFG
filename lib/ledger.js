var dates = require('./dates');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

function findCustomer(db, id) {
  if (!id || !db.customers) return null;
  for (var i = 0; i < db.customers.length; i++) {
    if (db.customers[i].id == id) return db.customers[i];
  }
  return null;
}

exports.findCustomer = findCustomer;

exports.listCustomers = function (db) {
  return (db.customers || []).map(function (c) {
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      type: c.type || 'Retail',
      gstin: c.gstin || '',
      creditLimit: c.creditLimit || 5000,
      creditDays: c.creditDays != null ? Number(c.creditDays) : 30,
      openingBalance: c.openingBalance || 0,
      totalBilled: c.totalBilled || 0,
      totalSettled: c.totalSettled || 0,
      pointsBalance: Math.max(0, Math.floor(Number(c.pointsBalance || 0))),
      tier: exports.tierForLifetime(c.totalBilled || 0),
      email: c.email || '',
      priceList: c.priceList || {},
      active: c.active !== false,
      balance: round2((c.openingBalance || 0) + (c.totalBilled || 0) - (c.totalSettled || 0))
    };
  });
};

// Called when an order is placed with paymentMode === 'khata'
exports.chargeOrderToKhata = function (db, customerId, orderTotal) {
  var c = findCustomer(db, customerId);
  if (!c) return { ok: false, error: 'Customer account not found for Khata billing' };
  if (c.active === false) return { ok: false, error: 'Khata account is inactive (credit hold) for ' + c.name };

  var currentBalance = round2((c.openingBalance || 0) + (c.totalBilled || 0) - (c.totalSettled || 0));
  var projected = round2(currentBalance + Number(orderTotal));

  if (c.creditLimit && projected > c.creditLimit) {
    return {
      ok: false,
      error: 'Khata credit limit exceeded for ' + c.name + ' (Limit: ₹' + c.creditLimit + ', Projected: ₹' + projected.toFixed(2) + ')'
    };
  }

  c.totalBilled = round2((c.totalBilled || 0) + Number(orderTotal));
  c.balance = round2((c.openingBalance || 0) + c.totalBilled - (c.totalSettled || 0));
  return { ok: true, customer: c };
};

exports.reverseOrderDebit = function (db, customerId, orderTotal) {
  var c = findCustomer(db, customerId);
  if (!c) return;
  c.totalBilled = Math.max(0, round2((c.totalBilled || 0) - Number(orderTotal)));
  c.balance = round2((c.openingBalance || 0) + c.totalBilled - (c.totalSettled || 0));
};

// Records a customer payment settling their outstanding Khata balance
exports.recordSettlement = function (db, customerId, amount, mode, note) {
  var c = findCustomer(db, customerId);
  if (!c) return { ok: false, error: 'Customer not found' };

  if (!amount || amount <= 0) {
    return { ok: false, error: 'Settlement amount must be greater than zero' };
  }

  // Update customer ledger totals
  c.totalSettled = round2((c.totalSettled || 0) + Number(amount));
  c.balance = round2((c.openingBalance || 0) + (c.totalBilled || 0) - c.totalSettled);

  var entry = {
    id: db.nextSettlementId++,
    customerId: c.id,
    customerName: c.name,
    date: dates.today(),
    amount: Number(amount),
    mode: mode || 'upi',
    note: note || 'Khata settlement'
  };

  if (!db.settlements) db.settlements = [];
  db.settlements.unshift(entry);

  return {
    ok: true,
    settlement: entry,
    customer: c
  };
};

// Loyalty points: 1 point earned per Rs.100 billed; 1 point = Rs.1 discount.
exports.POINTS_PER_RUPEE = 100;

exports.pointsForAmount = function (amount) {
  return Math.floor(Number(amount || 0) / exports.POINTS_PER_RUPEE);
};

// Loyalty tiers by lifetime billed (totalBilled): Bronze 1x, Silver 2x, Gold 3x.
exports.tierForLifetime = function (lifetimeBilled) {
  var amt = Number(lifetimeBilled || 0);
  if (amt >= 50000) return { name: 'Gold', multiplier: 3 };
  if (amt >= 10000) return { name: 'Silver', multiplier: 2 };
  return { name: 'Bronze', multiplier: 1 };
};

exports.adjustPoints = function (db, customerId, delta) {
  var c = findCustomer(db, customerId);
  if (!c) return { ok: false, error: 'Customer not found' };
  c.pointsBalance = Math.max(0, Math.floor(Number(c.pointsBalance || 0)) + Math.trunc(Number(delta || 0)));
  return { ok: true, customer: c, pointsBalance: c.pointsBalance };
};

var GSTIN_RE = /^([0-9]{2})([A-Z]{5})([0-9]{4})([A-Z])([1-9A-Z])Z([0-9A-Z])$/i;
exports.isValidGSTIN = function (gstin) {
  if (!gstin) return true;
  return GSTIN_RE.test(String(gstin).trim());
};

// Per-customer contract prices: {productId: price}. null/0/'' removes an entry.
exports.setContractPrices = function (db, customerId, prices) {
  var c = findCustomer(db, customerId);
  if (!c) return { ok: false, error: 'Customer not found' };
  if (!c.priceList) c.priceList = {};
  var entries = Object.keys(prices || {});
  for (var i = 0; i < entries.length; i++) {
    var pid = entries[i];
    var product = null;
    (db.products || []).forEach(function (p) { if (String(p.id) === String(pid)) product = p; });
    if (!product) return { ok: false, error: 'Unknown product ID ' + pid };
    var value = prices[pid];
    if (value == null || value === '' || Number(value) === 0) {
      delete c.priceList[pid];
    } else if (!(Number(value) > 0)) {
      return { ok: false, error: 'Contract price must be > 0 for ' + product.name };
    } else {
      c.priceList[String(pid)] = Math.round(Number(value) * 100) / 100;
    }
  }
  return { ok: true, customer: c, priceList: c.priceList };
};

exports.createCustomer = function (db, data) {
  var name = String((data && data.name) || '').trim();
  if (!name) return { ok: false, error: 'Customer name is required' };
  if (data && data.gstin && !exports.isValidGSTIN(data.gstin)) return { ok: false, error: 'Invalid GSTIN format: ' + data.gstin };
  var c = {
    id: db.nextCustomerId++,
    name: name,
    phone: String(data.phone || '').trim(),
    email: String(data.email || '').trim(),
    type: data.type || 'Retail',
    gstin: String(data.gstin || '').trim(),
    creditLimit: Number(data.creditLimit || 5000),
    creditDays: data.creditDays != null && data.creditDays !== '' ? Number(data.creditDays) : 30,
    openingBalance: round2(Number(data.openingBalance || 0)),
    totalBilled: 0,
    totalSettled: 0,
    active: data.active !== false,
    balance: round2(Number(data.openingBalance || 0))
  };
  db.customers.push(c);
  return { ok: true, customer: c };
};

exports.updateCustomer = function (db, id, data) {
  var c = findCustomer(db, id);
  if (!c) return { ok: false, error: 'Customer not found' };
  if (data.name != null && String(data.name).trim()) c.name = String(data.name).trim();
  if (data.phone != null) c.phone = String(data.phone).trim();
  if (data.email != null) c.email = String(data.email).trim();
  if (data.type != null) c.type = data.type;
  if (data.gstin != null) {
    if (data.gstin && !exports.isValidGSTIN(data.gstin)) return { ok: false, error: 'Invalid GSTIN format: ' + data.gstin };
    c.gstin = String(data.gstin).trim();
  }
  if (data.creditLimit != null) c.creditLimit = Number(data.creditLimit);
  if (data.creditDays != null) c.creditDays = Number(data.creditDays);
  if (data.active != null) c.active = !!data.active;
  if (data.openingBalance != null) c.openingBalance = round2(Number(data.openingBalance));
  c.balance = round2((c.openingBalance || 0) + (c.totalBilled || 0) - (c.totalSettled || 0));
  return { ok: true, customer: c };
};

exports.getStatement = function (db, id) {
  var c = findCustomer(db, id);
  if (!c) return null;
  var entries = [];
  (db.orders || []).forEach(function (o) {
    if (String(o.customerId) === String(c.id) && o.status !== 'cancelled') {
      entries.push({ date: o.date, kind: 'order', ref: '#' + o.id, mode: o.paymentMode || 'cash', amount: Number(o.total || 0), note: o.coupon ? 'Coupon ' + o.coupon : '' });
    }
  });
  (db.settlements || []).forEach(function (s) {
    if (String(s.customerId) === String(c.id)) {
      entries.push({ date: s.date, kind: 'settlement', ref: '#' + s.id, mode: s.mode, amount: -Number(s.amount || 0), note: s.note || '' });
    }
  });
  entries.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
  return {
    customer: exports.listCustomers(db).filter(function (x) { return String(x.id) === String(c.id); })[0],
    entries: entries
  };
};
