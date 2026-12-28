var dates = require('./dates');
var inventory = require('./inventory');
var ledger = require('./ledger');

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
    wholesalePrice: data.wholesalePrice != null && data.wholesalePrice !== '' ? round2(Number(data.wholesalePrice)) : null,
    mrp: data.mrp != null && data.mrp !== '' ? round2(Number(data.mrp)) : null,
    barcode: String(data.barcode || '').trim(),
    costPrice: data.costPrice != null ? round2(Number(data.costPrice)) : null,
    stock: Math.max(0, parseInt(data.stock, 10) || 0),
    reserved: 0,
    reorderLevel: parseInt(data.reorderLevel, 10) || 10,
    gstRate: data.gstRate != null && data.gstRate !== '' ? Number(data.gstRate) : undefined,
    expiryDate: data.expiryDate ? String(data.expiryDate).trim() : '',
    active: data.active !== false,
    favorite: data.favorite === true,
    aliases: String(data.aliases || '').trim(),
    offer: (data.offer && Number(data.offer.buy) > 0 && Number(data.offer.free) > 0)
      ? { buy: parseInt(data.offer.buy, 10), free: parseInt(data.offer.free, 10) } : null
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
    var newPrice = round2(Number(data.price));
    if (newPrice !== Number(p.price)) {
      if (!db.priceHistory) db.priceHistory = [];
      db.priceHistory.unshift({ productId: p.id, sku: p.sku, name: p.name, oldPrice: Number(p.price), newPrice: newPrice, date: dates.today() });
      if (db.priceHistory.length > 500) db.priceHistory = db.priceHistory.slice(0, 500);
    }
    p.price = newPrice;
  }
  if (data.expiryDate != null) p.expiryDate = String(data.expiryDate).trim();
  if (data.active != null) p.active = !!data.active;
  if (data.favorite != null) p.favorite = !!data.favorite;
  if (data.aliases != null) p.aliases = String(data.aliases).trim();
  if (data.offer !== undefined) {
    p.offer = (data.offer && Number(data.offer.buy) > 0 && Number(data.offer.free) > 0)
      ? { buy: parseInt(data.offer.buy, 10), free: parseInt(data.offer.free, 10) } : null;
  }
  if (data.costPrice != null) p.costPrice = round2(Number(data.costPrice));
  if (data.wholesalePrice != null && data.wholesalePrice !== '') p.wholesalePrice = round2(Number(data.wholesalePrice));
  if (data.mrp != null && data.mrp !== '') p.mrp = round2(Number(data.mrp));
  if (data.barcode != null) p.barcode = String(data.barcode).trim();
  if (data.stock != null) p.stock = Math.max(0, parseInt(data.stock, 10) || 0);
  if (data.reorderLevel != null) p.reorderLevel = parseInt(data.reorderLevel, 10) || 0;
  if (data.gstRate != null && data.gstRate !== '') p.gstRate = Number(data.gstRate);
  return { ok: true, product: p };
};

function normalizeCouponCode(code) {
  return String(code || '').trim().toUpperCase();
}

exports.createCoupon = function (db, data) {
  data = data || {};
  var code = normalizeCouponCode(data.code);
  if (!code) return { ok: false, error: 'Coupon code is required' };
  if (['percent', 'flat'].indexOf(data.type) === -1) return { ok: false, error: 'Coupon type must be percent or flat' };
  var value = Number(data.value);
  if (!(value > 0)) return { ok: false, error: 'Coupon value must be greater than zero' };
  if (!db.coupons) db.coupons = [];
  var existing = db.coupons.filter(function (c) { return normalizeCouponCode(c.code) === code; })[0];
  if (existing) return { ok: false, error: 'Coupon already exists in DB: ' + code + ' (use PUT to update)' };
  var coupon = {
    code: code,
    type: data.type,
    value: value,
    minOrder: Number(data.minOrder || 0),
    maxDiscount: data.maxDiscount ? Number(data.maxDiscount) : null,
    active: data.active !== false,
    description: String(data.description || '').trim()
  };
  db.coupons.push(coupon);
  return { ok: true, coupon: coupon };
};

exports.updateCoupon = function (db, code, data) {
  data = data || {};
  var clean = normalizeCouponCode(code);
  if (!db.coupons) db.coupons = [];
  var coupon = db.coupons.filter(function (c) { return normalizeCouponCode(c.code) === clean; })[0];
  if (!coupon) return { ok: false, error: 'DB coupon not found: ' + clean + ' (config coupons are edited in config.js)' };
  if (data.type != null) coupon.type = data.type;
  if (data.value != null) coupon.value = Number(data.value);
  if (data.minOrder != null) coupon.minOrder = Number(data.minOrder);
  if (data.maxDiscount != null) coupon.maxDiscount = data.maxDiscount === '' ? null : Number(data.maxDiscount);
  if (data.active != null) coupon.active = !!data.active;
  if (data.description != null) coupon.description = String(data.description);
  return { ok: true, coupon: coupon };
};

