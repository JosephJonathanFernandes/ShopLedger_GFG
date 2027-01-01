var config = require('../config');

function find(products, id) {
  for (var i = 0; i < products.length; i++) {
    if (String(products[i].id) === String(id)) return products[i]; // loose-by-design: ids arrive as strings or numbers
  }
  return null;
}

exports.find = find;

var WEIGHT_UNITS = ['kg', 'g', 'gm', 'gram', 'grams', 'litre', 'liter', 'litres', 'liters', 'l', 'ml'];

exports.isDecimalProduct = function (product) {
  if (!product) return false;
  if (product.decimalQty === true) return true;
  return WEIGHT_UNITS.indexOf(String(product.unit || '').toLowerCase()) !== -1;
};

// Quantity may be fractional only for weight/decimal products; discrete
// products (pkt/btl/box/...) require whole numbers.
exports.parseQty = function (product, raw) {
  var n = Number(raw);
  if (!isFinite(n) || n <= 0) return { ok: false };
  if (!exports.isDecimalProduct(product)) {
    if (!Number.isInteger(n)) return { ok: false };
    return { ok: true, qty: n };
  }
  return { ok: true, qty: Math.round(n * 1000) / 1000 };
};

// Vikram (2021-06): sellable stock excludes units held for wholesale quotes
function getSellableStock(product) {
  if (!product) return 0;
  var reserved = Number(product.reserved || 0);
  return Math.max(0, Number(product.stock || 0) - reserved);
}

exports.getSellableStock = getSellableStock;

// Aggregates duplicate product ids so combined qty is checked at once.
exports.aggregate = function (items) {
  var byId = {};
  var out = [];
  (items || []).forEach(function (it) {
    var key = it.id != null ? it.id : it.productId;
    if (!byId[key]) {
      byId[key] = { id: key, qty: 0, name: it.name, price: it.price, sku: it.sku, hsn: it.hsn };
      out.push(byId[key]);
    }
    byId[key].qty += Number(it.qty || 0);
  });
  return out;
};

// returns {ok: true} or {ok: false, msg: '...'}
exports.check = function (products, items) {
  var aggregated = exports.aggregate(items);
  for (var i = 0; i < aggregated.length; i++) {
    var p = find(products, aggregated[i].id);
    if (!p) return { ok: false, msg: 'Unknown product ' + aggregated[i].id };

    var sellable = getSellableStock(p);
    // Buying exactly the sellable stock is allowed (fixes off-by-one rejection).
    if (aggregated[i].qty > sellable) {
      return {
        ok: false,
        msg: p.name + ' is out of stock (' + sellable + ' sellable available)'
      };
    }
  }
  return { ok: true };
};

// Deducts committed order quantities from physical stock
exports.reserve = function (products, items) {
  for (var i = 0; i < items.length; i++) {
    var p = find(products, items[i].id);
    if (p) {
      p.stock -= Number(items[i].qty);
    }
  }
};

// Releases held units back to inventory. reserve() deducts physical stock,
// so cancelling/returning must add it back (previously only reduced reserved).
exports.release = function (products, items) {
  for (var i = 0; i < items.length; i++) {
    var p = find(products, items[i].id != null ? items[i].id : items[i].productId);
    if (!p) continue;
    p.stock = Number(p.stock || 0) + Number(items[i].qty || 0);
  }
};

exports.adjust = function (products, id, delta) {
  var p = find(products, id);
  if (!p) return { ok: false, error: 'Unknown product ' + id };
  var next = Number(p.stock || 0) + Number(delta || 0);
  if (next < 0) return { ok: false, error: 'Stock cannot go below zero for ' + p.name };
  p.stock = next;
  return { ok: true, product: p };
};

exports.daysToExpiry = function (product) {
  if (!product || !product.expiryDate) return null;
  var daysBetween = require('./dates').daysBetween(product.expiryDate);
  return -Math.round(daysBetween); // positive = days remaining, negative = overdue
};

exports.expiringSoon = function (products, withinDays) {
  var limit = withinDays == null ? 30 : withinDays;
  return (products || []).filter(function (p) {
    var d = exports.daysToExpiry(p);
    return d != null && d <= limit;
  }).map(function (p) {
    return {
      id: p.id, sku: p.sku, name: p.name, category: p.category,
      expiryDate: p.expiryDate, daysToExpiry: exports.daysToExpiry(p),
      sellable: getSellableStock(p), expired: exports.daysToExpiry(p) < 0
    };
  }).sort(function (a, b) { return a.daysToExpiry - b.daysToExpiry; });
};

exports.categories = function (products) {
  var counts = {};
  (products || []).forEach(function (p) {
    var c = p.category || 'General';
    counts[c] = (counts[c] || 0) + 1;
  });
  return Object.keys(counts).sort().map(function (c) { return { name: c, count: counts[c] }; });
};

// Buy-X-get-Y-free: annotates each line with chargeQty/freeQty for products
// carrying an `offer: {buy, free}`. Full qty still deducts from stock.
exports.applyOffers = function (items, products) {
  return (items || []).map(function (it) {
    var p = exports.find(products, it.id != null ? it.id : it.productId);
    var out = Object.assign({}, it);
    out.freeQty = 0;
    out.chargeQty = Number(it.qty || 0);
    if (p && p.offer && Number(p.offer.buy) > 0 && Number(p.offer.free) > 0) {
      var bundle = Number(p.offer.buy) + Number(p.offer.free);
      var groups = Math.floor(Number(it.qty || 0) / bundle);
      out.freeQty = groups * Number(p.offer.free);
      out.chargeQty = Math.round((Number(it.qty || 0) - out.freeQty) * 1000) / 1000;
    }
    return out;
  });
};

exports.matchesSearch = function (product, query) {
  var q = String(query || '').toLowerCase().trim();
  if (!q) return true;
  var hay = [product.name, product.sku, product.barcode, product.hsn, product.aliases]
    .map(function (v) { return String(v || '').toLowerCase(); }).join(' ');
  return hay.indexOf(q) !== -1;
};

exports.lowStock = function (products) {
  var config2 = config;
  return (products || []).filter(function (p) {
    var sellable = getSellableStock(p);
    var reorder = p.reorderLevel || config2.inventory.defaultReorderLevel;
    return sellable <= reorder;
  }).map(function (p) {
    return {
      id: p.id, sku: p.sku, name: p.name, category: p.category,
      stock: p.stock, reserved: p.reserved || 0,
      sellable: getSellableStock(p),
      reorderLevel: p.reorderLevel || config2.inventory.defaultReorderLevel,
      outOfStock: getSellableStock(p) === 0
    };
  });
};

exports.summarize = function (products) {
  var totalSkus = products.length;
  var outOfStockCount = 0;
  var lowStockCount = 0;
  var totalValuation = 0;

  for (var i = 0; i < products.length; i++) {
    var p = products[i];
    var sellable = getSellableStock(p);
    var reorder = p.reorderLevel || config.inventory.defaultReorderLevel;

    totalValuation += Number(p.stock || 0) * Number(p.price || 0);
    if (sellable === 0) {
      outOfStockCount++;
    } else if (sellable <= reorder) {
      lowStockCount++;
    }
  }

  return {
    totalSkus: totalSkus,
    outOfStockCount: outOfStockCount,
    lowStockCount: lowStockCount,
    totalValuation: Math.round(totalValuation * 100) / 100
  };
};
