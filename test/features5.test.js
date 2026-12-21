const test = require('node:test');
const assert = require('node:assert/strict');
const manage = require('../lib/manage');
const reports = require('../lib/reports');
const share = require('../lib/share');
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
      { id: 1, sku: 'A1', name: 'Rice 5kg', category: 'Staples', hsn: '1006', price: 100, costPrice: 80, stock: 20, reserved: 0, reorderLevel: 2 },
      { id: 2, sku: 'B1', name: 'Dead Item', category: 'General', hsn: '1512', price: 50, stock: 7, reserved: 0, reorderLevel: 2 },
      { id: 3, sku: 'C1', name: 'Fresh Item', category: 'General', hsn: '1512', price: 60, costPrice: 40, stock: 4, reserved: 0, reorderLevel: 2 }
    ],
    customers: [
      { id: 1, name: 'Meera Joshi', phone: '98230 11420', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 100, totalBilled: 0, totalSettled: 0, pointsBalance: 0 }
    ],
    orders: [], settlements: [], purchases: [], returns: [], expenses: [], auditLog: [],
    notifications: [], agentLog: [], coupons: [], dayClosings: [], priceHistory: [],
    suppliers: [], supplierPayments: [], heldBills: [], shifts: [], purchaseReturns: [], stockTakes: [],
    nextOrderId: 1001, nextSettlementId: 501, nextProductId: 4, nextCustomerId: 2,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1, nextNotificationId: 1,
    nextSupplierId: 1, nextSupplierPaymentId: 1, nextHeldBillId: 1, nextShiftId: 1,
    nextPurchaseReturnId: 1, nextStockTakeId: 1
  };
}

test('share: phone normalization and WhatsApp URL', () => {
  assert.equal(share.normalizePhoneIN('98230 11420'), '919823011420');
  assert.equal(share.normalizePhoneIN('+91 98230 11420'), '919823011420');
  assert.equal(share.normalizePhoneIN('09823011420'), '919823011420');
  assert.equal(share.normalizePhoneIN('12345'), null);
  assert.equal(share.normalizePhoneIN(''), null);
  const order = { id: 7, date: '01/01/2022', customer: 'Meera', phone: '9823011420', items: [{ name: 'Rice', qty: 2, price: 100 }], subtotal: 200, discount: 0, tax: 10, total: 210 };
  const url = share.whatsappUrl(order);
  assert.match(url, /^https:\/\/wa\.me\/919823011420\?text=/);
  assert.match(decodeURIComponent(url), /TOTAL Rs\.210\.00/);
  assert.equal(share.whatsappUrl({ ...order, phone: '' }), null);
});

test('purchase return deducts stock, caps at unreturned qty, reduces payable', () => {
  const db = baseDb();
  const sup = manage.createSupplier(db, { name: 'Acme' }).supplier;
  const purchase = manage.recordPurchase(db, { productId: 1, qty: 10, unitCost: 80, supplierId: sup.id }).purchase;
  assert.equal(db.products[0].stock, 30);
  assert.equal(manage.listSuppliers(db)[0].payable, 800);

  const ret = manage.recordPurchaseReturn(db, { purchaseId: purchase.id, qty: 3, reason: 'damaged in transit' });
  assert.equal(ret.ok, true);
  assert.equal(ret.purchaseReturn.amount, 240);
  assert.equal(db.products[0].stock, 27);
  assert.equal(db.purchases[0].returnedQty, 3);
  assert.equal(manage.listSuppliers(db)[0].payable, 560);

  // cannot return more than remaining
  assert.equal(manage.recordPurchaseReturn(db, { purchaseId: purchase.id, qty: 8 }).ok, false);
  // cannot return more than stock on hand
  assert.equal(manage.recordPurchaseReturn(db, { purchaseId: purchase.id, qty: 7 }).ok, true); // stock 27->20 fine
  assert.equal(manage.recordPurchaseReturn(db, { purchaseId: 9999, qty: 1 }).ok, false);

  // agent skill is confirmation-gated
  const preview = agent.runSkill(db, 'record_purchase_return', { purchaseId: purchase.id, qty: 1 }, {});
  assert.equal(preview.needsConfirmation, true);
});