exports.deleteCoupon = function (db, code) {
  var clean = normalizeCouponCode(code);
  if (!db.coupons) db.coupons = [];
  var before = db.coupons.length;
  db.coupons = db.coupons.filter(function (c) { return normalizeCouponCode(c.code) !== clean; });
  if (db.coupons.length === before) return { ok: false, error: 'DB coupon not found: ' + clean };
  return { ok: true };
};

exports.importProducts = function (db, records) {
  var created = [];
  var errors = [];
  (records || []).forEach(function (r, idx) {
    var line = idx + 2;
    if (!r.name) { errors.push('Line ' + line + ': name is required'); return; }
    var price = Number(r.price);
    if (!(price > 0)) { errors.push('Line ' + line + ': price must be > 0 for ' + r.name); return; }
    var res = exports.createProduct(db, {
      name: r.name, sku: r.sku || null, category: r.category || 'General',
      hsn: r.hsn || '', unit: r.unit || 'unit', price: price,
      wholesalePrice: r.wholesaleprice || r.wholesale_price || null,
      costPrice: r.costprice || r.cost_price || null,
      barcode: r.barcode || '',
      stock: r.stock || 0, reorderLevel: r.reorderlevel || r.reorder_level || 10
    });
    if (res.ok) created.push(res.product); else errors.push('Line ' + line + ': ' + res.error);
  });
  return { created: created, errors: errors };
};

exports.importCustomers = function (db, records) {
  var created = [];
  var errors = [];
  (records || []).forEach(function (r, idx) {
    var line = idx + 2;
    if (!r.name) { errors.push('Line ' + line + ': name is required'); return; }
    var res = ledger.createCustomer(db, {
      name: r.name, phone: r.phone || '', email: r.email || '', dob: r.dob || '', type: r.type || 'Retail',
      gstin: r.gstin || '', creditLimit: r.creditlimit || r.credit_limit || 5000,
      openingBalance: r.openingbalance || r.opening_balance || 0
    });
    if (res.ok) created.push(res.customer); else errors.push('Line ' + line + ': ' + res.error);
  });
  return { created: created, errors: errors };
};

exports.recordPurchase = function (db, data) {
  var p = inventory.find(db.products, data.productId);
  if (!p) return { ok: false, error: 'Unknown product' };
  // Locked supplier rate wins when explicitly requested and still valid.
  if (data.useContractRate && data.supplierId) {
    var contractRate = exports.rateFor(db, data.supplierId, p.id);
    if (contractRate != null) data = Object.assign({}, data, { unitCost: contractRate });
  }
  var parsedQty = inventory.parseQty(p, data.qty);
  if (!parsedQty.ok) return { ok: false, error: 'Purchase quantity must be a positive ' + (inventory.isDecimalProduct(p) ? 'number' : 'whole number') };
  var qty = parsedQty.qty;
  var unitCost = Number(data.unitCost != null ? data.unitCost : (p.costPrice || p.price || 0));
  p.stock = Number(p.stock || 0) + qty;
  if (data.unitCost != null) p.costPrice = round2(unitCost);
  if (data.expiryDate) {
    var newKey = dates.comparableKey(data.expiryDate);
    var curKey = p.expiryDate ? dates.comparableKey(p.expiryDate) : '';
    if (newKey && (!curKey || newKey < curKey)) p.expiryDate = String(data.expiryDate).trim();
  }
  var supplierName = data.supplier || '';
  var supplierId = data.supplierId || null;
  if (supplierId) {
    var sup = exports.findSupplier(db, supplierId);
    if (sup) supplierName = sup.name;
  }
  var entry = {
    id: db.nextPurchaseId++,
    date: data.date || dates.today(),
    ts: new Date().toISOString(),
    productId: p.id, sku: p.sku, name: p.name,
    qty: qty, unitCost: round2(unitCost), total: round2(qty * unitCost),
    supplier: supplierName, supplierId: supplierId, note: data.note || ''
  };
  db.purchases.unshift(entry);
  return { ok: true, purchase: entry, product: p };
};

