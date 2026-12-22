const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const mailer = require('../lib/mailer');
const ledger = require('../lib/ledger');
const createOrder = require('../routes/orders').createOrder;
const auth = require('../lib/auth');
const manage = require('../lib/manage');
const reports = require('../lib/reports');
const invoice = require('../lib/invoice');
const agent = require('../lib/agent');
const ordersLib = require('../lib/orders');

function baseDb() {
  return {
    products: [
      { id: 1, sku: 'A1', name: 'Rice', hsn: '1006', price: 100, costPrice: 80, stock: 20, reserved: 0, reorderLevel: 2, unit: 'bag', category: 'Staples', expiryDate: '' }
    ],
    customers: [
      { id: 1, name: 'Gold Buyer', phone: '98230', email: 'gold@example.com', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 60000, totalSettled: 59500, pointsBalance: 0, active: true, creditDays: 30 },
      { id: 2, name: 'New Buyer', phone: '', email: '', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0, active: true, creditDays: 30 }
    ],
    orders: [], settlements: [], purchases: [], returns: [], expenses: [], auditLog: [],
    notifications: [], agentLog: [], coupons: [], dayClosings: [], priceHistory: [],
    suppliers: [], supplierPayments: [], heldBills: [], shifts: [], purchaseReturns: [], stockTakes: [],
    users: [], archivedOrders: [], purchaseOrders: [], idempotencyKeys: {},
    nextOrderId: 1001, nextSettlementId: 501, nextProductId: 2, nextCustomerId: 3,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1, nextNotificationId: 1,
    nextSupplierId: 1, nextSupplierPaymentId: 1, nextHeldBillId: 1, nextShiftId: 1,
    nextPurchaseReturnId: 1, nextStockTakeId: 1, nextUserId: 1, nextPurchaseOrderId: 1
  };
}

test('mailer sends invoice via injected stream transport; unconfigured errors cleanly', async () => {
  const db = baseDb();
  const o = createOrder(db, { items: [{ id: 1, qty: 2 }], customerId: 1, paymentMode: 'cash' }).order;
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
  const sent = [];
  const origSend = transport.sendMail.bind(transport);
  transport.sendMail = async (opts) => { sent.push(opts); return origSend(opts); };

  const result = await mailer.sendInvoiceEmail(o, 'gold@example.com', transport, db);
  assert.equal(result.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'gold@example.com');
  assert.match(sent[0].subject, new RegExp('Invoice INV-' + o.id));
  assert.match(sent[0].html, /Tax Invoice/);
  assert.match(sent[0].text, /TOTAL Rs\.210\.00/);

  const unconfigured = await mailer.sendInvoiceEmail(o, 'gold@example.com', null, db).catch(e => ({ ok: false, error: e.message }));
  // process.env has no SMTP_HOST in tests -> clean error, no throw from our code path
  assert.equal(unconfigured.ok, false);
  assert.match(unconfigured.error, /not configured/);
});

test('loyalty tiers multiply points earned by lifetime billed', () => {
  assert.deepEqual(ledger.tierForLifetime(0), { name: 'Bronze', multiplier: 1 });
  assert.deepEqual(ledger.tierForLifetime(15000), { name: 'Silver', multiplier: 2 });
  assert.deepEqual(ledger.tierForLifetime(60000), { name: 'Gold', multiplier: 3 });

  const db = baseDb();
  // Gold customer buys Rs.200+GST=210 -> base 2 pts x3 = 6
  const o = createOrder(db, { items: [{ id: 1, qty: 2 }], customerId: 1, paymentMode: 'cash' });
  assert.equal(o.order.pointsEarned, 6);
  assert.equal(o.order.pointsTier, 'Gold');
  assert.equal(db.customers[0].pointsBalance, 6);
  // Bronze buys same -> 2 pts
  const o2 = createOrder(db, { items: [{ id: 1, qty: 2 }], customerId: 2, paymentMode: 'cash' });
  assert.equal(o2.order.pointsEarned, 2);
  assert.equal(o2.order.pointsTier, 'Bronze');
  // listCustomers exposes tier + email
  const listed = ledger.listCustomers(db).find(c => c.id === 1);
  assert.equal(listed.tier.name, 'Gold');
  assert.equal(listed.email, 'gold@example.com');
});

