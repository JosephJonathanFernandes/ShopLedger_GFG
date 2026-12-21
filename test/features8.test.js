const test = require('node:test');
const assert = require('node:assert/strict');
const inventory = require('../lib/inventory');
const createOrder = require('../routes/orders').createOrder;
const manage = require('../lib/manage');
const reports = require('../lib/reports');
const auth = require('../lib/auth');
const ratelimit = require('../lib/ratelimit');
const agent = require('../lib/agent');
const ordersLib = require('../lib/orders');

function baseDb() {
  return {
    products: [
      { id: 1, sku: 'A1', name: 'Atta Loose', hsn: '1104', price: 40, stock: 100, reserved: 0, reorderLevel: 5, unit: 'kg', category: 'Staples' },
      { id: 2, sku: 'B1', name: 'Oil 1L', hsn: '1512', price: 200, stock: 10, reserved: 0, reorderLevel: 2, unit: 'btl', category: 'Oils' }
    ],
    customers: [
      { id: 1, name: 'Wholesale Co', phone: '9823011420', type: 'Wholesale', gstin: '27AAJFD4412N1Z2', creditLimit: 50000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0, active: true, creditDays: 30 },
      { id: 2, name: 'Walk-in Cust', phone: '', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0, active: true, creditDays: 30 }
    ],
    orders: [], settlements: [], purchases: [], returns: [], expenses: [], auditLog: [],
    notifications: [], agentLog: [], coupons: [], dayClosings: [], priceHistory: [],
    suppliers: [], supplierPayments: [], heldBills: [], shifts: [], purchaseReturns: [], stockTakes: [], users: [], archivedOrders: [],
    idempotencyKeys: {},
    nextOrderId: 1001, nextSettlementId: 501, nextProductId: 3, nextCustomerId: 3,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1, nextNotificationId: 1,
    nextSupplierId: 1, nextSupplierPaymentId: 1, nextHeldBillId: 1, nextShiftId: 1,
    nextPurchaseReturnId: 1, nextStockTakeId: 1, nextUserId: 1
  };
}

test('decimal quantities allowed for weight units, rejected for discrete', () => {
  const db = baseDb();
  assert.equal(inventory.isDecimalProduct(db.products[0]), true); // kg
  assert.equal(inventory.isDecimalProduct(db.products[1]), false); // btl
  assert.equal(inventory.parseQty(db.products[0], 2.5).qty, 2.5);
  assert.equal(inventory.parseQty(db.products[1], 1.5).ok, false);
  assert.equal(inventory.parseQty(db.products[1], 2).ok, true);

  const o = createOrder(db, { items: [{ id: 1, qty: 2.5 }], paymentMode: 'cash' });
  assert.equal(o.status, 201);
  assert.equal(o.order.items[0].qty, 2.5);
  assert.equal(o.order.subtotal, 100); // 2.5 x 40
  assert.equal(db.products[0].stock, 97.5);

  const bad = createOrder(db, { items: [{ id: 2, qty: 1.5 }], paymentMode: 'cash' });
  assert.equal(bad.status, 400);
  assert.match(bad.error, /whole number/);
  assert.equal(db.products[1].stock, 10);

  // purchase of weight product accepts fractional qty
  const pur = manage.recordPurchase(db, { productId: 1, qty: 10.5, unitCost: 30 });
  assert.equal(pur.ok, true);
  assert.equal(db.products[0].stock, 108);
});

test('daily token numbers increment per day', () => {
  const db = baseDb();
  const a = ordersLib.add(db, { customer: 'x', items: [], total: 0, subtotal: 0, discount: 0, tax: 0 });
  const b = ordersLib.add(db, { customer: 'y', items: [], total: 0, subtotal: 0, discount: 0, tax: 0 });
  assert.equal(a.token, 1);
  assert.equal(b.token, 2);
  const c = ordersLib.add(db, { customer: 'z', date: '01/01/2020', items: [], total: 0, subtotal: 0, discount: 0, tax: 0 });
  assert.equal(c.token, 1); // different day restarts
});

test('supplier statement aggregates purchases, returns, payments', () => {
  const db = baseDb();
  const sup = manage.createSupplier(db, { name: 'Acme' }).supplier;
  const pur = manage.recordPurchase(db, { productId: 2, qty: 10, unitCost: 150, supplierId: sup.id }).purchase;
  manage.recordPurchaseReturn(db, { purchaseId: pur.id, qty: 2 });
  manage.recordSupplierPayment(db, sup.id, { amount: 400, mode: 'neft' });
  const stmt = manage.supplierStatement(db, sup.id);
  assert.equal(stmt.supplier.name, 'Acme');
  assert.equal(stmt.purchasesTotal, 1500);
  assert.equal(stmt.returnsTotal, 300);
  assert.equal(stmt.paymentsTotal, 400);
  assert.equal(stmt.balance, 800);
  assert.equal(manage.supplierStatement(db, 999), null);
  const skill = agent.runSkill(db, 'supplier_statement', { supplierId: sup.id }, {});
  assert.match(skill.text, /800/);
});

