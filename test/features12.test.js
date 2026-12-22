const test = require('node:test');
const assert = require('node:assert/strict');
const inventory = require('../lib/inventory');
const pricing = require('../lib/pricing');
const createOrder = require('../routes/orders').createOrder;
const priceFor = require('../routes/orders').priceFor;
const manage = require('../lib/manage');
const ledger = require('../lib/ledger');
const reports = require('../lib/reports');
const invoice = require('../lib/invoice');
const agent = require('../lib/agent');

function baseDb() {
  return {
    products: [
      { id: 1, sku: 'A1', name: 'Tea 250g', hsn: '0902', price: 100, wholesalePrice: 90, stock: 30, reserved: 0, reorderLevel: 2, unit: 'pkt', category: 'Beverages', active: true, offer: { buy: 2, free: 1 }, costPrice: 70 },
      { id: 2, sku: 'B1', name: 'Old Stock', hsn: '1512', price: 200, stock: 10, reserved: 0, reorderLevel: 2, unit: 'btl', category: 'Oils', active: true, costPrice: 150 }
    ],
    customers: [
      { id: 1, name: 'Contract Co', phone: '', type: 'Wholesale', gstin: '', creditLimit: 50000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0, active: true, creditDays: 30, priceList: { '1': 75 } }
    ],
    orders: [], settlements: [], purchases: [], returns: [], expenses: [], auditLog: [],
    notifications: [], agentLog: [], coupons: [], dayClosings: [], priceHistory: [],
    suppliers: [], supplierPayments: [], heldBills: [], shifts: [], purchaseReturns: [], stockTakes: [],
    users: [], archivedOrders: [], purchaseOrders: [], wastage: [], idempotencyKeys: {},
    nextOrderId: 1001, nextSettlementId: 501, nextProductId: 3, nextCustomerId: 2,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1, nextNotificationId: 1,
    nextSupplierId: 1, nextSupplierPaymentId: 1, nextHeldBillId: 1, nextShiftId: 1,
    nextPurchaseReturnId: 1, nextStockTakeId: 1, nextUserId: 1, nextPurchaseOrderId: 1, nextWastageId: 1
  };
}

test('buy-2-get-1-free: chargeQty drives pricing, full qty deducts stock, invoice matches', () => {
  const db = baseDb();
  const items = inventory.applyOffers([{ id: 1, qty: 3, price: 100 }], db.products);
  assert.equal(items[0].freeQty, 1);
  assert.equal(items[0].chargeQty, 2);
  const t = pricing.computeTotals(items, '', db);
  assert.equal(t.subtotal, 200);
  assert.equal(t.lines[0].gross, 200);

  const o = createOrder(db, { items: [{ id: 1, qty: 3 }], paymentMode: 'cash' });
  assert.equal(o.status, 201);
  assert.equal(o.order.subtotal, 200);
  assert.equal(db.products[0].stock, 27); // all 3 deducted
  assert.equal(o.order.items[0].freeQty, 1);
  assert.equal(o.order.items[0].chargeQty, 2);

  // invoice figures equal checkout (no GST mismatch from the free unit)
  const fig = invoice.computeInvoiceFigures(o.order, db);
  assert.equal(fig.subtotal, 200);
  assert.equal(fig.total, o.order.total);
  assert.match(fig.rows[0].name, /FREE/);

  // 2 units do not earn a free one; 6 units earn 2 free
  const o2 = createOrder(db, { items: [{ id: 1, qty: 2 }], paymentMode: 'cash' });
  assert.equal(o2.order.items[0].freeQty, 0);
  const o3 = createOrder(db, { items: [{ id: 1, qty: 6 }], paymentMode: 'cash' });
  assert.equal(o3.order.items[0].freeQty, 2);
  assert.equal(o3.order.subtotal, 400);
});

test('contract pricing beats wholesale tier and retail', () => {
  const db = baseDb();
  const cust = db.customers[0];
  assert.equal(priceFor(db.products[0], cust), 75); // contract, not wholesale 90
  const o = createOrder(db, { items: [{ id: 1, qty: 2 }], customerId: 1, paymentMode: 'khata' });
  assert.equal(o.status, 201);
  assert.equal(o.order.items[0].price, 75);
  assert.equal(o.order.subtotal, 150); // 2 x 75 (offer needs 3 for freebie)

  // setting/removing contract prices
  assert.equal(ledger.setContractPrices(db, 1, { '2': 180 }).ok, true);
  assert.equal(db.customers[0].priceList['2'], 180);
  assert.equal(ledger.setContractPrices(db, 1, { '2': 0 }).ok, true);
  assert.equal(db.customers[0].priceList['2'], undefined);
  assert.equal(ledger.setContractPrices(db, 1, { '999': 10 }).ok, false);
  assert.equal(ledger.setContractPrices(db, 999, { '1': 10 }).ok, false);
});

test('inactive products are hidden from sale and blocked at checkout; reactivate restores', () => {
  const db = baseDb();
  const upd = manage.updateProduct(db, 2, { active: false });
  assert.equal(upd.ok, true);
  assert.equal(db.products[1].active, false);
  const blocked = createOrder(db, { items: [{ id: 2, qty: 1 }], paymentMode: 'cash' });
  assert.equal(blocked.status, 400);
  assert.match(blocked.error, /inactive/i);
  assert.equal(db.products[1].stock, 10);
  manage.updateProduct(db, 2, { active: true });
  const ok = createOrder(db, { items: [{ id: 2, qty: 1 }], paymentMode: 'cash' });
  assert.equal(ok.status, 201);
});

test('wastage deducts stock, values loss at cost, and reports by product', () => {
  const db = baseDb();
  const r = manage.recordWastage(db, { productId: 2, qty: 3, reason: 'Broken bottle' });
  assert.equal(r.ok, true);
  assert.equal(r.wastage.value, 450); // 3 x 150 cost
  assert.equal(db.products[1].stock, 7);
  assert.equal(manage.recordWastage(db, { productId: 2, qty: 99 }).ok, false);
  assert.equal(manage.recordWastage(db, { productId: 999, qty: 1 }).ok, false);
  manage.recordWastage(db, { productId: 1, qty: 2, reason: 'Expired' }); // 2 x 70 = 140

  const rep = reports.getWastage(db, {});
  assert.equal(rep.totalValue, 590);
  assert.equal(rep.rows.length, 2);
  assert.equal(rep.rows[0].name, 'Old Stock'); // highest value first

  // agent skill is confirmation-gated
  assert.equal(agent.runSkill(db, 'record_wastage', { productId: 2, qty: 1 }, {}).needsConfirmation, true);
  const done = agent.runSkill(db, 'record_wastage', { productId: 2, qty: 1, reason: 'Leaked' }, { confirm: true });
  assert.equal(done.ok, true);
  assert.equal(db.products[1].stock, 6);
});

test('product offer validation on create/update', () => {
  const db = baseDb();
  const bad = manage.createProduct(db, { name: 'Bad Offer', price: 10, offer: { buy: 0, free: 1 } });
  assert.equal(bad.ok, true); // invalid offer -> null, product still created
  assert.equal(bad.product.offer, null);
  const good = manage.createProduct(db, { name: 'Good Offer', price: 10, offer: { buy: 3, free: 1 } });
  assert.deepEqual(good.product.offer, { buy: 3, free: 1 });
  manage.updateProduct(db, good.product.id, { offer: null });
  assert.equal(db.products.find(p => p.id === good.product.id).offer, null);
});
