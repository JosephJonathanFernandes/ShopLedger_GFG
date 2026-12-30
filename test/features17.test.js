const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../lib/core');
const createOrder = require('../routes/orders').createOrder;
const qr = require('../lib/qr');
const invoice = require('../lib/invoice');
const agent = require('../lib/agent');
const automations = require('../lib/automations');
const config = require('../config');

function pad2(n) { return ('0' + n).slice(-2); }
function dstr(daysFromNow) {
  const d = new Date(); d.setDate(d.getDate() + daysFromNow);
  return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear();
}

function baseDb() {
  return {
    products: [
      { id: 1, sku: 'A1', name: 'Milk 500ml', hsn: '0405', price: 30, costPrice: 25, stock: 100, reserved: 0, reorderLevel: 10, unit: 'pkt', category: 'Dairy' },
      { id: 2, sku: 'B1', name: 'Rice', hsn: '1006', price: 100, costPrice: 80, stock: 20, reserved: 0, reorderLevel: 2, unit: 'bag', category: 'Staples' }
    ],
    customers: [], orders: [], settlements: [], purchases: [], returns: [], expenses: [], auditLog: [],
    notifications: [], agentLog: [], coupons: [], dayClosings: [], priceHistory: [],
    suppliers: [], supplierPayments: [], heldBills: [], shifts: [], purchaseReturns: [], stockTakes: [],
    users: [], archivedOrders: [], purchaseOrders: [], wastage: [], rateContracts: [], paymentPlans: [],
    salesmen: [], batches: [], vendors: [], valuationSnapshots: [], idempotencyKeys: {},
    nextOrderId: 1001, nextSettlementId: 501, nextProductId: 3, nextCustomerId: 1,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1, nextNotificationId: 1,
    nextSupplierId: 1, nextSupplierPaymentId: 1, nextHeldBillId: 1, nextShiftId: 1,
    nextPurchaseReturnId: 1, nextStockTakeId: 1, nextUserId: 1, nextPurchaseOrderId: 1,
    nextWastageId: 1, nextRateContractId: 1, nextPaymentPlanId: 1,
    nextSalesmanId: 1, nextBatchId: 1, nextVendorId: 1, nextSnapshotId: 1
  };
}

test('salesmen CRUD and order stamping + performance totals', () => {
  const db = baseDb();
  assert.equal(core.createSalesman(db, { name: '' }).ok, false);
  const s = core.createSalesman(db, { name: 'Asha Travels', area: 'Deccan', phone: '999' }).salesman;
  assert.equal(core.createSalesman(db, { name: 'asha travels' }).ok, false); // dup
  const o = createOrder(db, { items: [{ id: 2, qty: 2 }], paymentMode: 'cash', salesmanId: s.id });
  assert.equal(o.status, 201);
  assert.equal(o.order.salesmanId, s.id);
  assert.equal(o.order.salesmanName, 'Asha Travels');
  const listed = core.listSalesmen(db)[0];
  assert.equal(listed.orderCount, 1);
  assert.equal(listed.totalBilled, 210); // 2x100 + 5% GST
  const skill = agent.runSkill(db, 'salesman_performance', {}, {});
  assert.match(skill.text, /Asha Travels/);
});

test('batches: FEFO consumption on sale, expiry listing, duplicate guard', () => {
  const db = baseDb();
  const b1 = core.createBatch(db, { productId: 1, batchNo: 'M1', qty: 40, expiryDate: dstr(60), unitCost: 25 });
  const b2 = core.createBatch(db, { productId: 1, batchNo: 'M2', qty: 40, expiryDate: dstr(10), unitCost: 24 });
  assert.equal(b1.ok && b2.ok, true);
  assert.equal(core.createBatch(db, { productId: 1, batchNo: 'M1', qty: 5 }).ok, false);

  // Sell 50: earliest-expiry batch M2 (40) drains first, then 10 from M1.
  const o = createOrder(db, { items: [{ id: 1, qty: 50 }], paymentMode: 'cash' });
  assert.equal(o.status, 201);
  assert.equal(o.order.batches.length, 2);
  assert.equal(o.order.batches[0].batchNo, 'M2');
  const batches = core.listBatches(db, 1);
  assert.equal(batches.find(b => b.batchNo === 'M2').qty, 0);
  assert.equal(batches.find(b => b.batchNo === 'M1').qty, 30);

  // expiring within 30 days: M2 is empty but still listed by date; M1 (60d) excluded
  const expiring = core.expiringBatches(db, 30);
  assert.ok(expiring.some(b => b.batchNo === 'M2'));
  assert.ok(!expiring.some(b => b.batchNo === 'M1'));

  // automation alert only for batches still holding stock
  const alerts = automations.evaluate(db).filter(a => a.type === 'batch_expiring');
  assert.equal(alerts.length, 0); // M2 qty 0, M1 not within 30d

  const skill = agent.runSkill(db, 'expiring_batches', {}, {});
  assert.match(skill.text, /M2/);
});

test('vendors CRUD with type filter', () => {
  const db = baseDb();
  const v = core.createVendor(db, { name: 'FastMove Transport', type: 'Transport', phone: '888' }).vendor;
  assert.equal(v.type, 'Transport');
  core.createVendor(db, { name: 'PackWell', type: 'Packaging' });
  assert.equal(core.listVendors(db).length, 2);
  assert.equal(core.listVendors(db, 'transport').length, 1);
  const upd = core.updateVendor(db, v.id, { active: false, phone: '777' });
  assert.equal(upd.vendor.active, false);
  assert.equal(upd.vendor.phone, '777');
  assert.equal(core.updateVendor(db, 999, { phone: 'x' }).ok, false);
});

test('valuation snapshot freezes rows and totals', () => {
  const db = baseDb();
  const snap = core.stockValuationSnapshot(db, 'Month end');
  assert.equal(snap.rows.length, 2);
  const listed = core.listSnapshots(db)[0];
  // sell: 100x30 + 20x100 = 5000; cost: 100x25 + 20x80 = 4100
  assert.equal(listed.totalAtSellPrice, 5000);
  assert.equal(listed.totalAtCost, 4100);
  // later stock changes do not alter the snapshot
  db.products[0].stock = 0;
  assert.equal(core.listSnapshots(db)[0].totalAtSellPrice, 5000);
});

test('UPI QR svg is deterministic and invoice embeds it when upiId set', () => {
  const payload = qr.upiPayload('shop@okbank', 'Corner Shop', 100);
  assert.match(payload, /^upi:\/\/pay\?pa=shop%40okbank&pn=Corner%20Shop&am=100\.00&cu=INR$/);
  const a = qr.svgFor(payload, 110);
  const b = qr.svgFor(payload, 110);
  assert.equal(a, b);
  assert.match(a, /<svg/);
  assert.match(a, /<rect/);

  const prev = config.shop.upiId;
  try {
    config.shop.upiId = 'shop@okbank';
    const order = { id: 77, date: '01/01/2022', customer: 'X', paymentMode: 'cash', status: 'completed', coupon: '', items: [{ name: 'Rice', sku: 'B1', hsn: '1006', price: 100, qty: 1 }], subtotal: 100, discount: 0, tax: 5, total: 105 };
    const html = invoice.render(order);
    assert.match(html, /upi:\/\/pay/);
    assert.match(html, /<svg/);
  } finally {
    if (prev === undefined) delete config.shop.upiId; else config.shop.upiId = prev;
  }
});
