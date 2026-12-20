const test = require('node:test');
const assert = require('node:assert/strict');
const manage = require('../lib/manage');
const ledger = require('../lib/ledger');
const reports = require('../lib/reports');
const agent = require('../lib/agent');
const orders = require('../lib/orders');
const createOrder = require('../routes/orders').createOrder;

function baseDb() {
  return {
    products: [
      { id: 1, sku: 'A1', name: 'Rice 5kg', hsn: '1006', price: 100, costPrice: 80, stock: 20, reserved: 0, reorderLevel: 2 },
      { id: 2, sku: 'B1', name: 'Oil 1L', hsn: '1512', price: 200, stock: 10, reserved: 0, reorderLevel: 2 }
    ],
    customers: [
      { id: 1, name: 'Meera Joshi', phone: '98230 111', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0 }
    ],
    orders: [], settlements: [], purchases: [], returns: [], expenses: [], auditLog: [],
    notifications: [], agentLog: [], coupons: [], dayClosings: [], priceHistory: [],
    suppliers: [], supplierPayments: [], heldBills: [], shifts: [],
    nextOrderId: 1001, nextSettlementId: 501, nextProductId: 3, nextCustomerId: 2,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1, nextNotificationId: 1,
    nextSupplierId: 1, nextSupplierPaymentId: 1, nextHeldBillId: 1, nextShiftId: 1
  };
}

test('suppliers: purchase payable reduced by payments; legacy names included', () => {
  const db = baseDb();
  const sup = manage.createSupplier(db, { name: 'Acme Traders', phone: '999' });
  assert.equal(sup.ok, true);
  manage.recordPurchase(db, { productId: 1, qty: 10, unitCost: 80, supplierId: sup.supplier.id });
  manage.recordPurchase(db, { productId: 2, qty: 2, unitCost: 100, supplier: 'Free Text Co' });
  let list = manage.listSuppliers(db);
  const acme = list.find(s => s.name === 'Acme Traders');
  assert.equal(acme.purchasesTotal, 800);
  assert.equal(acme.payable, 800);
  assert.ok(list.some(s => s.name === 'Free Text Co' && s.legacy === true));

  const pay = manage.recordSupplierPayment(db, sup.supplier.id, { amount: 300, mode: 'neft' });
  assert.equal(pay.ok, true);
  list = manage.listSuppliers(db);
  assert.equal(list.find(s => s.name === 'Acme Traders').payable, 500);
  assert.equal(manage.recordSupplierPayment(db, sup.supplier.id, { amount: 0 }).ok, false);
  assert.equal(manage.recordSupplierPayment(db, 999, { amount: 10 }).ok, false);

  const dues = agent.runSkill(db, 'supplier_dues', {}, {});
  assert.match(dues.text, /Acme/);
  assert.equal(agent.parseIntent(db, 'supplier dues please').skill, 'supplier_dues');
});

test('held bills can be parked and cleared', () => {
  const db = baseDb();
  assert.equal(manage.createHeldBill(db, { items: [] }).ok, false);
  const held = manage.createHeldBill(db, { customer: 'Meera', items: [{ id: 1, qty: 2 }] });
  assert.equal(held.ok, true);
  assert.equal(db.heldBills.length, 1);
  assert.equal(manage.deleteHeldBill(db, held.heldBill.id).ok, true);
  assert.equal(manage.deleteHeldBill(db, held.heldBill.id).ok, false);
});

test('manual discount applies in checkout and caps at subtotal', () => {
  const db = baseDb();
  const o = createOrder(db, { items: [{ id: 1, qty: 1 }], paymentMode: 'cash', manualDiscount: 10 });
  assert.equal(o.status, 201);
  assert.equal(o.order.manualDiscount, 10);
  assert.equal(o.order.discount, 10);
  assert.equal(o.order.taxable, 90);
  const huge = createOrder(db, { items: [{ id: 1, qty: 1 }], paymentMode: 'cash', manualDiscount: 99999 });
  assert.equal(huge.order.total, 0);
});

