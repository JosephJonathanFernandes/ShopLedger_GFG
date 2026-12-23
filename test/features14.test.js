const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const http = require('http');
const automations = require('../lib/automations');
const ledger = require('../lib/ledger');
const manage = require('../lib/manage');
const mailer = require('../lib/mailer');
const webhook = require('../lib/webhook');
const auth = require('../lib/auth');
const dates = require('../lib/dates');

function baseDb() {
  return {
    products: [
      { id: 1, sku: 'A1', name: 'Rice', hsn: '1006', price: 100, costPrice: 80, stock: 2, reserved: 0, reorderLevel: 10, unit: 'bag', category: 'Staples' },
      { id: 2, sku: 'B1', name: 'Oil', hsn: '1512', price: 200, costPrice: 150, stock: 50, reserved: 0, reorderLevel: 5, unit: 'btl', category: 'Oils' }
    ],
    customers: [
      { id: 1, name: 'Meera', phone: '98230', email: 'm@example.com', dob: '15/08/1990', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0, active: true, creditDays: 30 }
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

test('automations: low-stock run auto-drafts ONE purchase order, held bills pruned after 7 days', () => {
  const db = baseDb();
  const eightDaysAgo = new Date(Date.now() - 8 * 86400000).toISOString();
  const yesterday = new Date(Date.now() - 86400000).toISOString();
  db.heldBills = [
    { id: 1, createdAt: eightDaysAgo, items: [{ id: 1, qty: 1 }] },
    { id: 2, createdAt: yesterday, items: [{ id: 2, qty: 1 }] }
  ];
  const first = automations.run(db);
  assert.equal(first.prunedHeldBills, 1);
  assert.equal(db.heldBills.length, 1);
  assert.ok(first.createdPurchaseOrder, 'draft PO auto-created');
  assert.equal(first.createdPurchaseOrder.status, 'draft');
  assert.equal(db.purchaseOrders.length, 1);
  assert.ok(first.created.some(n => n.type === 'po_draft_created'));

  // second run same day: low-stock alerts deduped and open PO blocks another draft
  const second = automations.run(db);
  assert.equal(second.createdPurchaseOrder, null);
  assert.equal(db.purchaseOrders.length, 1);
});

test('settlement and supplier-payment idempotency prevent double-posting', () => {
  const db = baseDb();
  const s1 = ledger.recordSettlement(db, 1, 300, 'cash', 'test', 'settle-key-1');
  assert.equal(s1.ok, true);
  assert.equal(s1.idempotent, undefined);
  const s2 = ledger.recordSettlement(db, 1, 300, 'cash', 'test', 'settle-key-1');
  assert.equal(s2.idempotent, true);
  assert.equal(s2.settlement.id, s1.settlement.id);
  assert.equal(db.customers[0].totalSettled, 300);
  assert.equal(db.settlements.length, 1);
  const s3 = ledger.recordSettlement(db, 1, 100, 'cash', 'test2', 'settle-key-2');
  assert.equal(s3.ok, true);
  assert.equal(db.customers[0].totalSettled, 400);

  const sup = manage.createSupplier(db, { name: 'Acme' }).supplier;
  const p1 = manage.recordSupplierPayment(db, sup.id, { amount: 500, idempotencyKey: 'pay-1' });
  const p2 = manage.recordSupplierPayment(db, sup.id, { amount: 500, idempotencyKey: 'pay-1' });
  assert.equal(p2.idempotent, true);
  assert.equal(p2.payment.id, p1.payment.id);
  assert.equal(db.supplierPayments.length, 1);
});

test('PO email sends via injected transport with order lines and total', async () => {
  const db = baseDb();
  const po = manage.createPurchaseOrder(db, { lines: [{ productId: 1, qty: 10 }] }).purchaseOrder;
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
  const sent = [];
  const orig = transport.sendMail.bind(transport);
  transport.sendMail = async (opts) => { sent.push(opts); return orig(opts); };
  const result = await mailer.sendPurchaseOrderEmail(po, 'supplier@example.com', transport);
  assert.equal(result.ok, true);
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, new RegExp('Purchase Order #' + po.id));
  assert.match(sent[0].text, /Rice/);
  assert.match(sent[0].text, /Estimated total: Rs\.800\.00/);
  assert.match(mailer.purchaseOrderText(po), /Purchase Order #/);
});

test('birthday automation fires only on the customer DOB month/day', () => {
  const db = baseDb();
  const todayParts = dates.today().split('/');
  db.customers[0].dob = todayParts[0] + '/' + todayParts[1] + '/1990'; // same DD/MM as today
  const alerts = automations.evaluate(db).filter(a => a.type === 'birthday_today');
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].title, /Meera/);

  const db2 = baseDb();
  db2.customers[0].dob = '01/01/1990';
  // (unless today is Jan 1, in which case this also fires — skip assertion then)
  if (!(todayParts[1] === '01' && todayParts[0] === '01')) {
    assert.equal(automations.evaluate(db2).filter(a => a.type === 'birthday_today').length, 0);
  }
  const db3 = baseDb();
  db3.customers[0].dob = '';
  assert.equal(automations.evaluate(db3).filter(a => a.type === 'birthday_today').length, 0);
});

test('price-hike approval: cashier blocked over +10%, small edits and admins allowed', () => {
  const db = baseDb();
  auth.createUser(db, { name: 'Ravi', pin: '1234', role: 'cashier' });
  auth.createUser(db, { name: 'Boss', pin: '7777', role: 'admin' });
  // product 1 (Rice) price is 100 in this fixture via db.products[0]
  db.products[0].price = 100;
  const mw = auth.createMiddleware(() => db);
  function mockRes() { return { statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } }; }
  function mockReq(method, p, pin, body) {
    const headers = pin ? { 'x-shop-pin': pin } : {};
    return { method, path: p, headers, query: {}, body: body || {}, ip: '10.1.1.1', get(h) { return headers[h.toLowerCase()]; } };
  }
  let nextCalled = false;
  const next = () => { nextCalled = true; };

  let res = mockRes();
  mw(mockReq('PUT', '/api/products/1', '1234', { price: 150 }), res, next); // +50%
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);

  nextCalled = false;
  mw(mockReq('PUT', '/api/products/1', '1234', { price: 105 }), mockRes(), next); // +5%
  assert.equal(nextCalled, true);

  nextCalled = false;
  mw(mockReq('PUT', '/api/products/1', '7777', { price: 150 }), mockRes(), next); // admin hike
  assert.equal(nextCalled, true);
});

test('day-close webhook event delivers a generic payload', async () => {
  const received = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { received.push(JSON.parse(body)); res.writeHead(200); res.end('ok'); });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${server.address().port}/hook`;
    const result = await webhook.notifyEvent(
      { event: 'day_close', date: '01/01/2022', orders: 3, revenue: 999 },
      url
    );
    assert.equal(result.delivered, true);
    assert.equal(received.length, 1);
    assert.equal(received[0].event, 'day_close');
    assert.equal(received[0].revenue, 999);
  } finally {
    await new Promise(r => server.close(r));
  }
});