// ---- Reorder suggestions (shared by agent skill + purchase orders) ----
exports.suggestReorders = function (db) {
  var sold = {};
  (db.orders || []).forEach(function (o) {
    if (o.status === 'cancelled') return;
    (o.items || []).forEach(function (i) { sold[i.id] = (sold[i.id] || 0) + Number(i.qty || 0); });
  });
  return (db.products || []).map(function (p) {
    var sellable = inventory.getSellableStock(p);
    var reorder = p.reorderLevel || 10;
    var velocity = sold[p.id] || 0;
    var suggested = Math.max(0, (reorder * 2) - sellable);
    if (velocity > 0 && sellable < reorder) suggested = Math.max(suggested, velocity);
    return {
      id: p.id, sku: p.sku, name: p.name, sellable: sellable, reorderLevel: reorder,
      unitsSold: velocity, suggestedQty: Math.ceil(suggested),
      unitCost: p.costPrice != null ? Number(p.costPrice) : null
    };
  }).filter(function (s) { return s.suggestedQty > 0; }).sort(function (a, b) { return b.suggestedQty - a.suggestedQty; });
};

// ---- Purchase orders ----
exports.createPurchaseOrder = function (db, data) {
  data = data || {};
  if (!db.purchaseOrders) db.purchaseOrders = [];
  var supplierName = data.supplierName || '';
  var supplierId = data.supplierId || null;
  if (supplierId) {
    var sup = exports.findSupplier(db, supplierId);
    if (!sup) return { ok: false, error: 'Supplier not found: ' + supplierId };
    supplierName = sup.name;
  }
  var rawLines = data.lines || [];
  if (!rawLines.length) return { ok: false, error: 'Purchase order needs at least one line' };
  var lines = [];
  for (var i = 0; i < rawLines.length; i++) {
    var p = inventory.find(db.products, rawLines[i].productId != null ? rawLines[i].productId : rawLines[i].id);
    if (!p) return { ok: false, error: 'Unknown product in PO line ' + (i + 1) };
    var parsed = inventory.parseQty(p, rawLines[i].qty);
    if (!parsed.ok) return { ok: false, error: 'Invalid qty for ' + p.name };
    var unitCost = rawLines[i].unitCost != null ? round2(Number(rawLines[i].unitCost)) : (p.costPrice != null ? Number(p.costPrice) : 0);
    lines.push({ productId: p.id, sku: p.sku, name: p.name, qty: parsed.qty, unitCost: unitCost, amount: round2(parsed.qty * unitCost) });
  }
  // merge duplicate products
  var merged = [];
  lines.forEach(function (l) {
    var found = null;
    merged.forEach(function (m) { if (m.productId === l.productId) found = m; });
    if (found) { found.qty = Math.round((found.qty + l.qty) * 1000) / 1000; found.amount = round2(found.qty * found.unitCost); }
    else merged.push(l);
  });
  var po = {
    id: db.nextPurchaseOrderId++,
    date: dates.today(), ts: new Date().toISOString(),
    supplierId: supplierId, supplierName: supplierName,
    lines: merged,
    total: round2(merged.reduce(function (s, l) { return s + l.amount; }, 0)),
    status: 'draft',
    note: data.note || ''
  };
  db.purchaseOrders.unshift(po);
  return { ok: true, purchaseOrder: po };
};

exports.createPoFromSuggestions = function (db, data) {
  var suggestions = exports.suggestReorders(db);
  if (!suggestions.length) return { ok: false, error: 'Nothing to order — no reorder suggestions right now' };
  return exports.createPurchaseOrder(db, {
    supplierId: (data || {}).supplierId || null,
    supplierName: (data || {}).supplierName || '',
    lines: suggestions.map(function (s) { return { productId: s.id, qty: s.suggestedQty, unitCost: s.unitCost }; }),
    note: 'Generated from reorder suggestions'
  });
};

function findPo(db, id) {
  var found = null;
  (db.purchaseOrders || []).forEach(function (po) { if (String(po.id) === String(id)) found = po; });
  return found;
}
exports.findPurchaseOrder = findPo;

exports.setPurchaseOrderStatus = function (db, id, status) {
  var po = findPo(db, id);
  if (!po) return { ok: false, error: 'Purchase order not found' };
  var allowed = { draft: ['ordered', 'cancelled'], ordered: ['cancelled'], received: [], cancelled: [] };
  if ((allowed[po.status] || []).indexOf(status) === -1) {
    return { ok: false, error: 'Cannot move PO #' + po.id + ' from ' + po.status + ' to ' + status };
  }
  po.status = status;
  return { ok: true, purchaseOrder: po };
};