test('returns credit Khata customers back', () => {
  const db = baseDb();
  const o = createOrder(db, { items: [{ id: 1, qty: 2 }], customerId: 1, paymentMode: 'khata' });
  assert.equal(o.status, 201);
  assert.equal(db.customers[0].totalBilled, o.order.total);
  const before = db.customers[0].totalBilled;
  const ret = manage.recordReturn(db, o.order.id, { reason: 'customer return', items: [{ id: 1, qty: 1, price: 100 }] });
  assert.equal(ret.ok, true);
  assert.equal(db.customers[0].totalBilled, before - 100);
  assert.equal(db.products[0].stock, 20 - 2 + 1);
});

test('shifts: open, cash variance on close, double-open rejected', () => {
  const db = baseDb();
  const opened = manage.openShift(db, { cashier: 'Ravi', openingCash: 500 });
  assert.equal(opened.ok, true);
  assert.equal(manage.openShift(db, { cashier: 'Other' }).ok, false);

  const cash = createOrder(db, { items: [{ id: 1, qty: 1 }], paymentMode: 'cash' });
  assert.equal(cash.order.shiftId, opened.shift.id);
  createOrder(db, { items: [{ id: 1, qty: 1 }], paymentMode: 'upi' }); // not cash drawer
  manage.recordExpense(db, { description: 'Chai', amount: 20, mode: 'cash' });

  const status = agent.runSkill(db, 'shift_status', {}, {});
  assert.equal(status.ok, true);
  // expected = 500 + cashOrderTotal - 20
  const expected = Math.round((500 + cash.order.total - 20) * 100) / 100;
  assert.equal(status.data.expectedCash, expected);

  const closed = manage.closeShift(db, { countedCash: expected + 15 });
  assert.equal(closed.ok, true);
  assert.equal(closed.shift.expectedCash, expected);
  assert.equal(closed.shift.variance, 15);
  assert.equal(manage.currentShift(db), null);
  assert.equal(agent.parseIntent(db, 'shift status').skill, 'shift_status');
});

test('P&L uses costPrice for COGS and flags unknown costs', () => {
  const db = baseDb();
  db.orders = [{
    id: 1, date: '01/01/2022', status: 'completed', paymentMode: 'cash', coupon: '',
    items: [
      { id: 1, sku: 'A1', name: 'Rice 5kg', hsn: '1006', price: 100, qty: 2 },
      { id: 2, sku: 'B1', name: 'Oil 1L', hsn: '1512', price: 200, qty: 1 }
    ],
    subtotal: 400, discount: 0, tax: 20, total: 420
  }];
  db.expenses = [{ date: '02/01/2022', amount: 50, description: 'Rent', category: 'General', mode: 'cash' }];
  const pnl = reports.getPnL(db, {});
  assert.equal(pnl.netSalesExclTax, 400);
  assert.equal(pnl.cogs, 160); // 2 x 80; Oil has no costPrice
  assert.equal(pnl.unknownCostQty, 1);
  assert.equal(pnl.grossProfit, 240);
  assert.equal(pnl.netProfit, 190);
  assert.equal(agent.parseIntent(db, 'profit and loss please').skill, 'pnl');
});

test('GSTIN validation on customer create/update', () => {
  const db = baseDb();
  assert.equal(ledger.isValidGSTIN('27AAJFD4412N1Z2'), true);
  assert.equal(ledger.isValidGSTIN(''), true);
  assert.equal(ledger.isValidGSTIN('bogus'), false);
  assert.equal(ledger.createCustomer(db, { name: 'Bad GSTIN Co', gstin: '12345' }).ok, false);
  assert.equal(ledger.createCustomer(db, { name: 'Good Co', gstin: '27AAJFD4412N1Z2' }).ok, true);
  const good = db.customers.find(c => c.name === 'Good Co');
  assert.equal(ledger.updateCustomer(db, good.id, { gstin: 'nope' }).ok, false);
});

test('order search matches phone and item names', () => {
  const db = baseDb();
  const o = createOrder(db, { items: [{ id: 1, qty: 1 }], customerId: 1, paymentMode: 'cash' });
  assert.equal(o.status, 201);
  assert.equal(orders.list(db, { search: '98230' }).length, 1);
  assert.equal(orders.list(db, { search: 'rice' }).length, 1);
  assert.equal(orders.list(db, { search: 'zzzz' }).length, 0);
});
