var dates = require('./dates');
var inventory = require('./inventory');

function round2(n) { return Math.round((Number(n) + 1e-9) * 100) / 100; }

exports.createProduct = function (db, data) {
  var name = String((data && data.name) || '').trim();
  if (!name) return { ok: false, error: 'Product name is required' };
  var price = Number(data.price);
  if (!(price > 0)) return { ok: false, error: 'Price must be greater than zero' };
  var sku = String(data.sku || '').trim() || ('SKU-' + db.nextProductId);
  var dup = (db.products || []).some(function (p) { return String(p.sku).toLowerCase() === sku.toLowerCase(); });
  if (dup) return { ok: false, error: 'SKU already exists: ' + sku };
  var p = {
    id: db.nextProductId++,
    sku: sku,
    name: name,
    category: data.category || 'General',
    unit: data.unit || 'unit',
    hsn: String(data.hsn || '').trim(),
    price: round2(price),
    costPrice: data.costPrice != null ? round2(Number(data.costPrice)) : null,
    stock: Math.max(0, parseInt(data.stock, 10) || 0),
    reserved: 0,
    reorderLevel: parseInt(data.reorderLevel, 10) || 10,
    gstRate: data.gstRate != null && data.gstRate !== '' ? Number(data.gstRate) : undefined
  };
  db.products.push(p);
  return { ok: true, product: p };
};

exports.updateProduct = function (db, id, data) {
  var p = inventory.find(db.products, id);
  if (!p) return { ok: false, error: 'Product not found' };
  if (data.name != null && String(data.name).trim()) p.name = String(data.name).trim();
  if (data.category != null) p.category = data.category;
  if (data.unit != null) p.unit = data.unit;
  if (data.hsn != null) p.hsn = String(data.hsn).trim();
  if (data.price != null) {
    if (!(Number(data.price) > 0)) return { ok: false, error: 'Price must be greater than zero' };
    p.price = round2(Number(data.price));
  }
  if (data.costPrice != null) p.costPrice = round2(Number(data.costPrice));
  if (data.reorderLevel != null) p.reorderLevel = parseInt(data.reorderLevel, 10) || 0;
  if (data.gstRate != null && data.gstRate !== '') p.gstRate = Number(data.gstRate);
  return { ok: true, product: p };
};

exports.recordPurchase = function (db, data) {
  var p = inventory.find(db.products, data.productId);
  if (!p) return { ok: false, error: 'Unknown product' };
  var qty = parseInt(data.qty, 10);
  if (!qty || qty < 1) return { ok: false, error: 'Purchase quantity must be at least 1' };
  var unitCost = Number(data.unitCost != null ? data.unitCost : (p.costPrice || p.price || 0));
  p.stock = Number(p.stock || 0) + qty;
  if (data.unitCost != null) p.costPrice = round2(unitCost);
  var entry = {
    id: db.nextPurchaseId++,
    date: data.date || dates.today(),
    productId: p.id, sku: p.sku, name: p.name,
    qty: qty, unitCost: round2(unitCost), total: round2(qty * unitCost),
    supplier: data.supplier || '', note: data.note || ''
  };
  db.purchases.unshift(entry);
  return { ok: true, purchase: entry, product: p };
};

exports.recordReturn = function (db, orderId, data) {
  var order = null;
  (db.orders || []).forEach(function (o) { if (String(o.id) === String(orderId)) order = o; });
  if (!order) return { ok: false, error: 'Order not found' };
  var items = (data.items && data.items.length) ? data.items : order.items;
  var amount = 0;
  items.forEach(function (it) {
    var p = inventory.find(db.products, it.id != null ? it.id : it.productId);
    if (p) p.stock = Number(p.stock || 0) + Number(it.qty || 0);
    amount += Number(it.price || (p && p.price) || 0) * Number(it.qty || 0);
  });
  var entry = {
    id: db.nextReturnId++,
    date: data.date || dates.today(),
    orderId: order.id, customer: order.customer || 'Walk-in',
    items: items,
    amount: data.amount != null ? round2(Number(data.amount)) : round2(amount),
    reason: data.reason || 'Customer return',
    mode: data.mode || order.paymentMode || 'cash'
  };
  db.returns.unshift(entry);
  return { ok: true, ret: entry };
};

exports.recordExpense = function (db, data) {
  var amt = Number(data.amount);
  if (!(amt > 0)) return { ok: false, error: 'Expense amount must be greater than zero' };
  var entry = {
    id: db.nextExpenseId++,
    date: data.date || dates.today(),
    category: data.category || 'General',
    description: String(data.description || '').trim() || 'Expense',
    amount: round2(amt),
    mode: data.mode || 'cash',
    note: data.note || ''
  };
  db.expenses.unshift(entry);
  return { ok: true, expense: entry };
};
