const test = require('node:test');
const assert = require('node:assert/strict');
const pricing = require('../lib/pricing');
const createOrder = require('../routes/orders').createOrder;
const invoice = require('../lib/invoice');
const receipt = require('../lib/receipt');
const challan = require('../lib/challan');
const ordersLib = require('../lib/orders');
const reports = require('../lib/reports');
const agent = require('../lib/agent');
const config = require('../config');

function baseDb() {
  return {
    products: [
      { id: 1, sku: 'A1', name: 'Rice', hsn: '1006', price: 1000, stock: 20, reserved: 0, reorderLevel: 2, unit: 'bag', category: 'Staples' },
      { id: 2, sku: 'B1', name: 'Tea', hsn: '0902', price: 200, stock: 20, reserved: 0, reorderLevel: 2, unit: 'pkt', category: 'Beverages' }
    ],
    customers: [
      { id: 1, name: 'Delhi Buyer', phone: '98110', type: 'Wholesale', gstin: '07AAJFD4412N1ZK', creditLimit: 100000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0, active: true, creditDays: 30 },
      { id: 2, name: 'Pune Buyer', phone: '', type: 'Retail', gstin: '27AAJFD4412N1Z2', creditLimit: 5000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0, active: true, creditDays: 30 }
    ],
    orders: [], settlements: [], purchases: [], returns: [], expenses: [], auditLog: [],
    notifications: [], agentLog: [], coupons: [], dayClosings: [], priceHistory: [],
    suppliers: [], supplierPayments: [], heldBills: [], shifts: [], purchaseReturns: [], stockTakes: [],
    users: [], archivedOrders: [], purchaseOrders: [], idempotencyKeys: {},
    nextOrderId: 1001, nextSettlementId: 501, nextProductId: 3, nextCustomerId: 3,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1, nextNotificationId: 1,
    nextSupplierId: 1, nextSupplierPaymentId: 1, nextHeldBillId: 1, nextShiftId: 1,
    nextPurchaseReturnId: 1, nextStockTakeId: 1, nextUserId: 1, nextPurchaseOrderId: 1
  };
}

test('IGST pricing: interstate totals put all tax in igst, intra-state splits CGST/SGST', () => {
  const items = [{ id: 1, name: 'Rice', hsn: '1006', price: 1000, qty: 1 }]; // 5%
  const intra = pricing.computeTotals(items, '', null, 0, { interstate: false });
  assert.equal(intra.tax, 50);
  assert.equal(intra.cgst, 25);
  assert.equal(intra.sgst, 25);
  assert.equal(intra.igst, 0);

  const inter = pricing.computeTotals(items, '', null, 0, { interstate: true });
  assert.equal(inter.tax, 50);
  assert.equal(inter.cgst, 0);
  assert.equal(inter.sgst, 0);
  assert.equal(inter.igst, 50);
  assert.equal(inter.total, 1050);
});

test('checkout stamps IGST for out-of-state GSTIN customers, CGST/SGST in-state', () => {
  const db = baseDb();
  const delhi = createOrder(db, { items: [{ id: 1, qty: 1 }], customerId: 1, paymentMode: 'khata' });
  assert.equal(delhi.status, 201);
  assert.equal(delhi.order.interstate, true);
  assert.equal(delhi.order.igst, 50);
  assert.equal(delhi.order.cgst, 0);

  const pune = createOrder(db, { items: [{ id: 1, qty: 1 }], customerId: 2, paymentMode: 'cash' });
  assert.equal(pune.order.interstate, false);
  assert.equal(pune.order.cgst, 25);
  assert.equal(pune.order.sgst, 25);
  assert.equal(pune.order.igst, 0);

  // invoice figures follow the stored interstate flag
  const fig = invoice.computeInvoiceFigures(delhi.order, db);
  assert.equal(fig.igst, 50);
  assert.match(invoice.render(delhi.order, db), /IGST \(Interstate\)/);
  assert.match(invoice.render(pune.order, db), /CGST \+ SGST/);

  // GST report separates IGST
  const g = reports.getGstReport(db, {});
  assert.equal(g.igst, 50);
  assert.equal(g.cgst + g.sgst, 50);
  assert.equal(g.totalTax, 100);
});