exports.receivePurchaseOrder = function (db, id) {
  var po = findPo(db, id);
  if (!po) return { ok: false, error: 'Purchase order not found' };
  if (po.status !== 'draft' && po.status !== 'ordered') {
    return { ok: false, error: 'PO #' + po.id + ' is ' + po.status + ' and cannot be received' };
  }
  // validate all lines before mutating stock/payables
  for (var i = 0; i < po.lines.length; i++) {
    var p = inventory.find(db.products, po.lines[i].productId);
    if (!p) return { ok: false, error: 'Unknown product in PO #' + po.id + ': ' + po.lines[i].productId };
    if (!inventory.parseQty(p, po.lines[i].qty).ok) return { ok: false, error: 'Invalid qty for ' + po.lines[i].name };
  }
  var purchases = [];
  po.lines.forEach(function (line) {
    var r = exports.recordPurchase(db, {
      productId: line.productId, qty: line.qty, unitCost: line.unitCost,
      supplierId: po.supplierId, supplier: po.supplierName,
      note: 'Received via PO #' + po.id
    });
    if (r.ok) purchases.push(r.purchase);
  });
  po.status = 'received';
  po.receivedAt = new Date().toISOString();
  po.purchaseIds = purchases.map(function (x) { return x.id; });
  // Restock alert into the notifications feed (best-effort; never fails the receive).
  try {
    if (!db.notifications) db.notifications = [];
    var unitsIn = Math.round(po.lines.reduce(function (s, l) { return s + Number(l.qty || 0); }, 0) * 1000) / 1000;
    db.notifications.unshift({
      id: db.nextNotificationId++,
      key: 'restock_received:' + po.id,
      type: 'restock_received', ref: String(po.id),
      title: 'Stock received: PO #' + po.id,
      detail: purchases.length + ' purchase(s) booked, ' + unitsIn + ' unit(s) inward',
      severity: 'medium',
      date: dates.today(), ts: new Date().toISOString(), read: false
    });
  } catch (e) {}
  return { ok: true, purchaseOrder: po, purchases: purchases };
};

// ---- Purchase rate contracts (locked supplier rates) ----
exports.setRateContract = function (db, data) {
  data = data || {};
  var supplier = exports.findSupplier(db, data.supplierId);
  if (!supplier) return { ok: false, error: 'Supplier not found' };
  var product = inventory.find(db.products, data.productId);
  if (!product) return { ok: false, error: 'Product not found' };
  var rate = Math.round(Number(data.rate || 0) * 100) / 100;
  if (!(rate > 0)) return { ok: false, error: 'Rate must be greater than zero' };
  if (!db.rateContracts) db.rateContracts = [];
  var existing = null;
  db.rateContracts.forEach(function (c) {
    if (String(c.supplierId) === String(supplier.id) && String(c.productId) === String(product.id)) existing = c;
  });
  if (existing) {
    existing.rate = rate;
    if (data.validUntil != null) existing.validUntil = String(data.validUntil);
    return { ok: true, contract: existing, updated: true };
  }
  var contract = {
    id: db.nextRateContractId++,
    supplierId: supplier.id, supplierName: supplier.name,
    productId: product.id, sku: product.sku, name: product.name,
    rate: rate, validUntil: String(data.validUntil || ''),
    createdAt: new Date().toISOString()
  };
  db.rateContracts.unshift(contract);
  return { ok: true, contract: contract, updated: false };
};

exports.rateFor = function (db, supplierId, productId) {
  var found = null;
  (db.rateContracts || []).forEach(function (c) {
    if (String(c.supplierId) === String(supplierId) && String(c.productId) === String(productId)) found = c;
  });
  if (!found) return null;
  if (found.validUntil) {
    var validKey = dates.comparableKey(found.validUntil);
    if (validKey && validKey < dates.comparableKey(dates.today())) return null; // expired
  }
  return found.rate;
};

exports.listRateContracts = function (db) {
  return (db.rateContracts || []).slice().sort(function (a, b) { return b.id - a.id; });
};

// ---- Payment plans (installments for big Khata bills) ----
exports.createPaymentPlan = function (db, data) {
  data = data || {};
  var customer = ledger.findCustomer(db, data.customerId);
  if (!customer) return { ok: false, error: 'Customer not found' };
  var total = Math.round(Number(data.total || 0) * 100) / 100;
  if (!(total > 0)) return { ok: false, error: 'Plan total must be greater than zero' };
  var count = parseInt(data.installments, 10);
  if (!count || count < 2 || count > 24) return { ok: false, error: 'Installments must be between 2 and 24' };
  var start = data.nextDue ? dates.normalizeDateKey(data.nextDue) : dates.today();
  if (!dates.comparableKey(start)) return { ok: false, error: 'Invalid next due date: ' + start };
  var intervalDays = parseInt(data.intervalDays, 10);
  if (!intervalDays || intervalDays < 1) intervalDays = 30;
  var base = Math.floor(total / count * 100) / 100;
  var installments = [];
  var allocated = 0;
  for (var i = 0; i < count; i++) {
    var amt = i === count - 1 ? Math.round((total - allocated) * 100) / 100 : base;
    allocated = Math.round((allocated + amt) * 100) / 100;
    var parts = start.split('/');
    var due = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]) + i * intervalDays);
    var dueStr = dates.pad2(due.getDate()) + '/' + dates.pad2(due.getMonth() + 1) + '/' + due.getFullYear();
    installments.push({ n: i + 1, dueDate: dueStr, amount: amt, status: 'pending', paidAt: '' });
  }
  if (!db.paymentPlans) db.paymentPlans = [];
  var plan = {
    id: db.nextPaymentPlanId++,
    customerId: customer.id, customerName: customer.name,
    total: total, installments: installments,
    status: 'active', createdAt: new Date().toISOString(),
    note: String(data.note || '').trim()
  };
  db.paymentPlans.unshift(plan);
  return { ok: true, plan: plan };
};

