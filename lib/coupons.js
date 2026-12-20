var config = require('../config');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

exports.normalizeCode = function (code) {
  if (!code) return '';
  return String(code).trim().toUpperCase();
};

// DB coupons (db.coupons array) take precedence over config coupons.
function findRaw(db, clean) {
  if (db && db.coupons) {
    for (var i = 0; i < db.coupons.length; i++) {
      if (exports.normalizeCode(db.coupons[i].code) === clean) return db.coupons[i];
    }
  }
  return (config.coupons || {})[clean] || null;
}

function normalize(clean, c) {
  return {
    code: clean,
    type: c.type,
    value: Number(c.value),
    minOrder: c.minOrder || 0,
    maxDiscount: c.maxDiscount || null,
    description: c.description || '',
    active: c.active !== false
  };
}

exports.getCoupon = function (code, db) {
  var clean = exports.normalizeCode(code);
  if (!clean) return null;
  var c = findRaw(db, clean);
  if (!c || c.active === false) return null;
  return normalize(clean, c);
};

exports.validate = function (code, subtotal, db) {
  var clean = exports.normalizeCode(code);
  if (!clean) return { valid: true, code: '', discount: 0 };

  var c = findRaw(db, clean);
  if (!c) {
    return { valid: false, error: 'Invalid coupon code: ' + clean };
  }
  if (c.active === false) {
    return { valid: false, error: 'Coupon ' + clean + ' has expired' };
  }
  if (c.minOrder && subtotal < c.minOrder) {
    return {
      valid: false,
      error: 'Coupon ' + clean + ' requires a minimum order subtotal of Rs.' + c.minOrder
    };
  }

  var disc = exports.calculateDiscount(subtotal, clean, db);
  return {
    valid: true,
    code: clean,
    discount: disc,
    coupon: normalize(clean, c)
  };
};

exports.calculateDiscount = function (subtotal, code, db) {
  var c = exports.getCoupon(code, db);
  if (!c || subtotal <= 0) return 0;
  if (c.minOrder && subtotal < c.minOrder) return 0;

  var disc = 0;
  if (c.type === 'percent') {
    disc = (subtotal * c.value) / 100;
    if (c.maxDiscount && disc > c.maxDiscount) {
      disc = c.maxDiscount;
    }
  } else if (c.type === 'flat') {
    disc = Math.min(c.value, subtotal);
  }

  return round2(Math.min(disc, subtotal));
};

exports.listActive = function (db) {
  var byCode = {};
  var result = [];
  function add(code, c) {
    if (!c || c.active === false) return;
    var clean = exports.normalizeCode(code);
    if (byCode[clean]) return;
    byCode[clean] = true;
    result.push(normalize(clean, c));
  }
  // DB first so it overrides config entries with the same code.
  ((db && db.coupons) || []).forEach(function (c) { add(c.code, c); });
  Object.keys(config.coupons || {}).forEach(function (k) { add(k, config.coupons[k]); });
  return result;
};

exports.listAll = function (db) {
  var byCode = {};
  var result = [];
  function add(code, c, source) {
    if (!c) return;
    var clean = exports.normalizeCode(code);
    if (byCode[clean]) return;
    byCode[clean] = true;
    var n = normalize(clean, c);
    n.source = source;
    if (c.active === false) n.active = false;
    result.push(n);
  }
  ((db && db.coupons) || []).forEach(function (c) { add(c.code, c, 'db'); });
  Object.keys(config.coupons || {}).forEach(function (k) { add(k, config.coupons[k], 'config'); });
  return result;
};
