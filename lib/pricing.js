var tax = require('./tax');
var coupons = require('./coupons');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

exports.round2 = round2;

exports.subtotal = function (items) {
  var s = 0;
  for (var i = 0; i < items.length; i++) {
    var q = items[i].chargeQty != null ? Number(items[i].chargeQty) : Number(items[i].qty);
    s += Number(items[i].price) * q;
  }
  return round2(s);
};

exports.discount = function (subtotal, code, db) {
  return coupons.calculateDiscount(subtotal, code, db);
};

// Updated Jul 2021 (Vikram):
// 1. Apportion cart-level coupon discount across line items proportionally
// 2. Apply item-specific HSN GST slab (5%, 12%, 18%) on post-discount taxable value
exports.computeTotals = function (items, code, db, extraFlatDiscount, opts) {
  var sub = exports.subtotal(items);
  var disc = round2(Math.min(sub, exports.discount(sub, code, db) + Math.max(0, Number(extraFlatDiscount || 0))));
  var discountRatio = sub > 0 ? disc / sub : 0;

  var totalTax = 0;
  var lineBreakdowns = [];

  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    var lineGross = round2(Number(it.price) * (it.chargeQty != null ? Number(it.chargeQty) : Number(it.qty)));
    var lineDiscount = round2(lineGross * discountRatio);
    var lineTaxable = round2(lineGross - lineDiscount);
    var rate = tax.getRateForItem(it);
    var lineTax = round2(lineTaxable * rate);

    totalTax = round2(totalTax + lineTax);
    lineBreakdowns.push({
      id: it.id,
      name: it.name,
      hsn: it.hsn || '',
      qty: Number(it.qty || 0),
      chargeQty: it.chargeQty != null ? Number(it.chargeQty) : Number(it.qty || 0),
      freeQty: Number(it.freeQty || 0),
      gstPercent: Math.round(rate * 100),
      gross: lineGross,
      discount: lineDiscount,
      taxable: lineTaxable,
      tax: lineTax,
      net: round2(lineTaxable + lineTax)
    });
  }

  var taxable = round2(sub - disc);
  var split;
  if (opts && opts.interstate) {
    split = { cgst: 0, sgst: 0, igst: round2(totalTax) };
  } else {
    var cgstSgst = tax.splitCgstSgst(totalTax);
    split = { cgst: cgstSgst.cgst, sgst: cgstSgst.sgst, igst: 0 };
  }

  return {
    subtotal: round2(sub),
    discount: round2(disc),
    taxable: taxable,
    tax: round2(totalTax),
    cgst: split.cgst,
    sgst: split.sgst,
    igst: split.igst,
    interstate: !!(opts && opts.interstate),
    total: round2(taxable + totalTax),
    lines: lineBreakdowns
  };
};
