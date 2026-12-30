var dates = require('./dates');
var inventory = require('./inventory');

function round2(n) { return Math.round((Number(n) + 1e-9) * 100) / 100; }

function findById(list, id) {
  if (id == null) return null;
  var hits = (list || []).filter(function (x) { return String(x.id) === String(id); });
  return hits.length ? hits[0] : null;
}

// ---------------------------------------------------------------- salesmen
exports.createSalesman = function (db, data) {
  data = data || {};
  var name = String(data.name || '').trim();
  if (!name) return { ok: false, error: 'Salesman name is required' };
  if (!db.salesmen) db.salesmen = [];
  var dup = db.salesmen.some(function (s) { return s.name.toLowerCase() === name.toLowerCase(); });
  if (dup) return { ok: false, error: 'Salesman already exists: ' + name };
  var s = {
    id: db.nextSalesmanId++,
    name: name,
    phone: String(data.phone || '').trim(),
    email: String(data.email || '').trim(),
    area: String(data.area || '').trim(),
    active: data.active !== false
  };
  db.salesmen.push(s);
  return { ok: true, salesman: s };
};

exports.updateSalesman = function (db, id, data) {
  data = data || {};
  var s = findById(db.salesmen, id);
  if (!s) return { ok: false, error: 'Salesman not found' };
  if (data.name != null && String(data.name).trim()) s.name = String(data.name).trim();
  if (data.phone != null) s.phone = String(data.phone).trim();
  if (data.email != null) s.email = String(data.email).trim();
  if (data.area != null) s.area = String(data.area).trim();
  if (data.active != null) s.active = !!data.active;
  return { ok: true, salesman: s };
};

exports.listSalesmen = function (db) {
  return (db.salesmen || []).map(function (s) {
    var orders = (db.orders || []).filter(function (o) { return String(o.salesmanId) === String(s.id) && o.status !== 'cancelled'; });
    return {
      id: s.id, name: s.name, phone: s.phone, email: s.email, area: s.area, active: s.active !== false,
      orderCount: orders.length,
      totalBilled: round2(orders.reduce(function (sum, o) { return sum + Number(o.total || 0); }, 0))
    };
  });
};

// ---------------------------------------------------------------- batches
exports.createBatch = function (db, data) {
  data = data || {};
  var product = inventory.find(db.products, data.productId);
  if (!product) return { ok: false, error: 'Product not found' };
  var parsed = inventory.parseQty(product, data.qty);
  if (!parsed.ok) return { ok: false, error: 'Batch quantity must be a positive number' };
  var batchNo = String(data.batchNo || '').trim() || ('B' + (db.nextBatchId || 1));
  if (!db.batches) db.batches = [];
  var dup = db.batches.some(function (b) { return String(b.productId) === String(product.id) && String(b.batchNo) === batchNo; });
  if (dup) return { ok: false, error: 'Batch already exists for this product: ' + batchNo };
  var expiry = String(data.expiryDate || '').trim();
  if (expiry && !dates.comparableKey(expiry)) return { ok: false, error: 'Invalid expiry date: ' + expiry };
  var unitCost = data.unitCost != null ? round2(Number(data.unitCost)) : (product.costPrice != null ? Number(product.costPrice) : 0);
  var batch = {
    id: db.nextBatchId++,
    productId: product.id, sku: product.sku, name: product.name,
    batchNo: batchNo,
    qty: parsed.qty,
    unitCost: unitCost,
    mfgDate: String(data.mfgDate || '').trim(),
    expiryDate: expiry,
    supplierName: String(data.supplierName || (data.supplierId ? ((db.suppliers || []).filter(function (s) { return String(s.id) === String(data.supplierId); })[0] || {}).name || '' : '')).trim(),
    supplierId: data.supplierId || null,
    createdAt: new Date().toISOString()
  };
  db.batches.unshift(batch);
  return { ok: true, batch: batch };
};

exports.listBatches = function (db, productId) {
  var list = db.batches || [];
  if (productId != null) list = list.filter(function (b) { return String(b.productId) === String(productId); });
  return list.map(function (b) {
    return Object.assign({}, b, { daysToExpiry: b.expiryDate ? -Math.round(dates.daysBetween(b.expiryDate)) : null });
  });
};

exports.expiringBatches = function (db, withinDays) {
  var limit = withinDays == null ? 30 : Number(withinDays);
  return exports.listBatches(db).filter(function (b) {
    return b.daysToExpiry != null && b.daysToExpiry <= limit;
  }).sort(function (a, b) { return a.daysToExpiry - b.daysToExpiry; });
};

