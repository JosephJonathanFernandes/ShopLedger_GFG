const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const auth = require('../lib/auth');
const backup = require('../lib/backup');
const ledger = require('../lib/ledger');
const agent = require('../lib/agent');
const invoice = require('../lib/invoice');
const createOrder = require('../routes/orders').createOrder;

function baseDb() {
  return {
    products: [{ id: 1, sku: 'A1', name: 'Rice', hsn: '1006', price: 100, stock: 10, reserved: 0, reorderLevel: 2, category: 'Staples' }],
    customers: [
      { id: 1, name: 'Meera Joshi', phone: '98230', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0, active: true },
      { id: 2, name: 'On Hold Co', phone: '', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0, active: false }
    ],
    orders: [], settlements: [], purchases: [], returns: [], expenses: [], auditLog: [],
    notifications: [], agentLog: [], coupons: [], dayClosings: [], priceHistory: [],
    suppliers: [], supplierPayments: [], heldBills: [], shifts: [], purchaseReturns: [], stockTakes: [], users: [],
    nextOrderId: 1001, nextSettlementId: 501, nextProductId: 2, nextCustomerId: 3,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1, nextNotificationId: 1,
    nextSupplierId: 1, nextSupplierPaymentId: 1, nextHeldBillId: 1, nextShiftId: 1,
    nextPurchaseReturnId: 1, nextStockTakeId: 1, nextUserId: 1
  };
}

function mockRes() {
  return { statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}
function mockReq(method, p, pin) {
  const headers = pin ? { 'x-shop-pin': pin } : {};
  return { method, path: p, headers, query: {}, body: {}, get(h) { return headers[h.toLowerCase()]; } };
}

test('users: hashed PINs, roles, duplicate/short-pin rejection', () => {
  const db = baseDb();
  const u = auth.createUser(db, { name: 'Ravi', pin: '1234', role: 'cashier' });
  assert.equal(u.ok, true);
  assert.equal(u.user.role, 'cashier');
  assert.ok(!JSON.stringify(db.users[0]).includes('1234'), 'PIN not stored in plaintext');
  assert.equal(auth.createUser(db, { name: 'ravi', pin: '9999' }).ok, false);
  assert.equal(auth.createUser(db, { name: 'Shorty', pin: '12' }).ok, false);
  const who = auth.resolveUser(db, mockReq('POST', '/api/orders', '1234'));
  assert.equal(who.name, 'Ravi');
  assert.equal(who.role, 'cashier');
  assert.equal(auth.resolveUser(db, mockReq('POST', '/api/orders', 'wrong')), null);
  // deactivate -> PIN no longer resolves
  auth.updateUser(db, u.user.id, { active: false });
  assert.equal(auth.resolveUser(db, mockReq('POST', '/api/orders', '1234')), null);
});

test('middleware: cashier can bill but cannot change settings/prices; env PIN is admin', () => {
  const db = baseDb();
  auth.createUser(db, { name: 'Ravi', pin: '1234', role: 'cashier' });
  const mw = auth.createMiddleware(() => db);
  let nextCalled = false;
  const next = () => { nextCalled = true; };

  // cashier creates order -> allowed
  let req = mockReq('POST', '/api/orders', '1234');
  mw(req, mockRes(), next);
  assert.equal(nextCalled, true);
  assert.equal(req.user.name, 'Ravi');

  // cashier PUT settings -> 403
  nextCalled = false;
  let res = mockRes();
  mw(mockReq('PUT', '/api/settings', '1234'), res, next);
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);

  // cashier PUT product price hike >10% -> 403 (small edits allowed since v2.4)
  res = mockRes();
  var hikeReq = mockReq('PUT', '/api/products/1', '1234');
  hikeReq.body = { price: 150 };
  nextCalled = false;
  mw(hikeReq, res, next);
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
  var smallReq = mockReq('PUT', '/api/products/1', '1234');
  smallReq.body = { price: 105 };
  nextCalled = false;
  mw(smallReq, mockRes(), next);
  assert.equal(nextCalled, true);

  // no PIN -> 401
  res = mockRes();
  mw(mockReq('POST', '/api/orders', null), res, next);
  assert.equal(res.statusCode, 401);

  // GET needs no PIN
  nextCalled = false;
  mw(mockReq('GET', '/api/products', null), mockRes(), next);
  assert.equal(nextCalled, true);

  // env PIN is super-admin
  process.env.SHOPLEDGER_PIN = '9999';
  try {
    req = mockReq('PUT', '/api/settings', '9999');
    nextCalled = false;
    mw(req, mockRes(), next);
    assert.equal(nextCalled, true);
    assert.equal(req.user.role, 'admin');
  } finally {
    delete process.env.SHOPLEDGER_PIN;
  }
});