function findPlan(db, id) {
  var found = null;
  (db.paymentPlans || []).forEach(function (p) { if (String(p.id) === String(id)) found = p; });
  return found;
}
exports.findPaymentPlan = findPlan;

exports.planSummary = function (plan) {
  var paid = plan.installments.filter(function (i) { return i.status === 'paid'; });
  var paidAmt = Math.round(paid.reduce(function (s, i) { return s + Number(i.amount || 0); }, 0) * 100) / 100;
  var next = plan.installments.filter(function (i) { return i.status !== 'paid'; })[0] || null;
  return {
    paidCount: paid.length, totalCount: plan.installments.length,
    paidAmount: paidAmt, balance: Math.round((Number(plan.total || 0) - paidAmt) * 100) / 100,
    nextDue: next
  };
};

exports.listPaymentPlans = function (db) {
  return (db.paymentPlans || []).map(function (p) {
    return Object.assign({}, p, { summary: exports.planSummary(p) });
  });
};

exports.payInstallment = function (db, planId, data) {
  data = data || {};
  var plan = findPlan(db, planId);
  if (!plan) return { ok: false, error: 'Payment plan not found' };
  if (plan.status !== 'active') return { ok: false, error: 'Plan is ' + plan.status };
  var target = plan.installments.filter(function (i) { return i.status !== 'paid'; })[0];
  if (!target) return { ok: false, error: 'All installments are already paid' };
  target.status = 'paid';
  target.paidAt = dates.today();
  target.paidVia = data.mode || 'cash';
  var summary = exports.planSummary(plan);
  if (!summary.nextDue) plan.status = 'completed';
  return { ok: true, plan: plan, summary: summary, installment: target };
};

// ---- Suppliers & payables ----
exports.findSupplier = function (db, id) {
  if (id == null) return null;
  var hits = (db.suppliers || []).filter(function (s) { return String(s.id) === String(id); });
  return hits.length ? hits[0] : null;
};

exports.createSupplier = function (db, data) {
  data = data || {};
  var name = String(data.name || '').trim();
  if (!name) return { ok: false, error: 'Supplier name is required' };
  if (!db.suppliers) db.suppliers = [];
  var s = {
    id: db.nextSupplierId++,
    name: name,
    phone: String(data.phone || '').trim(),
    email: String(data.email || '').trim(),
    gstin: String(data.gstin || '').trim(),
    address: String(data.address || '').trim(),
    note: String(data.note || '').trim()
  };
  db.suppliers.push(s);
  return { ok: true, supplier: s };
};

exports.listSuppliers = function (db) {
  function totalsFor(sup) {
    var purchases = (db.purchases || []).filter(function (p) {
      return String(p.supplierId) === String(sup.id) || (!p.supplierId && p.supplier === sup.name);
    });
    var purchased = round2(purchases.reduce(function (sum, p) { return sum + Number(p.total || 0); }, 0));
    var returned = round2((db.purchaseReturns || []).filter(function (r) {
      return String(r.supplierId) === String(sup.id);
    }).reduce(function (sum, r) { return sum + Number(r.amount || 0); }, 0));
    var payments = (db.supplierPayments || []).filter(function (p) { return String(p.supplierId) === String(sup.id); });
    var paid = round2(payments.reduce(function (sum, p) { return sum + Number(p.amount || 0); }, 0));
    return { purchasesTotal: purchased, purchasesReturned: returned, paymentsTotal: paid, payable: round2(purchased - returned - paid), purchaseCount: purchases.length };
  }
  var list = (db.suppliers || []).map(function (s) {
    var t = totalsFor(s);
    return {
      id: s.id, name: s.name, phone: s.phone, email: s.email || '', gstin: s.gstin, address: s.address,
      purchasesTotal: t.purchasesTotal, purchasesReturned: t.purchasesReturned, paymentsTotal: t.paymentsTotal,
      payable: t.payable, purchaseCount: t.purchaseCount
    };
  });
  // Legacy free-text suppliers (purchases with a name but no supplier record)
  var known = {};
  (db.suppliers || []).forEach(function (s) { known[s.name] = true; });
  var legacy = {};
  (db.purchases || []).forEach(function (p) {
    if (!p.supplierId && p.supplier && !known[p.supplier]) {
      legacy[p.supplier] = round2((legacy[p.supplier] || 0) + Number(p.total || 0));
    }
  });
  Object.keys(legacy).forEach(function (name) {
    list.push({ id: null, name: name, phone: '', gstin: '', address: '', purchasesTotal: legacy[name], paymentsTotal: 0, payable: legacy[name], purchaseCount: null, legacy: true });
  });
  return list;
};

