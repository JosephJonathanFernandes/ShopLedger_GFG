const test = require('node:test');
const assert = require('node:assert/strict');
const coupons = require('../lib/coupons');
const manage = require('../lib/manage');
const orders = require('../lib/orders');
const reports = require('../lib/reports');
const csv = require('../lib/csv');
const agent = require('../lib/agent');
const pricing = require('../lib/pricing');

function baseDb() {
  return {
    products: [
      { id: 1, sku: 'A1', name: 'Rice 5kg', hsn: '1006', price: 100, wholesalePrice: 80, stock: 10, reserved: 0, reorderLevel: 2 },
      { id: 2, sku: 'B1', name: 'Oil 1L', hsn: '1512', price: 200, stock: 10, reserved: 0, reorderLevel: 2 }
    ],
    customers: [
      { id: 1, name: 'Meera Joshi', phone: '98230', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 0, totalSettled: 0 },
      { id: 2, name: 'Wholesale Co', phone: '', type: 'Wholesale', gstin: '', creditLimit: 50000, openingBalance: 0, totalBilled: 0, totalSettled: 0 }
    ],
    orders: [], settlements: [], purchases: [], returns: [], expenses: [], auditLog: [],
    notifications: [], agentLog: [], coupons: [], dayClosings: [],
    nextOrderId: 1001, nextSettlementId: 501, nextProductId: 3, nextCustomerId: 3,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1, nextNotificationId: 1
  };
}

test('DB coupons override config and enforce caps/minimums', () => {
  const db = baseDb();
  const created = manage.createCoupon(db, { code: 'new20', type: 'percent', value: 20, minOrder: 500, maxDiscount: 100 });
  assert.equal(created.ok, true);
  assert.equal(created.coupon.code, 'NEW20');
  assert.equal(coupons.calculateDiscount(1000, 'NEW20', db), 100); // capped
  assert.equal(coupons.validate('NEW20', 100, db).valid, false); // below minimum
  assert.equal(coupons.calculateDiscount(1000, 'SAVE10'), 100); // config fallback still works
  assert.equal(manage.createCoupon(db, { code: 'NEW20', type: 'flat', value: 10 }).ok, false);
  const upd = manage.updateCoupon(db, 'NEW20', { value: 25, active: false });
  assert.equal(upd.ok, true);
  assert.equal(coupons.getCoupon('NEW20', db), null);
  assert.equal(manage.deleteCoupon(db, 'NEW20').ok, true);
  assert.equal(manage.createCoupon(db, { code: 'X', type: 'bogus', value: 5 }).ok, false);
});

test('pricing accepts a db (DB coupon flows through computeTotals)', () => {
  const db = baseDb();
  manage.createCoupon(db, { code: 'FLAT10', type: 'flat', value: 10, minOrder: 0 });
  const totals = pricing.computeTotals([{ id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 }], 'FLAT10', db);
  assert.equal(totals.discount, 10);
  assert.equal(totals.taxable, 90);
});

test('restore undoes cancellation (stock + khata re-applied)', () => {
  const db = baseDb();
  const ledger = require('../lib/ledger');
  const inventory = require('../lib/inventory');
  ledger.chargeOrderToKhata(db, 1, 210);
  inventory.reserve(db.products, [{ id: 1, qty: 2 }]);
  const o = orders.add(db, { customer: 'Meera Joshi', customerId: 1, paymentMode: 'khata', status: 'completed', items: [{ id: 1, qty: 2, price: 100 }], total: 210, subtotal: 200, discount: 0, tax: 10 });
  assert.equal(db.products[0].stock, 8);
  orders.cancel(db, o.id, 'mistake');
  assert.equal(db.products[0].stock, 10);
  assert.equal(db.customers[0].totalBilled, 0);
  const restored = orders.restore(db, o.id);
  assert.equal(restored.ok, true);
  assert.equal(restored.order.status, 'completed');
  assert.equal(db.products[0].stock, 8);
  assert.equal(db.customers[0].totalBilled, 210);
  // restoring a non-cancelled order fails
  assert.equal(orders.restore(db, o.id).ok, false);
  // setStatus now also routes cancelled -> completed through restore
  orders.cancel(db, o.id, 'again');
  assert.equal(orders.setStatus(db, o.id, 'completed').ok, true);
});

test('CSV parser handles quotes, commas and CRLF', () => {
  const parsed = csv.parseCsv('name,price,note\r\n"Rice, Basmati",100,"say ""hi"""\r\nOil,200,plain');
  assert.deepEqual(parsed.headers, ['name', 'price', 'note']);
  assert.equal(parsed.records[0].name, 'Rice, Basmati');
  assert.equal(parsed.records[0].note, 'say "hi"');
  assert.equal(parsed.records[1].price, '200');
});