test('dispatch flow: pending -> dispatched (assigned) -> completed; wrong states rejected', () => {
  const db = baseDb();
  const o = createOrder(db, { items: [{ id: 1, qty: 1 }], paymentMode: 'cash', status: 'pending' });
  assert.equal(o.order.status, 'pending');
  // completing a still-pending order directly is allowed (counter pickup)
  const dispatched = ordersLib.dispatch(db, o.order.id, 'Suresh Rider');
  assert.equal(dispatched.ok, true);
  assert.equal(dispatched.order.status, 'dispatched');
  assert.equal(dispatched.order.dispatchedTo, 'Suresh Rider');
  assert.ok(dispatched.order.dispatchedAt);
  // cannot dispatch twice
  assert.equal(ordersLib.dispatch(db, o.order.id, 'Again').ok, false);
  // dispatched -> completed via setStatus
  assert.equal(ordersLib.setStatus(db, o.order.id, 'completed').ok, true);
  // completed cannot go back to dispatched
  assert.equal(ordersLib.dispatch(db, o.order.id, 'Late').ok, false);

  // challan shows assignee
  const o2 = createOrder(db, { items: [{ id: 2, qty: 1 }], paymentMode: 'cash', status: 'pending' });
  ordersLib.dispatch(db, o2.order.id, 'Asha');
  const html = challan.render(o2.order);
  assert.match(html, /Token #/);
  assert.ok(!html.includes('Rs.200'), 'challan has no prices');

  // dashboard counts dispatched as pending dispatch
  const o3 = createOrder(db, { items: [{ id: 2, qty: 1 }], paymentMode: 'cash', status: 'pending' });
  ordersLib.dispatch(db, o3.order.id, '');
  const dash = reports.getDashboardSummary(db);
  assert.equal(dash.pendingCount, 2); // o2 and o3 are both dispatched (counted as pending dispatch); o is completed
});

test('share_catalog skill builds a WhatsApp catalogue link', () => {
  const db = baseDb();
  db.products[1].stock = 0; // Tea out of stock (sellable 0) -> excluded
  const r = agent.runSkill(db, 'share_catalog', {}, {});
  assert.equal(r.ok, true);
  assert.equal(r.data.count, 1);
  assert.match(r.data.text, /Rice/);
  assert.ok(!r.data.text.includes('Tea'));
  assert.match(r.data.whatsappUrl, /^https:\/\/wa\.me\/\?text=/);
  assert.equal(agent.parseIntent(db, 'share price list on whatsapp').skill, 'share_catalog');
});

test('receipt width setting changes thermal page width', () => {
  const order = { id: 5, date: '01/01/2022', customer: 'X', paymentMode: 'cash', status: 'completed', items: [{ name: 'Rice', qty: 1, price: 100 }], coupon: '', subtotal: 100, discount: 0, tax: 5, total: 105 };
  const prev = config.shop.receiptWidth;
  try {
    delete config.shop.receiptWidth;
    assert.match(receipt.render(order), /size:80mm/);
    config.shop.receiptWidth = '58mm';
    assert.match(receipt.render(order), /size:58mm/);
    assert.match(receipt.render(order), /width:48mm/);
  } finally {
    if (prev === undefined) delete config.shop.receiptWidth; else config.shop.receiptWidth = prev;
  }
});

test('order search matches notes', () => {
  const db = baseDb();
  createOrder(db, { items: [{ id: 1, qty: 1 }], paymentMode: 'cash', notes: 'deliver to warehouse gate' });
  assert.equal(ordersLib.list(db, { search: 'warehouse' }).length, 1);
  assert.equal(ordersLib.list(db, { search: 'nonexistentxyz' }).length, 0);
});