exports.recordSupplierPayment = function (db, supplierId, data) {
  data = data || {};
  var sup = exports.findSupplier(db, supplierId);
  if (!sup) return { ok: false, error: 'Supplier not found' };
  var idemMapKey = data.idempotencyKey ? 'suppay:' + String(data.idempotencyKey) : '';
  if (idemMapKey && db.idempotencyKeys && db.idempotencyKeys[idemMapKey]) {
    var existingPay = null;
    (db.supplierPayments || []).forEach(function (p) { if (p.id === db.idempotencyKeys[idemMapKey]) existingPay = p; });
    if (existingPay) return { ok: true, payment: existingPay, idempotent: true };
  }
  var amount = Number(data.amount);
  if (!(amount > 0)) return { ok: false, error: 'Payment amount must be greater than zero' };
  if (!db.supplierPayments) db.supplierPayments = [];
  var entry = {
    id: db.nextSupplierPaymentId++,
    supplierId: sup.id, supplierName: sup.name,
    date: data.date || dates.today(), ts: new Date().toISOString(),
    amount: round2(amount), mode: data.mode || 'cash', note: data.note || ''
  };
  db.supplierPayments.unshift(entry);
  if (idemMapKey) {
    if (!db.idempotencyKeys) db.idempotencyKeys = {};
    db.idempotencyKeys[idemMapKey] = entry.id;
  }
  return { ok: true, payment: entry };
};

exports.supplierStatement = function (db, id) {
  var sup = exports.findSupplier(db, id);
  if (!sup) return null;
  var purchases = (db.purchases || []).filter(function (p) {
    return String(p.supplierId) === String(sup.id) || (!p.supplierId && p.supplier === sup.name);
  });
  var payments = (db.supplierPayments || []).filter(function (p) { return String(p.supplierId) === String(sup.id); });
  var returns = (db.purchaseReturns || []).filter(function (r) { return String(r.supplierId) === String(sup.id); });
  var purchased = round2(purchases.reduce(function (s, p) { return s + Number(p.total || 0); }, 0));
  var returned = round2(returns.reduce(function (s, r) { return s + Number(r.amount || 0); }, 0));
  var paid = round2(payments.reduce(function (s, p) { return s + Number(p.amount || 0); }, 0));
  var entry = exports.listSuppliers(db).filter(function (s) { return String(s.id) === String(sup.id); })[0];
  return {
    supplier: entry || { id: sup.id, name: sup.name, phone: sup.phone, gstin: sup.gstin },
    purchases: purchases, payments: payments, purchaseReturns: returns,
    purchasesTotal: purchased, returnsTotal: returned, paymentsTotal: paid,
    balance: round2(purchased - returned - paid)
  };
};

// ---- Purchase returns (stock back to supplier, payable reduced) ----
exports.recordPurchaseReturn = function (db, data) {
  data = data || {};
  var purchase = null;
  (db.purchases || []).forEach(function (p) { if (String(p.id) === String(data.purchaseId)) purchase = p; });
  if (!purchase) return { ok: false, error: 'Purchase not found: ' + data.purchaseId };
  var product = inventory.find(db.products, purchase.productId);
  if (!product) return { ok: false, error: 'Product not found for purchase #' + purchase.id };
  var parsedReturnQty = inventory.parseQty(product, data.qty);
  if (!parsedReturnQty.ok) return { ok: false, error: 'Return quantity must be a positive number' };
  var qty = parsedReturnQty.qty;
  var alreadyReturned = Number(purchase.returnedQty || 0);
  if (qty > Number(purchase.qty || 0) - alreadyReturned) {
    return { ok: false, error: 'Return qty exceeds unreturned purchase qty (' + (Number(purchase.qty || 0) - alreadyReturned) + ' available)' };
  }
  if (Number(product.stock || 0) < qty) {
    return { ok: false, error: 'Stock on hand (' + product.stock + ') is less than return qty for ' + product.name };
  }
  product.stock = Number(product.stock || 0) - qty;
  purchase.returnedQty = alreadyReturned + qty;
  if (!db.purchaseReturns) db.purchaseReturns = [];
  var entry = {
    id: db.nextPurchaseReturnId++,
    date: data.date || dates.today(),
    ts: new Date().toISOString(),
    purchaseId: purchase.id,
    productId: product.id, sku: product.sku, name: product.name,
    supplierId: purchase.supplierId || null,
    supplierName: purchase.supplier || '',
    qty: qty, unitCost: Number(purchase.unitCost || 0),
    amount: round2(qty * Number(purchase.unitCost || 0)),
    reason: data.reason || 'Returned to supplier'
  };
  db.purchaseReturns.unshift(entry);
  return { ok: true, purchaseReturn: entry, product: product };
};

