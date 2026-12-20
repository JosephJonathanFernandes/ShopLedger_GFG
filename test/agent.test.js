const test = require('node:test');
const assert = require('node:assert/strict');
const agent = require('../lib/agent');
const automations = require('../lib/automations');

function baseDb() {
  return {
    products: [
      { id: 1, sku: 'A1', name: 'Rice 5kg', hsn: '1006', price: 100, stock: 1, reserved: 0, reorderLevel: 5 },
      { id: 2, sku: 'B1', name: 'Oil 1L', hsn: '1512', price: 200, stock: 50, reserved: 0, reorderLevel: 5 }
    ],
    customers: [
      { id: 1, name: 'Meera Joshi', phone: '', type: 'Retail', gstin: '', creditLimit: 1000, openingBalance: 900, totalBilled: 0, totalSettled: 0 },
      { id: 2, name: 'Anil', phone: '', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 0, totalBilled: 0, totalSettled: 0 }
    ],
    orders: [
      { id: 1001, date: '01/01/2022', customer: 'Meera Joshi', customerId: 1, paymentMode: 'khata', status: 'completed', items: [{ id: 1, sku: 'A1', name: 'Rice 5kg', hsn: '1006', price: 100, qty: 3 }], coupon: '', subtotal: 300, discount: 0, tax: 15, total: 315 },
      { id: 1002, date: '01/01/2022', customer: 'Walk-in', paymentMode: 'cash', status: 'pending', items: [{ id: 2, sku: 'B1', name: 'Oil 1L', hsn: '1512', price: 200, qty: 1 }], coupon: '', subtotal: 200, discount: 0, tax: 10, total: 210 }
    ],
    settlements: [], purchases: [], returns: [], expenses: [], auditLog: [], notifications: [],
    nextOrderId: 1003, nextSettlementId: 501, nextProductId: 3, nextCustomerId: 3,
    nextPurchaseId: 1, nextReturnId: 1, nextExpenseId: 1, nextNotificationId: 1
  };
}

test('skills registry lists read-only and mutating skills', () => {
  const names = agent.listSkills().map(s => s.name);
  assert.ok(names.includes('khata_dues'));
  assert.ok(names.includes('low_stock'));
  assert.ok(names.includes('record_expense'));
  assert.equal(agent.listSkills().find(s => s.name === 'record_expense').mutating, true);
});

test('intent parser routes common questions', () => {
  const db = baseDb();
  assert.equal(agent.parseIntent(db, 'who owes khata?').skill, 'khata_dues');
  assert.equal(agent.parseIntent(db, 'low stock please').skill, 'low_stock');
  assert.equal(agent.parseIntent(db, 'GST mismatch report').skill, 'gst_reconciliation');
  assert.equal(agent.parseIntent(db, 'what to order?').skill, 'reorder_suggestions');
  assert.equal(agent.parseIntent(db, 'top products').skill, 'top_products');
  assert.equal(agent.parseIntent(db, 'order 1001 status').skill, 'order_lookup');
  const stmt = agent.parseIntent(db, 'statement of Meera');
  assert.equal(stmt.skill, 'customer_statement');
  assert.equal(stmt.args.customerId, 1);
  const exp = agent.parseIntent(db, 'add expense 500 rent');
  assert.equal(exp.skill, 'record_expense');
  assert.equal(exp.args.amount, 500);
});

test('chat answers from live data', () => {
  const db = baseDb();
  const r = agent.chat(db, 'who owes khata?');
  assert.equal(r.ok, true);
  assert.match(r.text, /Meera/);
  assert.equal(r.data.totalDue, 900);
  const low = agent.chat(db, 'low stock');
  assert.match(low.text, /Rice/);
  const unk = agent.chat(db, 'asdfgh');
  assert.equal(unk.skill, null);
  assert.match(unk.text, /Try:/);
});

test('mutating skills require confirmation', () => {
  const db = baseDb();
  const preview = agent.runSkill(db, 'record_expense', { amount: 250, description: 'Rent' }, {});
  assert.equal(preview.needsConfirmation, true);
  assert.equal(db.expenses.length, 0);
  const done = agent.runSkill(db, 'record_expense', { amount: 250, description: 'Rent' }, { confirm: true });
  assert.equal(done.ok, true);
  assert.equal(db.expenses.length, 1);
  const chatPreview = agent.chat(db, 'expense 300 chai pani');
  assert.equal(chatPreview.needsConfirmation, true);
  assert.equal(db.expenses.length, 1);
});

test('adjust_stock skill via direct run', () => {
  const db = baseDb();
  const r = agent.runSkill(db, 'adjust_stock', { product: 'Rice', delta: 9 }, { confirm: true });
  assert.equal(r.ok, true);
  assert.equal(db.products[0].stock, 10);
});

test('automations raise low-stock, khata-limit and pending alerts, deduped', () => {
  const db = baseDb();
  const first = automations.run(db);
  const types = first.created.map(n => n.type);
  assert.ok(types.includes('low_stock'));
  assert.ok(types.includes('khata_near_limit'));
  assert.ok(types.includes('pending_orders'));
  const second = automations.run(db);
  assert.equal(second.created.length, 0);
});

test('daily closing and reorder suggestions compute', () => {
  const db = baseDb();
  const closing = agent.runSkill(db, 'daily_closing', {}, {});
  assert.equal(closing.ok, true);
  assert.ok('stockValue' in closing.data);
  const reorder = agent.runSkill(db, 'reorder_suggestions', {}, {});
  assert.ok(reorder.data.some(s => s.name.includes('Rice')));
});
