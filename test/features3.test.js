const test = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../lib/auth');
const ledger = require('../lib/ledger');
const orders = require('../lib/orders');
const pricing = require('../lib/pricing');
const inventory = require('../lib/inventory');
const automations = require('../lib/automations');
const manage = require('../lib/manage');
const agent = require('../lib/agent');
const createOrder = require('../routes/orders').createOrder;

function pad2(n) { return ('0' + n).slice(-2); }
function dstr(daysFromNow) {
  const d = new Date(); d.setDate(d.getDate() + daysFromNow);
  return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear();
}

function baseDb() {
  return {
    products: [
      { id: 1, sku: 'A1', name: 'Rice 5kg', hsn: '1006', price: 100, stock: 20, reserved: 0, reorderLevel: 2, expiryDate: dstr(10) },
      { id: 2, sku: 'B1', name: 'Old Oil', hsn: '1512', price: 200, stock: 5, reserved: 0, reorderLevel: 2, expiryDate: dstr(-3) },
      { id: 3, sku: 'C1', name: 'Dal', category: 'Pulses', hsn: '0713', price: 150, stock: 9, reserved: 0, reorderLevel: 2 }
    ],
    customers: [
      { id: 1, name: 'Meera Joshi', phone: '', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0 }
    ],
    orders: [], settlements: [], purchases: [], returns: [], expenses: [], auditLog: [],
    notifications: [], agentLog: [], coupons: [], dayClosings: [], priceHistory: [],
    nextOrderId: 1001, nextSettlementId: 501, nextProductId: 4, nextCustomerId: 2,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1, nextNotificationId: 1
  };
}

test('PIN auth is off by default and enforced when SHOPLEDGER_PIN set', () => {
  delete process.env.SHOPLEDGER_PIN;
  assert.equal(auth.checkPin({ headers: {} }), true);
  process.env.SHOPLEDGER_PIN = '1234';
  try {
    assert.equal(auth.checkPin({ headers: {}, query: {} }), false);
    assert.equal(auth.checkPin({ headers: { 'x-shop-pin': '1234' }, query: {} }), true);
    assert.equal(auth.checkPin({ headers: {}, query: { pin: '1234' } }), true);
    assert.equal(auth.checkPin({ headers: {}, query: {}, body: { pin: 'wrong' } }), false);
  } finally {
    delete process.env.SHOPLEDGER_PIN;
  }
});

test('loyalty points earn, redeem, and reverse on cancel/restore', () => {
  const db = baseDb();
  // Order 1: Rs.210 bill -> earns 2 pts
  const o1 = createOrder(db, { items: [{ id: 1, qty: 2 }], customerId: 1, paymentMode: 'cash' });
  assert.equal(o1.status, 201);
  assert.equal(o1.order.pointsEarned, 2);
  assert.equal(db.customers[0].pointsBalance, 2);

  // Order 2: redeem 2 pts -> Rs.2 off, then earns on discounted total
  const o2 = createOrder(db, { items: [{ id: 1, qty: 1 }], customerId: 1, paymentMode: 'cash', redeemPoints: 2 });
  assert.equal(o2.status, 201);
  assert.equal(o2.order.pointsRedeemed, 2);
  assert.equal(o2.order.pointsDiscount, 2);
  assert.equal(o2.order.subtotal - o2.order.discount, 98); // 100 - 2 pts
  const expectedBal = 2 - 2 + ledger.pointsForAmount(o2.order.total);
  assert.equal(db.customers[0].pointsBalance, expectedBal);

  // Overspending points is rejected and mutates nothing
  const stockBefore = db.products[0].stock;
  const bad = createOrder(db, { items: [{ id: 1, qty: 1 }], customerId: 1, paymentMode: 'cash', redeemPoints: 9999 });
  assert.equal(bad.status, 400);
  assert.equal(db.products[0].stock, stockBefore);

  // Cancel order 2: redeemed points refunded, earned clawed back
  const balBeforeCancel = db.customers[0].pointsBalance;
  orders.cancel(db, o2.order.id, 'test');
  assert.equal(db.customers[0].pointsBalance, balBeforeCancel + 2 - o2.order.pointsEarned);
  // Restore: re-deducted / re-earned
  orders.restore(db, o2.order.id);
  assert.equal(db.customers[0].pointsBalance, balBeforeCancel);
});

test('pricing extra flat discount (points) apportions tax correctly', () => {
  const totals = pricing.computeTotals([{ id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 }], '', null, 10);
  assert.equal(totals.discount, 10);
  assert.equal(totals.taxable, 90);
  assert.equal(totals.tax, 4.5); // 5% of 90
});

test('expiry: daysToExpiry, expiringSoon ordering, automation alerts', () => {
  const db = baseDb();
  assert.ok(inventory.daysToExpiry(db.products[0]) >= 9 && inventory.daysToExpiry(db.products[0]) <= 10);
  assert.ok(inventory.daysToExpiry(db.products[1]) < 0); // expired
  assert.equal(inventory.daysToExpiry(db.products[2]), null);
  const soon = inventory.expiringSoon(db.products, 30);
  assert.equal(soon.length, 2);
  assert.equal(soon[0].name, 'Old Oil'); // most urgent first
  assert.equal(soon[0].expired, true);

  const run = automations.run(db);
  const expiryAlerts = run.created.filter(n => n.type === 'expiry_soon');
  assert.equal(expiryAlerts.length, 2);
  assert.equal(automations.run(db).created.length, 0); // deduped
});

test('agent expiry_report and points skills + intents', () => {
  const db = baseDb();
  db.customers[0].pointsBalance = 42;
  const exp = agent.runSkill(db, 'expiry_report', {}, {});
  assert.equal(exp.ok, true);
  assert.equal(exp.data.length, 2);
  const pts = agent.runSkill(db, 'customer_points', { customerId: 1 }, {});
  assert.match(pts.text, /42/);
  assert.equal(agent.parseIntent(db, 'what is expiring soon?').skill, 'expiry_report');
  assert.equal(agent.parseIntent(db, 'points of Meera').skill, 'customer_points');
});

test('price changes are recorded in price history', () => {
  const db = baseDb();
  const r = manage.updateProduct(db, 1, { price: 120 });
  assert.equal(r.ok, true);
  assert.equal(db.priceHistory.length, 1);
  assert.equal(db.priceHistory[0].oldPrice, 100);
  assert.equal(db.priceHistory[0].newPrice, 120);
  manage.updateProduct(db, 1, { price: 120 }); // unchanged -> no new entry
  assert.equal(db.priceHistory.length, 1);
});

test('categories helper aggregates product categories', () => {
  const cats = inventory.categories([
    { category: 'Pulses' }, { category: 'Pulses' }, { category: 'Oils' }, {}
  ]);
  assert.deepEqual(cats, [
    { name: 'General', count: 1 },
    { name: 'Oils', count: 1 },
    { name: 'Pulses', count: 2 }
  ]);
});