test('GSTR-1 includes only GSTIN customers, grouped by slab', () => {
  const db = baseDb();
  const wholesale = createOrder(db, { items: [{ id: 2, qty: 2 }], customerId: 1, paymentMode: 'khata' });
  assert.equal(wholesale.status, 201);
  assert.equal(wholesale.order.gstin, '27AAJFD4412N1Z2'); // stamped at billing
  createOrder(db, { items: [{ id: 2, qty: 1 }], paymentMode: 'cash' }); // walk-in, no GSTIN
  const g = reports.getGstr1(db, {});
  assert.equal(g.invoiceCount, 1);
  assert.equal(g.rows.length, 1);
  assert.equal(g.rows[0].gstin, '27AAJFD4412N1Z2');
  assert.equal(g.rows[0].placeOfSupply, '27');
  assert.equal(g.rows[0].invoiceNo, 'INV-' + wholesale.order.id);
  // 2 x 200 = 400 taxable, oil slab 5% -> tax 20
  assert.equal(g.taxableValue, 400);
  assert.equal(g.totalTax, 20);
});

test('auth attempt limiter locks after max failures, success resets', () => {
  const limiter = auth.createAttemptLimiter({ max: 3, windowMs: 60000, lockMs: 60000 });
  const t0 = 1000000;
  limiter.recordFailure('ip1', t0);
  limiter.recordFailure('ip1', t0 + 1000);
  assert.equal(limiter.isLocked('ip1', t0 + 2000), false);
  limiter.recordFailure('ip1', t0 + 2000);
  assert.equal(limiter.isLocked('ip1', t0 + 3000), true);
  assert.ok(limiter.retryAfterMs('ip1', t0 + 3000) > 0);
  assert.equal(limiter.isLocked('ip1', t0 + 3000 + 61000), false);
  // success resets an unlocked key
  limiter.recordFailure('ip2', t0);
  limiter.recordSuccess('ip2');
  limiter.recordFailure('ip2', t0 + 1000);
  limiter.recordFailure('ip2', t0 + 1000);
  assert.equal(limiter.isLocked('ip2', t0 + 2000), false);
});

test('middleware returns 429 while PIN attempts are locked', () => {
  const db = baseDb();
  auth.createUser(db, { name: 'Boss', pin: '7777', role: 'admin' });
  const mw = auth.createMiddleware(() => db);
  function mockRes() { return { statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } }; }
  function mockReq(pin) {
    const headers = pin ? { 'x-shop-pin': pin } : {};
    return { method: 'POST', path: '/api/orders', ip: '10.0.0.9', headers, query: {}, body: {}, get(h) { return headers[h.toLowerCase()]; } };
  }
  for (let i = 0; i < 5; i++) mw(mockReq('wrong'), mockRes(), () => {});
  const res = mockRes();
  let nextCalled = false;
  mw(mockReq('7777'), res, () => { nextCalled = true; }); // correct PIN, but locked
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 429);
});

test('fixed-window rate limiter allows up to limit then blocks', () => {
  const rl = ratelimit.createFixedWindow({ limit: 3, windowMs: 60000 });
  const t0 = 5000000;
  assert.equal(rl.check('k', t0).allowed, true);
  assert.equal(rl.check('k', t0 + 10).allowed, true);
  assert.equal(rl.check('k', t0 + 20).allowed, true);
  const blocked = rl.check('k', t0 + 30);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterMs > 0);
  assert.equal(rl.check('other', t0 + 30).allowed, true);
  assert.equal(rl.check('k', t0 + 60001).allowed, true); // new window
});

test('khata reminder drafts carry WhatsApp URLs when phone known', () => {
  const db = baseDb();
  db.customers[0].type = 'Retail';
  db.customers[0].gstin = '';
  db.customers[0].openingBalance = 500;
  const r = agent.runSkill(db, 'khata_reminder', { customerId: 1 }, {});
  assert.equal(r.ok, true);
  assert.match(r.data.whatsappUrl, /^https:\/\/wa\.me\/919823011420\?text=/);
  assert.match(decodeURIComponent(r.data.whatsappUrl), /Khata balance is Rs\.500\.00/);
});
