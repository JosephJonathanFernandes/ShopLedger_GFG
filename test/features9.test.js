const test = require('node:test');
const assert = require('node:assert/strict');
const manage = require('../lib/manage');
const reports = require('../lib/reports');
const automations = require('../lib/automations');
const backup = require('../lib/backup');
const invoice = require('../lib/invoice');
const receipt = require('../lib/receipt');
const agent = require('../lib/agent');
const createOrder = require('../routes/orders').createOrder;
const config = require('../config');

function pad2(n) { return ('0' + n).slice(-2); }
function dstr(daysFromNow) {
  const d = new Date(); d.setDate(d.getDate() + daysFromNow);
  return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear();
}

function baseDb() {
  return {
    products: [
      { id: 1, sku: 'A1', name: 'Rice', hsn: '1006', price: 100, costPrice: 80, stock: 3, reserved: 0, reorderLevel: 10, unit: 'bag', category: 'Staples' },
      { id: 2, sku: 'B1', name: 'Oil', hsn: '1512', price: 200, costPrice: 150, stock: 50, reserved: 0, reorderLevel: 5, unit: 'btl', category: 'Oils' }
    ],
    customers: [
      { id: 1, name: 'Meera', phone: '98230', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0, active: true, creditDays: 30 }
    ],
    orders: [], settlements: [], purchases: [], returns: [], expenses: [], auditLog: [],
    notifications: [], agentLog: [], coupons: [], dayClosings: [], priceHistory: [],
    suppliers: [], supplierPayments: [], heldBills: [], shifts: [], purchaseReturns: [], stockTakes: [],
    users: [], archivedOrders: [], purchaseOrders: [], idempotencyKeys: {},
    nextOrderId: 1001, nextSettlementId: 501, nextProductId: 3, nextCustomerId: 2,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1, nextNotificationId: 1,
    nextSupplierId: 1, nextSupplierPaymentId: 1, nextHeldBillId: 1, nextShiftId: 1,
    nextPurchaseReturnId: 1, nextStockTakeId: 1, nextUserId: 1, nextPurchaseOrderId: 1
  };
}

test('PO from suggestions: draft -> receive books purchases and stock, double-receive blocked', () => {
  const db = baseDb();
  const sup = manage.createSupplier(db, { name: 'Acme' }).supplier;
  const created = manage.createPoFromSuggestions(db, { supplierId: sup.id });
  assert.equal(created.ok, true);
  const po = created.purchaseOrder;
  assert.equal(po.status, 'draft');
  assert.ok(po.lines.some(l => l.productId === 1)); // Rice is below reorder
  assert.ok(!po.lines.some(l => l.productId === 2)); // Oil is healthy

  const stockBefore = db.products[0].stock;
  const lineQty = po.lines.find(l => l.productId === 1).qty;
  const received = manage.receivePurchaseOrder(db, po.id);
  assert.equal(received.ok, true);
  assert.equal(received.purchaseOrder.status, 'received');
  assert.equal(db.products[0].stock, stockBefore + lineQty);
  assert.equal(db.purchases.length, received.purchases.length);
  assert.equal(manage.receivePurchaseOrder(db, po.id).ok, false);
  assert.equal(manage.setPurchaseOrderStatus(db, po.id, 'cancelled').ok, false);

  // payable reflects received purchases
  const listed = manage.listSuppliers(db).find(s => s.id === sup.id);
  assert.equal(listed.purchasesTotal, po.total);

  // agent skills are confirmation-gated
  assert.equal(agent.runSkill(db, 'create_purchase_order', { supplierId: sup.id }, {}).needsConfirmation, true);
  assert.equal(agent.runSkill(db, 'receive_purchase_order', { purchaseOrderId: po.id }, {}).needsConfirmation, true);
});

test('PO manual lines validate products and can be cancelled from draft', () => {
  const db = baseDb();
  assert.equal(manage.createPurchaseOrder(db, { lines: [{ productId: 999, qty: 1 }] }).ok, false);
  assert.equal(manage.createPurchaseOrder(db, { lines: [] }).ok, false);
  const po = manage.createPurchaseOrder(db, { lines: [{ productId: 2, qty: 5 }] }).purchaseOrder;
  assert.equal(po.total, 750); // 5 x costPrice 150
  assert.equal(manage.setPurchaseOrderStatus(db, po.id, 'ordered').ok, true);
  assert.equal(manage.setPurchaseOrderStatus(db, po.id, 'ordered').ok, false);
  assert.equal(manage.setPurchaseOrderStatus(db, po.id, 'cancelled').ok, true);
  assert.equal(manage.receivePurchaseOrder(db, po.id).ok, false);
});