test('stock take sets absolute counts and is all-or-nothing on validation', () => {
  const db = baseDb();
  const bad = manage.stockTake(db, [
    { id: 1, physical: 15 },
    { id: 999, physical: 5 }
  ]);
  assert.equal(bad.ok, false);
  assert.equal(db.products[0].stock, 20); // unchanged

  const r = manage.stockTake(db, [
    { id: 1, physical: 15 },
    { id: 2, physical: 7 }
  ]);
  assert.equal(r.ok, true);
  assert.equal(db.products[0].stock, 15);
  assert.equal(r.stockTake.items[0].variance, -5);
  assert.equal(r.stockTake.mismatched, 1);
  assert.equal(db.stockTakes.length, 1);
});

test('customer CSV import skips invalid GSTIN rows', () => {
  const db = baseDb();
  const out = manage.importCustomers(db, [
    { name: 'Good Co', gstin: '27AAJFD4412N1Z2', phone: '999', type: 'Wholesale' },
    { name: 'Bad Co', gstin: '12345' },
    { name: '', gstin: '' },
    { name: 'Walk-in Regular' }
  ]);
  assert.equal(out.created.length, 2);
  assert.equal(out.errors.length, 2);
});

test('inventory valuation totals and unknown-cost flagging', () => {
  const db = baseDb();
  const v = reports.getInventoryValuation(db);
  // Rice: 20 x 80 cost = 1600, sell 2000. Dead: 7 x 50 (fallback) = 350/350. Fresh: 4 x 40 = 160 / 240.
  assert.equal(v.totalAtCost, 2110);
  assert.equal(v.totalAtSellPrice, 2590);
  assert.equal(v.potentialProfit, 480);
  assert.equal(v.unknownCostSkus, 1);
  assert.equal(reports.getInventoryValuation(db).rows[0].name, 'Rice 5kg');
});

test('dead stock flags never-sold and stale items, excludes fresh sales', () => {
  const db = baseDb();
  db.orders = [
    { id: 1, date: dstr(-5), status: 'completed', items: [{ id: 3, qty: 1 }] },
    { id: 2, date: dstr(-200), status: 'completed', items: [{ id: 1, qty: 1 }] }
  ];
  const dead = reports.getDeadStock(db, 90);
  const names = dead.rows.map(r => r.name);
  assert.ok(names.includes('Dead Item')); // never sold
  assert.ok(names.includes('Rice 5kg')); // sold 200 days ago
  assert.ok(!names.includes('Fresh Item')); // sold 5 days ago
  assert.equal(dead.rows.find(r => r.name === 'Dead Item').neverSold, true);

  const skill = agent.runSkill(db, 'dead_stock', { days: 90 }, {});
  assert.match(skill.text, /Dead Item/);
  assert.equal(agent.parseIntent(db, 'dead stock report').skill, 'dead_stock');
});

test('khata aging buckets by oldest Khata order', () => {
  const db = baseDb();
  db.customers.push(
    { id: 2, name: 'Recent', phone: '', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 500, totalSettled: 0, pointsBalance: 0 },
    { id: 3, name: 'Old', phone: '', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 900, totalSettled: 0, pointsBalance: 0 }
  );
  db.orders = [
    { id: 1, date: dstr(-10), customerId: 2, paymentMode: 'khata', status: 'completed', items: [], total: 500 },
    { id: 2, date: dstr(-120), customerId: 3, paymentMode: 'khata', status: 'pending', items: [], total: 900 },
    { id: 3, date: dstr(-100), customerId: 1, paymentMode: 'upi', items: [], total: 999 } // not khata, ignored for Meera
  ];
  const aging = reports.getKhataAging(db);
  const recent = aging.rows.find(r => r.name === 'Recent');
  assert.equal(recent.bucket, '0-30');
  const old = aging.rows.find(r => r.name === 'Old');
  assert.equal(old.bucket, '90+');
  // Meera has opening balance 100 but no khata order -> bucket 90+ with daysOutstanding null
  const meera = aging.rows.find(r => r.name === 'Meera Joshi');
  assert.equal(meera.daysOutstanding, null);
  assert.equal(aging.buckets['0-30'].amount, 500);
  assert.equal(aging.buckets['90+'].amount, 1000);

  const skill = agent.runSkill(db, 'khata_aging', {}, {});
  assert.match(skill.text, /90\+ days: Rs\.1000\.00/);
  assert.equal(agent.parseIntent(db, 'khata aging please').skill, 'khata_aging');
});

test('orders carry customer phone for WhatsApp sharing', () => {
  const db = baseDb();
  const o = createOrder(db, { items: [{ id: 1, qty: 1 }], customerId: 1, paymentMode: 'cash' });
  assert.equal(o.status, 201);
  assert.equal(o.order.phone, '98230 11420');
  assert.ok(share.whatsappUrl(o.order));
});
