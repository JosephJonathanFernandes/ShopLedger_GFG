var dates = require('./dates');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

function findCustomer(db, id) {
  if (!id || !db.customers) return null;
  for (var i = 0; i < db.customers.length; i++) {
    if (String(db.customers[i].id) === String(id)) return db.customers[i]; // loose-by-design id match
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
      dob: c.dob || '',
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

// Records a customer payment settling their outstanding Khata balance.
// Optional idempotencyKey: a retry returns the original settlement unchanged.
exports.recordSettlement = function (db, customerId, amount, mode, note, idempotencyKey) {
  var c = findCustomer(db, customerId);
  if (!c) return { ok: false, error: 'Customer not found' };

  var idemMapKey = idempotencyKey ? 'settle:' + String(idempotencyKey) : '';
  if (idemMapKey && db.idempotencyKeys && db.idempotencyKeys[idemMapKey]) {
    var existing = null;
    (db.settlements || []).forEach(function (s) { if (s.id === db.idempotencyKeys[idemMapKey]) existing = s; });
    if (existing) return { ok: true, settlement: existing, customer: c, idempotent: true };
  }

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
  if (idemMapKey) {
    if (!db.idempotencyKeys) db.idempotencyKeys = {};
    db.idempotencyKeys[idemMapKey] = entry.id;
  }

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
    dob: String(data.dob || '').trim(),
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
  if (data.dob != null) c.dob = String(data.dob).trim();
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

function escHtml(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Printable HTML statement with a running balance (entries shown oldest first).
exports.renderStatementHtml = function (stmt) {
  var c = stmt.customer;
  var asc = stmt.entries.slice().reverse();
  var balance = Number(c.openingBalance || 0);
  var rows = asc.map(function (e) {
    balance = Math.round((balance + Number(e.amount || 0)) * 100) / 100;
    return '<tr><td>' + escHtml(e.date) + '</td><td>' + escHtml(e.kind) + ' ' + escHtml(e.ref) + '</td><td>' +
      escHtml(e.mode || '') + '</td><td>' + escHtml(e.note || '') + '</td><td class="r">' +
      (Number(e.amount) < 0 ? '-Rs.' + Math.abs(Number(e.amount)).toFixed(2) : 'Rs.' + Number(e.amount).toFixed(2)) +
      '</td><td class="r">Rs.' + balance.toFixed(2) + '</td></tr>';
  }).join('');
  return '<!doctype html><html><head><meta charset="utf-8"><title>Statement - ' + escHtml(c.name) + '</title>' +
    '<style>body{font-family:Arial,sans-serif;margin:32px;color:#0f172a}table{width:100%;border-collapse:collapse;font-size:13px;margin:16px 0}th,td{padding:8px;border-bottom:1px solid #e2e8f0;text-align:left}.r{text-align:right}.bal{font-size:17px;font-weight:700}@media print{button{display:none}}</style></head><body>' +
    '<h1>Khata Statement</h1><p><strong>' + escHtml(c.name) + '</strong>' +
    (c.phone ? ' · ' + escHtml(c.phone) : '') + (c.gstin ? ' · GSTIN ' + escHtml(c.gstin) : '') + '</p>' +
    '<p class="bal">Balance due: Rs.' + Number(c.balance).toFixed(2) + ' (credit limit Rs.' + Number(c.creditLimit).toFixed(2) + ')</p>' +
    '<table><tr><th>Date</th><th>Particulars</th><th>Mode</th><th>Note</th><th class="r">Amount</th><th class="r">Running Balance</th></tr>' +
    '<tr><td colspan="5">Opening balance</td><td class="r">Rs.' + Number(c.openingBalance || 0).toFixed(2) + '</td></tr>' +
    (rows || '<tr><td colspan="6">No entries yet.</td></tr>') +
    '</table><button onclick="window.print()">Print Statement</button></body></html>';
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