test('commission groups by createdBy at the configured rate', () => {
  const db = baseDb();
  const prev = config.shop.commissionPercent;
  config.shop.commissionPercent = 2;
  try {
    createOrder(db, { items: [{ id: 2, qty: 1 }], paymentMode: 'cash', createdBy: 'Ravi' });
    createOrder(db, { items: [{ id: 2, qty: 2 }], paymentMode: 'cash', createdBy: 'Ravi' });
    createOrder(db, { items: [{ id: 2, qty: 1 }], paymentMode: 'upi' }); // Unknown user
    const c = reports.getCommission(db, {});
    assert.equal(c.ratePercent, 2);
    const ravi = c.rows.find(r => r.user === 'Ravi');
    assert.equal(ravi.orders, 2);
    // Ravi totals: 210 + 420 = 630 -> 2% = 12.60
    assert.equal(ravi.grossTotal, 630);
    assert.equal(ravi.commission, 12.6);
    assert.equal(c.rows.find(r => r.user === 'Unknown').orders, 1);
    const skill = agent.runSkill(db, 'commission_report', {}, {});
    assert.match(skill.text, /Ravi/);
  } finally {
    if (prev === undefined) delete config.shop.commissionPercent; else config.shop.commissionPercent = prev;
  }
});

test('cash book: cash sales and settlements in, expenses/payments out, balance runs', () => {
  const db = baseDb();
  // cash order 210 (incl. GST), upi order ignored, khata order ignored (part-pay settles via settlement entry)
  createOrder(db, { items: [{ id: 2, qty: 1 }], paymentMode: 'cash' });
  createOrder(db, { items: [{ id: 2, qty: 1 }], paymentMode: 'upi' });
  const khata = createOrder(db, { items: [{ id: 2, qty: 1 }], customerId: 1, paymentMode: 'khata', payments: [{ mode: 'cash', amount: 60 }] });
  assert.equal(khata.status, 201);
  manage.recordExpense(db, { description: 'Chai', amount: 20, mode: 'cash' });
  const sup = manage.createSupplier(db, { name: 'Acme' }).supplier;
  manage.recordSupplierPayment(db, sup.id, { amount: 200, mode: 'cash' });
  manage.recordSupplierPayment(db, sup.id, { amount: 999, mode: 'neft' }); // not cash, excluded

  const book = reports.getCashBook(db, {});
  // in: 210 cash sale + 60 settlement(part-pay) = 270; out: 20 + 200 = 220; closing 50
  assert.equal(book.totalIn, 270);
  assert.equal(book.totalOut, 220);
  assert.equal(book.closingBalance, 50);
  assert.equal(book.entries[book.entries.length - 1].balance, 50);
});

test('source and delivery date are stamped; invalid source/date rejected', () => {
  const db = baseDb();
  const o = createOrder(db, { items: [{ id: 2, qty: 1 }], paymentMode: 'cash', status: 'pending', source: 'whatsapp', deliveryDate: dstr(2) });
  assert.equal(o.status, 201);
  assert.equal(o.order.source, 'whatsapp');
  assert.equal(o.order.deliveryDate, dstr(2));
  assert.equal(createOrder(db, { items: [{ id: 2, qty: 1 }], source: 'carrier-pigeon' }).status, 400);
  assert.equal(createOrder(db, { items: [{ id: 2, qty: 1 }], deliveryDate: 'junk' }).status, 400);
});

test('overdue dispatch automation fires for past-due pending orders only', () => {
  const db = baseDb();
  db.orders = [
    { id: 1, date: dstr(0), status: 'pending', deliveryDate: dstr(-2), customer: 'Late', items: [] },
    { id: 2, date: dstr(0), status: 'pending', deliveryDate: dstr(3), customer: 'Future', items: [] },
    { id: 3, date: dstr(0), status: 'completed', deliveryDate: dstr(-5), customer: 'Done', items: [] },
    { id: 4, date: dstr(0), status: 'pending', deliveryDate: '', customer: 'NoDate', items: [] }
  ];
  const alerts = automations.evaluate(db).filter(a => a.type === 'overdue_dispatch');
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].ref, '1');
});

test('cancelled invoice and receipt carry void markings', () => {
  const order = { id: 77, date: '01/01/2022', customer: 'X', paymentMode: 'cash', status: 'cancelled', items: [{ name: 'Rice', sku: 'A1', hsn: '1006', qty: 1, price: 100 }], coupon: '', subtotal: 100, discount: 0, tax: 5, total: 105 };
  assert.match(invoice.render(order), /CANCELLED — this invoice is void/);
  assert.match(receipt.render(order), /CANCELLED/);
  const live = { ...order, status: 'completed' };
  assert.ok(!invoice.render(live).includes('this invoice is void'));
});

test('restore-upload validation accepts shop DBs and rejects junk', () => {
  const good = backup.validateDbData({ products: [], orders: [], customers: [] });
  assert.equal(good.ok, true);
  assert.deepEqual(good.db.purchaseOrders, []);
  assert.equal(backup.validateDbData(null).ok, false);
  assert.equal(backup.validateDbData({ products: [] }).ok, false);
  assert.equal(backup.validateDbData('string').ok, false);
});
