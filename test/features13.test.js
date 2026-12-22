const fs = require('fs');
const os = require('os');
const path = require('path');
// Point the store at a throwaway DB BEFORE requiring it (env is read at load).
const TMP_DB = path.join(os.tmpdir(), 'sl-store-cache-' + process.pid + '.json');
process.env.SHOPLEDGER_DB = TMP_DB;

const test = require('node:test');
const assert = require('node:assert/strict');
const words = require('../lib/words');
const store = require('../lib/store');
const ledger = require('../lib/ledger');
const invoice = require('../lib/invoice');

test('amount in words uses the Indian system', () => {
  assert.equal(words.inWords(0), 'Zero Rupees Only');
  assert.equal(words.inWords(5), 'Five Rupees Only');
  assert.equal(words.inWords(1232), 'One Thousand Two Hundred Thirty Two Rupees Only');
  assert.equal(words.inWords(100000), 'One Lakh Rupees Only');
  assert.equal(words.inWords(12345678), 'One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Rupees Only');
  assert.equal(words.inWords(100.5), 'One Hundred Rupees and Fifty Paise Only');
  assert.equal(words.inWords(1050), 'One Thousand Fifty Rupees Only');
});

test('invoice shows amount in words matching the total', () => {
  const order = { id: 31, date: '01/01/2022', customer: 'X', paymentMode: 'cash', status: 'completed', items: [{ name: 'Rice', sku: 'A1', hsn: '1006', price: 1000, qty: 1 }], coupon: '', subtotal: 1000, discount: 0, tax: 50, total: 1050 };
  const html = invoice.render(order);
  assert.match(html, /Amount in words/);
  assert.match(html, /One Thousand Fifty Rupees Only/);
});

test('store cache: unwritten mutations do not leak, external writes are seen', () => {
  try {
    const db = store.read(); // seeds from lib/seed.js into TMP_DB
    assert.ok(db.products.length > 0);
    const productsBefore = db.products.length;
    db.products.push({ id: 99999, name: 'Phantom (never written)' });
    const reread = store.read();
    assert.equal(reread.products.length, productsBefore);
    assert.ok(!reread.products.some(p => p.id === 99999));

    // external change (different size) is picked up
    const external = JSON.parse(fs.readFileSync(TMP_DB, 'utf8'));
    external.products.push({ id: 88888, name: 'External', sku: 'EXT', price: 1, stock: 1 });
    external.orders = external.orders || [];
    fs.writeFileSync(TMP_DB, JSON.stringify(external) + '\n\n');
    const after = store.read();
    assert.ok(after.products.some(p => p.id === 88888));
  } finally {
    try { fs.unlinkSync(TMP_DB); } catch (e) {}
    try { fs.unlinkSync(TMP_DB + '.tmp.json'); } catch (e) {}
  }
});

test('customer statement HTML carries a correct running balance', () => {
  const db = {
    customers: [{ id: 1, name: 'Meera', phone: '98230', type: 'Retail', gstin: '', creditLimit: 5000, openingBalance: 100, totalBilled: 200, totalSettled: 50 }],
    orders: [{ id: 5, date: '03/01/2022', customerId: 1, paymentMode: 'khata', status: 'completed', items: [], total: 200, coupon: '' }],
    settlements: [{ id: 9, customerId: 1, customerName: 'Meera', date: '05/01/2022', amount: 50, mode: 'cash', note: 'part' }]
  };
  const stmt = ledger.getStatement(db, 1);
  // balance = opening 100 + billed 200 - settled 50 = 250
  assert.equal(stmt.customer.balance, 250);
  const html = ledger.renderStatementHtml(stmt);
  assert.match(html, /Khata Statement/);
  assert.match(html, /Opening balance/);
  assert.match(html, /Rs\.250\.00/);
  // running balance after the order line: 100 + 200 = 300, then after settlement 250
  assert.match(html, /Rs\.300\.00/);
});