test('CSV product import creates valid rows and reports errors', () => {
  const db = baseDb();
  const out = manage.importProducts(db, [
    { name: 'Dal 1kg', price: '165', sku: 'IMP1', hsn: '0713', stock: '20' },
    { name: '', price: '10' },
    { name: 'Bad Price', price: 'abc' },
    { name: 'Dup SKU', price: '10', sku: 'A1' }
  ]);
  assert.equal(out.created.length, 1);
  assert.equal(out.errors.length, 3);
  assert.equal(db.products.find(p => p.sku === 'IMP1').stock, 20);
});

test('GST report groups by slab and HSN with CGST/SGST split', () => {
  const db = baseDb();
  db.orders = [{
    id: 1, date: '10/01/2022', status: 'completed', paymentMode: 'cash', coupon: '',
    items: [
      { id: 1, sku: 'A1', name: 'Rice 5kg', hsn: '1006', price: 100, qty: 2 },
      { id: 2, sku: 'B1', name: 'Oil 1L', hsn: '1512', price: 200, qty: 1 }
    ],
    subtotal: 400, discount: 0, tax: 20, total: 420
  }];
  const g = reports.getGstReport(db, { from: '01/01/2022', to: '31/01/2022' });
  assert.equal(g.orderCount, 1);
  assert.equal(g.taxableValue, 400);
  assert.equal(g.totalTax, 20); // 5% of 200 + 5% of 200
  assert.equal(g.cgst + g.sgst, 20);
  assert.equal(g.bySlab.length, 1);
  assert.equal(g.byHsn.length, 2);
  const outside = reports.getGstReport(db, { from: '01/02/2022', to: '28/02/2022' });
  assert.equal(outside.orderCount, 0);
});

test('analytics respects date-range options', () => {
  const db = baseDb();
  db.orders = [
    { id: 1, date: '10/01/2022', status: 'completed', paymentMode: 'cash', items: [], subtotal: 100, discount: 0, tax: 0, total: 100 },
    { id: 2, date: '10/03/2022', status: 'completed', paymentMode: 'cash', items: [], subtotal: 900, discount: 0, tax: 0, total: 900 }
  ];
  const jan = reports.getAnalytics(db, { from: '01/01/2022', to: '31/01/2022' });
  assert.equal(jan.totalRevenue, 100);
  assert.equal(jan.orderCount, 1);
});

test('stock ledger derives movements from orders, purchases, returns', () => {
  const db = baseDb();
  db.orders = [{ id: 7, date: '02/01/2022', status: 'completed', items: [{ id: 1, sku: 'A1', name: 'Rice 5kg', qty: 3 }] }];
  db.purchases = [{ id: 1, date: '01/01/2022', productId: 1, sku: 'A1', name: 'Rice 5kg', qty: 10 }];
  db.returns = [{ id: 1, date: '03/01/2022', orderId: 7, items: [{ id: 1, qty: 1 }] }];
  const ledgerOut = reports.getStockLedger(db);
  assert.equal(ledgerOut.movements.length, 3);
  const rice = ledgerOut.byProduct.find(p => p.productId === 1);
  assert.equal(rice.netMovement, 8); // +10 -3 +1
});

test('agent: khata reminder drafts (never sends) and purchase order lists low items', () => {
  const db = baseDb();
  db.customers[0].openingBalance = 750;
  const r = agent.runSkill(db, 'khata_reminder', { customerId: 1 }, {});
  assert.equal(r.ok, true);
  assert.match(r.text, /Meera/);
  assert.match(r.text, /750/);
  assert.match(r.text, /not sent/);

  db.products[0].stock = 0; // sellable 0 -> reorder suggestion
  const po = agent.runSkill(db, 'purchase_order', { supplier: 'Acme Traders' }, {});
  assert.equal(po.ok, true);
  assert.match(po.text, /Acme Traders/);
  assert.match(po.text, /Rice/);

  assert.equal(agent.parseIntent(db, 'purchase order please').skill, 'purchase_order');
  assert.equal(agent.parseIntent(db, 'remind Meera about khata').skill, 'khata_reminder');
});

test('receipt renders totals and tendered change', () => {
  const receipt = require('../lib/receipt');
  const html = receipt.render({
    id: 42, date: '01/01/2022', customer: 'Meera', paymentMode: 'cash', coupon: '',
    items: [{ name: 'Rice', qty: 2, price: 100 }],
    subtotal: 200, discount: 0, tax: 10, total: 210, amountReceived: 500, changeDue: 290
  });
  assert.match(html, /TOTAL/);
  assert.match(html, /Rs\.210\.00/);
  assert.match(html, /Rs\.290\.00/);
});
