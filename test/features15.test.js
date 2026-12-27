const test = require('node:test');
const assert = require('node:assert/strict');
const createOrder = require('../routes/orders').createOrder;
const manage = require('../lib/manage');
const inventory = require('../lib/inventory');
const labels = require('../lib/labels');
const agent = require('../lib/agent');
const reports = require('../lib/reports');
const config = require('../config');

function pad2(n) { return ('0' + n).slice(-2); }
function dstr(daysFromNow) {
  const d = new Date(); d.setDate(d.getDate() + daysFromNow);
  return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear();
}

function baseDb() {
  return {
    products: [
      { id: 1, sku: 'BEV-001', name: 'Assam Masala Chai 250g', hsn: '0902', price: 140, stock: 20, reserved: 0, reorderLevel: 2, unit: 'pkt', category: 'Beverages', active: true, aliases: 'chai, tea, masala', barcode: '890111' },
      { id: 2, sku: 'GRN-001', name: 'Basmati Rice 5kg', hsn: '1006', price: 640, stock: 3, reserved: 0, reorderLevel: 10, unit: 'bag', category: 'Staples', active: true, costPrice: 500 }
    ],
    customers: [
      { id: 1, name: 'Meera Joshi', phone: '98230', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 0, totalSettled: 0, pointsBalance: 0, active: true, creditDays: 30 }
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

test('quick-create customer at POS: typed walk-in becomes a Khata account', () => {
  const db = baseDb();
  const o = createOrder(db, {
    items: [{ id: 1, qty: 1 }], customer: 'New Person', phone: '9998877766',
    createCustomer: true, paymentMode: 'khata'
  });
  assert.equal(o.status, 201);
  assert.ok(o.order.customerId);
  assert.equal(o.order.customer, 'New Person');
  const created = db.customers.find(c => c.id === o.order.customerId);
  assert.equal(created.phone, '9998877766');
  assert.equal(created.totalBilled, o.order.total); // khata debit applied to the new account

  // without the flag + khata mode it still requires a registered customer
  const blocked = createOrder(db, { items: [{ id: 1, qty: 1 }], customer: 'Someone Else', paymentMode: 'khata' });
  assert.equal(blocked.status, 400);
});

test('minimum order value and free-delivery threshold from shop settings', () => {
  const db = baseDb();
  const prevMin = config.shop.minOrderValue;
  const prevFree = config.shop.freeDeliveryAbove;
  config.shop.minOrderValue = 500;
  config.shop.freeDeliveryAbove = 1000;
  try {
    const small = createOrder(db, { items: [{ id: 1, qty: 1 }], paymentMode: 'cash' }); // subtotal 140
    assert.equal(small.status, 400);
    assert.match(small.error, /Minimum order/);

    config.shop.minOrderValue = 0;
    // goods 2x640=1280 +GST5%=1344 >= 1000 -> delivery charge waived
    const big = createOrder(db, { items: [{ id: 2, qty: 2 }], paymentMode: 'cash', deliveryCharge: 50 });
    assert.equal(big.status, 201);
    assert.equal(big.order.deliveryCharge, 0);
    assert.equal(big.order.total, 1344);

    // below threshold the charge applies
    const smallOrder = createOrder(db, { items: [{ id: 1, qty: 1 }], paymentMode: 'cash', deliveryCharge: 50 });
    assert.equal(smallOrder.order.deliveryCharge, 50);
    assert.equal(smallOrder.order.total, 140 + Math.round(140 * 0.18 * 100) / 100 + 50);
  } finally {
    if (prevMin === undefined) delete config.shop.minOrderValue; else config.shop.minOrderValue = prevMin;
    if (prevFree === undefined) delete config.shop.freeDeliveryAbove; else config.shop.freeDeliveryAbove = prevFree;
  }
});

test('reserve/release adjusts sellable stock used by checkout checks', () => {
  const db = baseDb();
  const r = manage.adjustReserve(db, 1, 18);
  assert.equal(r.ok, true);
  assert.equal(r.sellable, 2);
  const blocked = createOrder(db, { items: [{ id: 1, qty: 3 }], paymentMode: 'cash' });
  assert.equal(blocked.status, 409);
  const rel = manage.adjustReserve(db, 1, -18);
  assert.equal(rel.sellable, 20);
  assert.equal(manage.adjustReserve(db, 1, 999).ok, false);
  assert.equal(manage.adjustReserve(db, 999, 1).ok, false);
});

test('aliases searchable; favourites persist via updateProduct', () => {
  const db = baseDb();
  assert.equal(inventory.matchesSearch(db.products[0], 'chai'), true);
  assert.equal(inventory.matchesSearch(db.products[0], 'TEA'), true);
  assert.equal(inventory.matchesSearch(db.products[0], 'zzz'), false);
  const upd = manage.updateProduct(db, 1, { favorite: true, aliases: 'chai, kadak' });
  assert.equal(upd.ok, true);
  assert.equal(db.products[0].favorite, true);
  assert.equal(db.products[0].aliases, 'chai, kadak');
});

test('shelf labels render name, price and barcode for active products', () => {
  const db = baseDb();
  const html = labels.render(db.products);
  assert.match(html, /Assam Masala Chai 250g/);
  assert.match(html, /Rs\.140\.00/);
  assert.match(html, /890111/);
  assert.match(html, /BEV-001/);
});

test('agent compound commands and conversational context (pronouns)', () => {
  const db = baseDb();
  db.customers[0].openingBalance = 432;
  // compound: two questions in one message
  const compound = agent.chat(db, 'low stock; who owes khata?');
  assert.equal(compound.compound, true);
  assert.deepEqual(compound.skills, ['low_stock', 'khata_dues']);
  assert.match(compound.text, /Meera/);

  // context: ask about Meera, then refer to her by pronoun
  const first = agent.chat(db, 'statement of Meera');
  assert.equal(first.skill, 'customer_statement');
  assert.equal(first.context.lastCustomerId, 1);
  const second = agent.chat(db, 'uska balance batao', { context: first.context });
  assert.equal(second.skill, 'customer_statement');
  assert.match(second.text, /432/);

  // order context
  const o = createOrder(db, { items: [{ id: 1, qty: 1 }], paymentMode: 'cash' });
  const lookup = agent.chat(db, 'order ' + o.order.id);
  assert.equal(lookup.context.lastOrderId, o.order.id);
  const again = agent.chat(db, 'that order', { context: lookup.context });
  assert.equal(again.skill, 'order_lookup');
});

test('payable aging buckets by oldest purchase date', () => {
  const db = baseDb();
  const sup = manage.createSupplier(db, { name: 'Acme' }).supplier;
  const sup2 = manage.createSupplier(db, { name: 'Beta' }).supplier;
  manage.recordPurchase(db, { productId: 1, qty: 2, unitCost: 100, supplierId: sup.id, date: dstr(-100) });
  manage.recordPurchase(db, { productId: 1, qty: 1, unitCost: 100, supplierId: sup2.id, date: dstr(-5) });
  const aging = reports.getPayableAging(db);
  assert.equal(aging.rows.length, 2);
  const acme = aging.rows.find(r => r.name === 'Acme');
  assert.equal(acme.bucket, '90+');
  assert.equal(acme.payable, 200);
  const beta = aging.rows.find(r => r.name === 'Beta');
  assert.equal(beta.bucket, '0-30');
  assert.equal(aging.buckets['90+'].amount, 200);
  assert.equal(aging.totalPayable, 300);

  const skill = agent.runSkill(db, 'payable_aging', {}, {});
  assert.match(skill.text, /90\+ days: Rs\.200\.00/);
  assert.equal(agent.parseIntent(db, 'payable aging please').skill, 'payable_aging');
  assert.equal(agent.parseIntent(db, 'khata aging please').skill, 'khata_aging');
});