test('approval thresholds: cashier big expense blocked by middleware, big discount blocked at checkout', () => {
  const db = baseDb();
  auth.createUser(db, { name: 'Ravi', pin: '1234', role: 'cashier' });
  auth.createUser(db, { name: 'Boss', pin: '7777', role: 'admin' });
  const mw = auth.createMiddleware(() => db);
  function mockRes() { return { statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } }; }
  function mockReq(method, p, pin, body) {
    const headers = pin ? { 'x-shop-pin': pin } : {};
    return { method, path: p, headers, query: {}, body: body || {}, ip: '10.0.0.2', get(h) { return headers[h.toLowerCase()]; } };
  }
  let nextCalled = false;
  const next = () => { nextCalled = true; };
  let res = mockRes();
  mw(mockReq('POST', '/api/expenses', '1234', { amount: 6000, description: 'Big' }), res, next);
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
  nextCalled = false;
  mw(mockReq('POST', '/api/expenses', '1234', { amount: 100, description: 'Small' }), mockRes(), next);
  assert.equal(nextCalled, true);
  nextCalled = false;
  mw(mockReq('POST', '/api/expenses', '7777', { amount: 6000, description: 'Big' }), mockRes(), next);
  assert.equal(nextCalled, true);

  // checkout: manual discount 30 of 100 subtotal = 30% > 20%
  const blocked = createOrder(db, { items: [{ id: 1, qty: 1 }], paymentMode: 'cash', manualDiscount: 30, actorRole: 'cashier' });
  assert.equal(blocked.status, 403);
  const allowedAdmin = createOrder(db, { items: [{ id: 1, qty: 1 }], paymentMode: 'cash', manualDiscount: 30, actorRole: 'admin' });
  assert.equal(allowedAdmin.status, 201);
  const allowedSmall = createOrder(db, { items: [{ id: 1, qty: 1 }], paymentMode: 'cash', manualDiscount: 10, actorRole: 'cashier' });
  assert.equal(allowedSmall.status, 201);
});

test('purchase stamps earliest expiry onto the product', () => {
  const db = baseDb();
  manage.recordPurchase(db, { productId: 1, qty: 5, unitCost: 80, expiryDate: '01/06/2027' });
  assert.equal(db.products[0].expiryDate, '01/06/2027');
  manage.recordPurchase(db, { productId: 1, qty: 5, unitCost: 80, expiryDate: '01/01/2028' });
  assert.equal(db.products[0].expiryDate, '01/06/2027'); // earlier kept
  manage.recordPurchase(db, { productId: 1, qty: 5, unitCost: 80, expiryDate: '15/03/2026' });
  assert.equal(db.products[0].expiryDate, '15/03/2026'); // earlier replaces
});

test('delivery charge flows into totals, invoice, and dispatch payout report', () => {
  const db = baseDb();
  const o = createOrder(db, { items: [{ id: 1, qty: 1 }], paymentMode: 'cash', status: 'pending', deliveryCharge: 40 });
  assert.equal(o.order.total, 145); // 100 + 5 GST + 40 delivery
  assert.equal(o.order.deliveryCharge, 40);
  const fig = invoice.computeInvoiceFigures(o.order, db);
  assert.equal(fig.total, 145);
  assert.equal(fig.deliveryCharge, 40);
  assert.match(invoice.render(o.order, db), /Delivery Charges/);

  const dispatched = ordersLib.dispatch(db, o.order.id, 'Suresh');
  assert.equal(dispatched.ok, true);
  assert.equal(dispatched.order.deliveryCharge, 40); // creation-time charge kept when none given at dispatch
  const report = reports.getDispatchReport(db, {});
  assert.equal(report.rows.length, 1);
  assert.equal(report.rows[0].assignedTo, 'Suresh');
  assert.equal(report.rows[0].deliveryCharges, 40);
  assert.equal(report.totalDeliveryCharges, 40);

  const skill = agent.runSkill(db, 'dispatch_report', {}, {});
  assert.match(skill.text, /Suresh/);
});

test('credit suggestion skill recommends limits from settlement behaviour', () => {
  const db = baseDb();
  // Gold Buyer: billed 60000, settled 50000 of (0+60000) = 83% -> suggest increase
  const r = agent.runSkill(db, 'credit_suggestion', { customerId: 1 }, {});
  assert.equal(r.ok, true);
  assert.ok(r.data.suggestedLimit > 5000);
  const n = agent.runSkill(db, 'credit_suggestion', { customerId: 2 }, {});
  assert.equal(n.data.suggestedLimit, 5000); // nothing billed -> keep
});