// ---- Stock take (physical verification, absolute counts) ----
exports.stockTake = function (db, items) {
  if (!items || !items.length) return { ok: false, error: 'items array is required' };
  // validate everything before mutating anything
  var prepared = [];
  for (var i = 0; i < items.length; i++) {
    var p = inventory.find(db.products, items[i].id != null ? items[i].id : items[i].productId);
    if (!p) return { ok: false, error: 'Unknown product ID ' + (items[i].id != null ? items[i].id : items[i].productId) };
    var rawPhysical = Number(items[i].physical != null ? items[i].physical : items[i].qty);
    if (!isFinite(rawPhysical) || rawPhysical < 0) return { ok: false, error: 'Physical count must be >= 0 for ' + p.name };
    if (!inventory.isDecimalProduct(p) && !Number.isInteger(rawPhysical)) {
      return { ok: false, error: 'Physical count must be a whole number for ' + p.name };
    }
    var physical = Math.round(rawPhysical * 1000) / 1000;
    prepared.push({ product: p, physical: physical });
  }
  var lines = prepared.map(function (r) {
    var system = Number(r.product.stock || 0);
    var variance = r.physical - system;
    r.product.stock = r.physical;
    return { productId: r.product.id, sku: r.product.sku, name: r.product.name, system: system, physical: r.physical, variance: variance };
  });
  if (!db.stockTakes) db.stockTakes = [];
  var entry = {
    id: db.nextStockTakeId++,
    date: dates.today(), ts: new Date().toISOString(),
    items: lines,
    totalVarianceUnits: lines.reduce(function (s, l) { return s + l.variance; }, 0),
    mismatched: lines.filter(function (l) { return l.variance !== 0; }).length
  };
  db.stockTakes.unshift(entry);
  return { ok: true, stockTake: entry };
};

// ---- Wastage / damage register ----
// Reserve/release sellable units (wholesale holds). delta>0 reserves, <0 releases.
exports.adjustReserve = function (db, id, delta) {
  var p = inventory.find(db.products, id);
  if (!p) return { ok: false, error: 'Product not found' };
  var d = Number(delta || 0);
  if (!isFinite(d) || d === 0) return { ok: false, error: 'qty delta must be non-zero' };
  var next = Math.round((Number(p.reserved || 0) + d) * 1000) / 1000;
  if (next > Number(p.stock || 0)) {
    return { ok: false, error: 'Cannot reserve more than stock on hand for ' + p.name };
  }
  p.reserved = Math.max(0, next);
  return { ok: true, product: p, sellable: inventory.getSellableStock(p) };
};

exports.recordWastage = function (db, data) {
  data = data || {};
  var p = inventory.find(db.products, data.productId != null ? data.productId : data.id);
  if (!p) return { ok: false, error: 'Unknown product' };
  var parsed = inventory.parseQty(p, data.qty);
  if (!parsed.ok) return { ok: false, error: 'Wastage qty must be a positive number' };
  if (Number(p.stock || 0) < parsed.qty) {
    return { ok: false, error: 'Stock on hand (' + p.stock + ') is less than wastage qty for ' + p.name };
  }
  p.stock = Math.round((Number(p.stock || 0) - parsed.qty) * 1000) / 1000;
  if (!db.wastage) db.wastage = [];
  var unitCost = p.costPrice != null ? Number(p.costPrice) : 0;
  var entry = {
    id: db.nextWastageId++,
    date: data.date || dates.today(), ts: new Date().toISOString(),
    productId: p.id, sku: p.sku, name: p.name,
    qty: parsed.qty, unitCost: unitCost,
    value: round2(parsed.qty * unitCost),
    reason: String(data.reason || 'Damaged/Expired').trim()
  };
  db.wastage.unshift(entry);
  return { ok: true, wastage: entry, product: p };
};