// FEFO pick: earliest-expiring batch with stock for a product (null if none tracked).
exports.pickBatchFor = function (db, productId, qty) {
  var candidates = (db.batches || []).filter(function (b) {
    return String(b.productId) === String(productId) && Number(b.qty || 0) >= Number(qty || 0);
  });
  if (!candidates.length) return null;
  candidates.sort(function (a, b) {
    var ka = a.expiryDate ? dates.comparableKey(a.expiryDate) : '9999-99-99';
    var kb = b.expiryDate ? dates.comparableKey(b.expiryDate) : '9999-99-99';
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  return candidates[0];
};

// Deduct sold quantities from batches (FEFO), best-effort: batches are a
// tracking ledger, product stock remains the source of truth for availability.
exports.consumeForOrder = function (db, items) {
  var touched = [];
  (items || []).forEach(function (it) {
    var remaining = Number(it.qty || 0);
    var batches = (db.batches || [])
      .filter(function (b) { return String(b.productId) === String(it.id) && Number(b.qty || 0) > 0; })
      .sort(function (a, b) {
        var ka = a.expiryDate ? dates.comparableKey(a.expiryDate) : '9999-99-99';
        var kb = b.expiryDate ? dates.comparableKey(b.expiryDate) : '9999-99-99';
        return ka < kb ? -1 : ka > kb ? 1 : 0;
      });
    batches.forEach(function (b) {
      if (remaining <= 0) return;
      var take = Math.min(remaining, Number(b.qty || 0));
      if (take > 0) {
        b.qty = Math.round((Number(b.qty || 0) - take) * 1000) / 1000;
        remaining = Math.round((remaining - take) * 1000) / 1000;
        touched.push({ batchId: b.id, batchNo: b.batchNo, qty: take });
      }
    });
  });
  return touched;
};

// ---------------------------------------------------------------- vendors
exports.createVendor = function (db, data) {
  data = data || {};
  var name = String(data.name || '').trim();
  if (!name) return { ok: false, error: 'Vendor name is required' };
  if (!db.vendors) db.vendors = [];
  var v = {
    id: db.nextVendorId++,
    name: name,
    firm: String(data.firm || '').trim(),
    phone: String(data.phone || '').trim(),
    email: String(data.email || '').trim(),
    address: String(data.address || '').trim(),
    gstin: String(data.gstin || '').trim(),
    type: String(data.type || 'Services').trim(),
    active: data.active !== false
  };
  db.vendors.push(v);
  return { ok: true, vendor: v };
};

exports.updateVendor = function (db, id, data) {
  data = data || {};
  var v = findById(db.vendors, id);
  if (!v) return { ok: false, error: 'Vendor not found' };
  ['name', 'firm', 'phone', 'email', 'address', 'gstin', 'type'].forEach(function (k) {
    if (data[k] != null) v[k] = String(data[k]).trim();
  });
  if (data.active != null) v.active = !!data.active;
  return { ok: true, vendor: v };
};

exports.listVendors = function (db, typeFilter) {
  return (db.vendors || []).filter(function (v) {
    return !typeFilter || String(v.type || 'Services').toLowerCase() === String(typeFilter).toLowerCase();
  });
};

// ---------------------------------------------------------------- valuation snapshot
exports.stockValuationSnapshot = function (db, label) {
  var snapshot = {
    id: db.nextSnapshotId++,
    date: dates.today(),
    ts: new Date().toISOString(),
    label: String(label || '').trim(),
    rows: (db.products || []).map(function (p) {
      return {
        productId: p.id, sku: p.sku, name: p.name, category: p.category || 'General',
        stock: Number(p.stock || 0), reserved: Number(p.reserved || 0),
        sellable: inventory.getSellableStock(p),
        price: Number(p.price || 0),
        costPrice: p.costPrice != null ? Number(p.costPrice) : null
      };
    })
  };
  if (!db.valuationSnapshots) db.valuationSnapshots = [];
  db.valuationSnapshots.unshift(snapshot);
  return snapshot;
};

exports.listSnapshots = function (db) {
  return (db.valuationSnapshots || []).map(function (s) {
    return {
      id: s.id, date: s.date, ts: s.ts, label: s.label,
      skus: s.rows.length,
      totalAtSellPrice: round2(s.rows.reduce(function (sum, r) { return sum + r.stock * r.price; }, 0)),
      totalAtCost: round2(s.rows.reduce(function (sum, r) { return sum + r.stock * (r.costPrice != null ? r.costPrice : r.price); }, 0))
    };
  });
};
