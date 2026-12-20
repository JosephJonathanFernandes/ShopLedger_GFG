const test = require('node:test');
const assert = require('node:assert/strict');
const inventory = require('../lib/inventory');
const orders = require('../lib/orders');
const dates = require('../lib/dates');
const coupons = require('../lib/coupons');
const manage = require('../lib/manage');
const reports = require('../lib/reports');
const ledger = require('../lib/ledger');

function baseDb() {
  return {
    products: [{ id: 1, sku: 'A1', name: 'Rice', hsn: '1006', price: 100, stock: 5, reserved: 0, reorderLevel: 2 }],
    customers: [{ id: 1, name: 'Meera', phone: '', type: 'Retail', gstin: '', creditLimit: 10000, openingBalance: 0, totalBilled: 0, totalSettled: 0 }],
    orders: [], settlements: [], purchases: [], returns: [], expenses: [], auditLog: [],
    nextOrderId: 1001, nextSettlementId: 501, nextProductId: 2, nextCustomerId: 2,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1
  };
}

test('inventory: buying exactly sellable stock is allowed', () => {
  const db = baseDb();
  assert.equal(inventory.check(db.products, [{ id: 1, qty: 5 }]).ok, true);
  assert.equal(inventory.check(db.products, [{ id: 1, qty: 6 }]).ok, false);
  // duplicates aggregate
  assert.equal(inventory.check(db.products, [{ id: 1, qty: 3 }, { id: 1, qty: 3 }]).ok, false);
});

test('cancel restores physical stock and reverses khata', () => {
  const db = baseDb();
  const r = ledger.chargeOrderToKhata(db, 1, 200);
  assert.equal(r.ok, true);
  inventory.reserve(db.products, [{ id: 1, qty: 2 }]);
  assert.equal(db.products[0].stock, 3);
  const order = orders.add(db, { customer: 'Meera', customerId: 1, paymentMode: 'khata', status: 'completed', items: [{ id: 1, qty: 2, price: 100 }], total: 200, subtotal: 200, discount: 0, tax: 0 });
  const c = orders.cancel(db, order.id, 'test');
  assert.equal(c.ok, true);
  assert.equal(db.products[0].stock, 5);
  assert.equal(db.customers[0].totalBilled, 0);
});

test('date filters compare chronologically across months', () => {
  assert.equal(dates.comparableKey('05/01/2022'), '2022-01-05');
  const db = baseDb();
  db.orders = [
    { id: 1, date: '28/12/2021', status: 'completed', items: [] },
    { id: 2, date: '05/01/2022', status: 'completed', items: [] },
    { id: 3, date: '15/03/2022', status: 'completed', items: [] }
  ];
  const filtered = orders.list(db, { from: '2022-01-01', to: '2022-02-01' });
  assert.deepEqual(filtered.map(o => o.id), [2]);
  const sorted = orders.list(db, {});
  assert.deepEqual(sorted.map(o => o.id), [3, 2, 1]);
});

test('order status transitions are guarded', () => {
  const db = baseDb();
  const o = orders.add(db, { customer: 'x', status: 'pending', items: [], total: 0, subtotal: 0, discount: 0, tax: 0 });
  assert.equal(orders.setStatus(db, o.id, 'completed').ok, true);
  assert.equal(orders.setStatus(db, o.id, 'pending').ok, false);
  assert.equal(orders.setStatus(db, o.id, 'cancelled').ok, true);
  // v1.2: cancelled orders can be restored back to completed
  assert.equal(orders.setStatus(db, o.id, 'completed').ok, true);
  assert.equal(orders.setStatus(db, o.id, 'pending').ok, false);
});

test('coupons: caps and minimums enforced', () => {
  assert.equal(coupons.calculateDiscount(2240, 'SAVE10'), 150);
  assert.equal(coupons.validate('SAVE10', 100).valid, false);
  assert.equal(coupons.validate('NOPE', 1000).valid, false);
  assert.equal(coupons.validate('DIWALI20', 5000).valid, false);
});

test('manage: product, purchase, expense, return flow', () => {
  const db = baseDb();
  const p = manage.createProduct(db, { name: 'Oil', sku: 'O1', price: 50, stock: 2, hsn: '1512' });
  assert.equal(p.ok, true);
  assert.equal(manage.createProduct(db, { name: 'Dup', sku: 'O1', price: 1 }).ok, false);
  const pur = manage.recordPurchase(db, { productId: p.product.id, qty: 4, unitCost: 40 });
  assert.equal(pur.ok, true);
  assert.equal(db.products.find(x => x.id === p.product.id).stock, 6);
  assert.equal(manage.recordExpense(db, { description: 'Rent', amount: 0 }).ok, false);
  assert.equal(manage.recordExpense(db, { description: 'Rent', amount: 100 }).ok, true);
  const o = orders.add(db, { customer: 'x', status: 'completed', items: [{ id: 1, qty: 1, price: 100 }], total: 100, subtotal: 100, discount: 0, tax: 0 });
  const stockBefore = db.products[0].stock;
  const ret = manage.recordReturn(db, o.id, { reason: 'damaged' });
  assert.equal(ret.ok, true);
  assert.equal(db.products[0].stock, stockBefore + 1);
});

test('analytics aggregates revenue, GST slabs and profit', () => {
  const db = baseDb();
  db.orders = [{
    id: 1, date: '01/01/2022', status: 'completed', paymentMode: 'cash',
    items: [{ id: 1, sku: 'A1', name: 'Rice', hsn: '1006', price: 100, qty: 2 }],
    subtotal: 200, discount: 0, tax: 10, total: 210
  }];
  db.expenses = [{ amount: 10 }];
  const a = reports.getAnalytics(db);
  assert.equal(a.totalRevenue, 210);
  assert.equal(a.orderCount, 1);
  assert.equal(a.gstBySlab[0].slab, '5%');
  assert.equal(a.estimatedProfit, 200);
  assert.match(reports.toCsv(['a', 'b'], [['x,y', 1]]), /"x,y",1/);
});

test('customer statement and settlement rounding', () => {
  const db = baseDb();
  const s = ledger.recordSettlement(db, 1, 100.005, 'upi', 'test');
  // 100.005 rounds at customer level via round2 in totals; balance must be finite/rounded
  assert.equal(s.ok, true);
  assert.ok(Number.isFinite(db.customers[0].totalSettled));
  const st = ledger.getStatement(db, 1);
  assert.equal(st.entries.length, 1);
  assert.equal(st.customer.name, 'Meera');
});