// ---- Held bills (parked carts) ----
exports.createHeldBill = function (db, data) {
  data = data || {};
  if (!data.items || !data.items.length) return { ok: false, error: 'Cannot hold an empty bill' };
  if (!db.heldBills) db.heldBills = [];
  var bill = {
    id: db.nextHeldBillId++,
    createdAt: new Date().toISOString(),
    date: dates.today(),
    customer: data.customer || 'Walk-in',
    customerId: data.customerId || null,
    paymentMode: data.paymentMode || 'cash',
    coupon: data.coupon || '',
    notes: data.notes || '',
    items: data.items
  };
  db.heldBills.unshift(bill);
  return { ok: true, heldBill: bill };
};

exports.deleteHeldBill = function (db, id) {
  if (!db.heldBills) db.heldBills = [];
  var before = db.heldBills.length;
  db.heldBills = db.heldBills.filter(function (b) { return String(b.id) !== String(id); });
  if (db.heldBills.length === before) return { ok: false, error: 'Held bill not found' };
  return { ok: true };
};

// Cash portion of an order: split payments win, else legacy paymentMode.
exports.cashPortion = function (order) {
  if (!order) return 0;
  if (Array.isArray(order.payments) && order.payments.length) {
    return round2(order.payments.reduce(function (s, p) {
      return p.mode === 'cash' ? s + Number(p.amount || 0) : s;
    }, 0));
  }
  return order.paymentMode === 'cash' ? Number(order.total || 0) : 0;
};

// Move completed/cancelled orders older than `before` into db.archivedOrders.
exports.archiveOrders = function (db, before) {
  var beforeKey = dates.comparableKey(before);
  if (!beforeKey) return { ok: false, error: 'before date required (YYYY-MM-DD or DD/MM/YYYY)' };
  if (!db.archivedOrders) db.archivedOrders = [];
  var keep = [];
  var moved = 0;
  (db.orders || []).forEach(function (o) {
    var archivable = (o.status || 'completed') !== 'pending';
    if (archivable && dates.comparableKey(o.date) < beforeKey) {
      o.archivedAt = new Date().toISOString();
      db.archivedOrders.push(o);
      moved++;
    } else {
      keep.push(o);
    }
  });
  db.orders = keep;
  return { ok: true, archived: moved, remaining: keep.length };
};

// ---- Staff shifts / cash drawer ----
exports.currentShift = function (db) {
  var open = (db.shifts || []).filter(function (s) { return s.status === 'open'; });
  return open.length ? open[open.length - 1] : null;
};

exports.openShift = function (db, data) {
  data = data || {};
  if (exports.currentShift(db)) return { ok: false, error: 'A shift is already open' };
  if (!db.shifts) db.shifts = [];
  var shift = {
    id: db.nextShiftId++,
    cashier: String(data.cashier || 'Cashier').trim() || 'Cashier',
    openingCash: round2(Number(data.openingCash || 0)),
    openedAt: new Date().toISOString(),
    status: 'open'
  };
  db.shifts.push(shift);
  return { ok: true, shift: shift };
};

exports.closeShift = function (db, data) {
  data = data || {};
  var shift = exports.currentShift(db);
  if (!shift) return { ok: false, error: 'No open shift' };
  var since = shift.openedAt;
  var cashSales = (db.orders || []).filter(function (o) {
    return o.createdAt && o.createdAt >= since && o.status !== 'cancelled';
  }).reduce(function (s, o) { return s + exports.cashPortion(o); }, 0);
  var cashExpenses = (db.expenses || []).filter(function (e) {
    return e.ts && e.ts >= since && (e.mode || 'cash') === 'cash';
  }).reduce(function (s, e) { return s + Number(e.amount || 0); }, 0);
  var expected = round2(Number(shift.openingCash || 0) + cashSales - cashExpenses);
  shift.cashSales = round2(cashSales);
  shift.cashExpenses = round2(cashExpenses);
  shift.expectedCash = expected;
  shift.countedCash = data.countedCash != null ? round2(Number(data.countedCash)) : null;
  shift.variance = shift.countedCash != null ? round2(shift.countedCash - expected) : null;
  shift.closedAt = new Date().toISOString();
  shift.status = 'closed';
  return { ok: true, shift: shift };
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
  // Credit the customer back if the original order was billed to Khata.
  if (order.paymentMode === 'khata' && order.customerId) {
    ledger.reverseOrderDebit(db, order.customerId, entry.amount);
  }
  return { ok: true, ret: entry };
};

exports.recordExpense = function (db, data) {
  var amt = Number(data.amount);
  if (!(amt > 0)) return { ok: false, error: 'Expense amount must be greater than zero' };
  var entry = {
    id: db.nextExpenseId++,
    ts: new Date().toISOString(),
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
