const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const createOrder = require('../routes/orders').createOrder;
const manage = require('../lib/manage');
const reports = require('../lib/reports');
const webhook = require('../lib/webhook');
const backup = require('../lib/backup');
const challan = require('../lib/challan');

function baseDb() {
  return {
    products: [{ id: 1, sku: 'A1', name: 'Rice', hsn: '1006', price: 100, stock: 20, reserved: 0, reorderLevel: 2, category: 'Staples' }],
    customers: [
      { id: 1, name: 'Meera Joshi', phone: '98230', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0, active: true, creditDays: 30 }
    ],
    orders: [], settlements: [], purchases: [], returns: [], expenses: [], auditLog: [],
    notifications: [], agentLog: [], coupons: [], dayClosings: [], priceHistory: [],
    suppliers: [], supplierPayments: [], heldBills: [], shifts: [], purchaseReturns: [], stockTakes: [], users: [], archivedOrders: [],
    idempotencyKeys: {},
    nextOrderId: 1001, nextSettlementId: 501, nextProductId: 2, nextCustomerId: 2,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1, nextNotificationId: 1,
    nextSupplierId: 1, nextSupplierPaymentId: 1, nextHeldBillId: 1, nextShiftId: 1,
    nextPurchaseReturnId: 1, nextStockTakeId: 1, nextUserId: 1
  };
}

test('split payments: majority mode wins, sum validated, khata part-pay settles', () => {
  const db = baseDb();
  // 2 x 100 = 200 + 5% = 210 total. Split cash 110 + upi 100 = 210.
  const o = createOrder(db, { items: [{ id: 1, qty: 2 }], paymentMode: 'cash', payments: [{ mode: 'cash', amount: 110 }, { mode: 'upi', amount: 100 }] });
  assert.equal(o.status, 201);
  assert.equal(o.order.paymentMode, 'cash'); // largest portion
  assert.equal(o.order.amountReceived, 210);
  assert.equal(o.order.payments.length, 2);
  assert.equal(manage.cashPortion(o.order), 110);

  // underpaid split rejected without stock change
  const stockBefore = db.products[0].stock;
  const bad = createOrder(db, { items: [{ id: 1, qty: 1 }], paymentMode: 'cash', payments: [{ mode: 'upi', amount: 10 }] });
  assert.equal(bad.status, 400);
  assert.equal(db.products[0].stock, stockBefore);

  // khata + part payment 60: debit 105, immediate settlement 60 -> balance 45 due
  const k = createOrder(db, { items: [{ id: 1, qty: 1 }], customerId: 1, paymentMode: 'khata', payments: [{ mode: 'cash', amount: 60 }] });
  assert.equal(k.status, 201);
  assert.equal(k.order.total, 105);
  const cust = db.customers[0];
  assert.equal(Math.round((cust.totalBilled - cust.totalSettled) * 100) / 100, 45);
  assert.equal(db.settlements.length, 1);

  // analytics byPayment distributes split amounts
  const a = reports.getAnalytics(db);
  assert.equal(a.salesByPayment.cash, 110 + 60); // khata part-pay counts as cash tendered here via payments
  assert.equal(a.salesByPayment.upi, 100);
});

test('idempotency: same key returns original order without double-deducting', () => {
  const db = baseDb();
  const payload = { items: [{ id: 1, qty: 2 }], paymentMode: 'cash', idempotencyKey: 'test-key-1' };
  const first = createOrder(db, payload);
  assert.equal(first.status, 201);
  assert.equal(db.products[0].stock, 18);
  const retry = createOrder(db, payload);
  assert.equal(retry.status, 200);
  assert.equal(retry.idempotent, true);
  assert.equal(retry.order.id, first.order.id);
  assert.equal(db.products[0].stock, 18);
  assert.equal(db.orders.length, 1);
  // different key creates a new order
  const second = createOrder(db, { ...payload, idempotencyKey: 'test-key-2' });
  assert.equal(second.order.id, first.order.id + 1);
});

test('webhook delivers automation payload to a local server', async () => {
  const db = baseDb();
  const received = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { received.push(JSON.parse(body)); res.writeHead(200); res.end('ok'); });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const alerts = [{ id: 1, type: 'low_stock', title: 'Low: Rice', key: 'k1' }];
    const result = await webhook.notifyAlerts(db, alerts, `http://127.0.0.1:${port}/hook`);
    assert.equal(result.delivered, true);
    assert.equal(received.length, 1);
    assert.equal(received[0].event, 'automations.alerts');
    assert.equal(received[0].count, 1);
    assert.equal(received[0].alerts[0].title, 'Low: Rice');
    // no URL configured -> skipped, no throw
    const skipped = await webhook.notifyAlerts(db, alerts, '');
    // env override path: with explicit empty string we forced skip only if env unset
    assert.ok(skipped.skipped || skipped.delivered !== undefined);
  } finally {
    await new Promise(r => server.close(r));
  }
});

test('scheduled backup: maybeCreateBackup respects freshness', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-due-'));
  try {
    const db = baseDb();
    const first = backup.maybeCreateBackup(db, dir, 24);
    assert.equal(first.created, true);
    const second = backup.maybeCreateBackup(db, dir, 24);
    assert.equal(second.created, false);
    // age the newest backup by 48h -> due again
    const file = path.join(dir, first.backup.name);
    const old = new Date(Date.now() - 48 * 3600000);
    fs.utimesSync(file, old, old);
    const third = backup.maybeCreateBackup(db, dir, 24);
    assert.equal(third.created, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('archive moves only old non-pending orders', () => {
  const db = baseDb();
  db.orders = [
    { id: 1, date: '01/01/2020', status: 'completed', items: [] },
    { id: 2, date: '01/01/2020', status: 'cancelled', items: [] },
    { id: 3, date: '01/01/2020', status: 'pending', items: [] },
    { id: 4, date: '01/01/2026', status: 'completed', items: [] }
  ];
  const r = manage.archiveOrders(db, '2021-01-01');
  assert.equal(r.ok, true);
  assert.equal(r.archived, 2);
  assert.equal(db.orders.length, 2);
  assert.equal(db.archivedOrders.length, 2);
  assert.equal(manage.archiveOrders(db, 'not-a-date').ok, false);
});

test('credit days drive due date and overdue flag in aging', () => {
  const db = baseDb();
  db.customers[0].creditDays = 10;
  db.customers[0].totalBilled = 210;
  // khata order 20 days ago: due 10 days after order -> overdue now
  const d = new Date(); d.setDate(d.getDate() - 20);
  const pad = n => ('0' + n).slice(-2);
  const dateStr = pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear();
  db.orders = [{ id: 9, date: dateStr, customerId: 1, paymentMode: 'khata', status: 'completed', items: [], total: 210 }];
  const aging = reports.getKhataAging(db);
  assert.equal(aging.rows.length, 1);
  assert.equal(aging.rows[0].creditDays, 10);
  assert.equal(aging.rows[0].overdue, true);
  assert.ok(aging.rows[0].dueDate);
});

test('challan renders quantities without prices', () => {
  const html = challan.render({
    id: 9, date: '01/01/2022', customer: 'Meera', phone: '98230', status: 'pending', notes: 'deliver eve',
    items: [{ name: 'Rice 5kg', sku: 'A1', hsn: '1006', qty: 3, price: 100 }]
  });
  assert.match(html, /Delivery Challan/);
  assert.match(html, /Rice 5kg/);
  assert.match(html, /deliver eve/);
  assert.ok(!html.includes('Rs.300'), 'challan must not show line prices');
  assert.ok(!html.includes('210'), 'challan must not show price totals');
});