test('middleware bootstrap: cashier may create the first admin, then locked out', () => {
  const db = baseDb();
  auth.createUser(db, { name: 'Ravi', pin: '1234', role: 'cashier' });
  const mw = auth.createMiddleware(() => db);
  let nextCalled = false;
  mw(mockReq('POST', '/api/users', '1234'), mockRes(), () => { nextCalled = true; });
  assert.equal(nextCalled, true); // bootstrap allowed: no admin exists yet
  auth.createUser(db, { name: 'Boss', pin: '7777', role: 'admin' });
  nextCalled = false;
  const res = mockRes();
  mw(mockReq('POST', '/api/users', '1234'), res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test('backups: create, list, parse, rotation cap, traversal rejected', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-backup-'));
  try {
    const db = baseDb();
    db.products[0].stock = 42;
    const created = backup.createBackup(db, dir);
    assert.match(created.name, /^shopledger-/);
    const list = backup.listBackups(dir);
    assert.equal(list.length, 1);
    const parsed = backup.parseBackup(dir, created.name);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.db.products[0].stock, 42);
    // path traversal / bogus names rejected
    assert.equal(backup.parseBackup(dir, '../secret.json').ok, false);
    assert.equal(backup.parseBackup(dir, 'shopledger-nope.json').ok, false);
    // rotation: create 12, keep newest 10 (names share same-ms stamp may collide; content check on count <=10)
    for (let i = 0; i < 12; i++) backup.createBackup(db, dir);
    assert.ok(backup.listBackups(dir).length <= 10);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('inactive (credit-hold) customers cannot be charged to Khata', () => {
  const db = baseDb();
  const blocked = ledger.chargeOrderToKhata(db, 2, 100);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /inactive/i);
  const o = createOrder(db, { items: [{ id: 1, qty: 1 }], customerId: 2, paymentMode: 'khata' });
  assert.notEqual(o.status, 201);
  // reactivate -> works again
  ledger.updateCustomer(db, 2, { active: true });
  assert.equal(ledger.chargeOrderToKhata(db, 2, 100).ok, true);
  assert.equal(ledger.listCustomers(db).find(c => c.id === 2).active, true);
});

test('bulk reminder drafts cover 60+ day dues only', () => {
  const db = baseDb();
  const dates = require('../lib/dates');
  // Meera: old khata order 100 days ago (use relative via orders listCustomer balance from opening)
  db.customers[0].openingBalance = 0;
  db.orders = [
    { id: 1, date: '01/01/2020', customerId: 1, paymentMode: 'khata', status: 'completed', items: [], total: 700 },
    { id: 2, date: dates.today(), customerId: 2, paymentMode: 'khata', status: 'completed', items: [], total: 300 }
  ];
  db.customers[0].totalBilled = 700;
  db.customers[1].totalBilled = 300;
  const r = agent.runSkill(db, 'khata_reminders_all', {}, {});
  assert.equal(r.ok, true);
  assert.equal(r.data.count, 1);
  assert.equal(r.data.drafts[0].name, 'Meera Joshi');
  assert.match(r.data.drafts[0].message, /700/);
  assert.equal(agent.parseIntent(db, 'remind all overdue customers').skill, 'khata_reminders_all');
});

test('invoice prefix setting is honored in render', () => {
  const config = require('../config');
  const order = { id: 55, date: '01/01/2022', customer: 'X', paymentMode: 'cash', status: 'completed', items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }], coupon: '', subtotal: 100, discount: 0, tax: 5, total: 105 };
  const prev = config.shop.invoicePrefix;
  try {
    assert.match(invoice.render(order), /INV-55/);
    config.shop.invoicePrefix = 'BILL-';
    assert.match(invoice.render(order), /BILL-55/);
  } finally {
    if (prev === undefined) delete config.shop.invoicePrefix; else config.shop.invoicePrefix = prev;
  }
});
