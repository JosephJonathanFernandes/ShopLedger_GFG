var express = require('express');
var config = require('../config');
var store = require('../lib/store');
var reports = require('../lib/reports');
var pricing = require('../lib/pricing');
var coupons = require('../lib/coupons');

var router = express.Router();

router.get('/reports/dashboard', function (req, res) {
  var db = store.read();
  res.json({
    shop: config.shop,
    summary: reports.getDashboardSummary(db),
    recentAudit: (db.auditLog || []).slice(0, 12)
  });
});

router.get('/reports/gst-reconciliation', function (req, res) {
  var db = store.read();
  res.json(reports.getGstReconciliation(db));
});

router.get('/reports/gst', function (req, res) {
  var db = store.read();
  res.json(reports.getGstReport(db, { from: req.query.from || '', to: req.query.to || '' }));
});

router.get('/reports/inventory-valuation', function (req, res) {
  var db = store.read();
  res.json(reports.getInventoryValuation(db));
});

router.get('/reports/dead-stock', function (req, res) {
  var db = store.read();
  res.json(reports.getDeadStock(db, req.query.days ? Number(req.query.days) : 90));
});

router.get('/reports/khata-aging', function (req, res) {
  var db = store.read();
  res.json(reports.getKhataAging(db));
});

// GSTR-style HSN summary CSV for the accountant (from?/to? as DD/MM/YYYY or YYYY-MM-DD).
router.get('/reports/gst.csv', function (req, res) {
  var db = store.read();
  var g = reports.getGstReport(db, { from: req.query.from || '', to: req.query.to || '' });
  var rows = g.byHsn.map(function (h) { return [h.hsn, h.gstPercent, h.taxable, h.tax]; });
  rows.push(['TOTAL', '', g.taxableValue, g.totalTax]);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="gst-hsn-summary.csv"');
  res.send(reports.toCsv(['hsn', 'gstPercent', 'taxableValue', 'tax'], rows));
});

router.get('/reports/gstr1.csv', function (req, res) {
  var db = store.read();
  var g = reports.getGstr1(db, { from: req.query.from || '', to: req.query.to || '' });
  var rows = g.rows.map(function (r) {
    return [r.invoiceNo, r.invoiceDate, r.customer, r.gstin, r.placeOfSupply, r.rate, r.taxableValue, r.taxAmount, r.cgst, r.sgst, r.igst || 0];
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="gstr1-b2b.csv"');
  res.send(reports.toCsv(['invoiceNo', 'invoiceDate', 'customer', 'gstin', 'placeOfSupply', 'ratePercent', 'taxableValue', 'taxAmount', 'cgst', 'sgst', 'igst'], rows));
});

router.get('/reports/commission', function (req, res) {
  var db = store.read();
  res.json(reports.getCommission(db, { from: req.query.from || '', to: req.query.to || '' }));
});

router.get('/reports/cash-book.csv', function (req, res) {
  var db = store.read();
  var book = reports.getCashBook(db, { from: req.query.from || '', to: req.query.to || '' });
  var rows = book.entries.map(function (e) {
    return [e.date, e.particulars, e.cashIn || '', e.cashOut || '', e.balance];
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="cash-book.csv"');
  res.send(reports.toCsv(['date', 'particulars', 'cashIn', 'cashOut', 'balance'], rows));
});

router.get('/reports/dispatch', function (req, res) {
  var db = store.read();
  res.json(reports.getDispatchReport(db, { from: req.query.from || '', to: req.query.to || '' }));
});

router.get('/reports/wastage', function (req, res) {
  var db = store.read();
  res.json(reports.getWastage(db, { from: req.query.from || '', to: req.query.to || '' }));
});

router.get('/reports/payable-aging', function (req, res) {
  var db = store.read();
  res.json(reports.getPayableAging(db));
});

router.get('/reports/delivery-sheet.csv', function (req, res) {
  var db = store.read();
  var sheet = reports.getDeliverySheet(db, { from: req.query.from || '', to: req.query.to || '' });
  var rows = sheet.rows.map(function (r) {
    return [r.orderId, r.token || '', r.date, r.customer, r.phone, r.assignedTo, r.dispatchedAt, r.deliveryCharge, r.total, r.status];
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="delivery-payout-sheet.csv"');
  res.send(reports.toCsv(['orderId', 'token', 'date', 'customer', 'phone', 'assignedTo', 'dispatchedAt', 'deliveryCharge', 'total', 'status'], rows));
});

router.get('/reports/pnl', function (req, res) {
  var db = store.read();
  res.json(reports.getPnL(db, { from: req.query.from || '', to: req.query.to || '' }));
});

router.get('/reports/stock-ledger', function (req, res) {
  var db = store.read();
  res.json(reports.getStockLedger(db));
});

router.post('/reports/day-close', async function (req, res) {
  var db = store.read();
  var dates = require('../lib/dates');
  var analytics = reports.getAnalytics(db, { from: (req.body || {}).date || dates.today(), to: (req.body || {}).date || dates.today() });
  var entry = {
    date: (req.body || {}).date || dates.today(),
    orders: analytics.orderCount, revenue: analytics.totalRevenue, tax: analytics.totalTax,
    units: analytics.totalUnits, closedAt: new Date().toISOString(),
    note: ((req.body || {}).note || '')
  };
  if (!db.dayClosings) db.dayClosings = [];
  var existing = null;
  db.dayClosings.forEach(function (d) { if (d.date === entry.date) existing = d; });
  if (existing) Object.keys(entry).forEach(function (k) { existing[k] = entry[k]; });
  else db.dayClosings.push(entry);
  store.appendAudit(db, 'DAY_CLOSED', entry.date + ' revenue Rs.' + entry.revenue);
  store.write(db);
  var webhookResult = await require('../lib/webhook').notifyEvent({
    event: 'day_close', date: entry.date, orders: entry.orders,
    revenue: entry.revenue, tax: entry.tax, units: entry.units
  });
  res.status(201).json(Object.assign({}, existing || entry, { webhook: webhookResult }));
});

// Cart live preview calculation for the POS drawer
router.post('/pricing/preview', function (req, res) {
  var db = store.read();
  var body = req.body || {};
  var rawItems = body.items || [];
  var resolved = [];

  var customer = body.customerId ? require('../lib/ledger').findCustomer(db, body.customerId) : null;
  for (var i = 0; i < rawItems.length; i++) {
    var p = null;
    for (var j = 0; j < db.products.length; j++) {
      if (String(db.products[j].id) === String(rawItems[i].id)) { // loose-by-design id match
        p = db.products[j];
        break;
      }
    }
    if (p && rawItems[i].qty > 0) {
      resolved.push({
        id: p.id,
        name: p.name,
        hsn: p.hsn,
        gstRate: p.gstRate,
        price: require('./orders').priceFor(p, customer),
        qty: Number(rawItems[i].qty)
      });
    }
  }

  resolved = require('../lib/inventory').applyOffers(resolved, db.products);

  var sub = pricing.subtotal(resolved);
  var code = coupons.normalizeCode(body.coupon);
  var couponStatus = coupons.validate(code, sub, db);
  var redeem = 0;
  if (body.redeemPoints && customer) {
    var bal = Math.floor(Number(customer.pointsBalance || 0));
    redeem = Math.min(Math.max(0, Math.floor(Number(body.redeemPoints))), bal, Math.floor(sub));
  } else if (body.redeemPoints && !customer) {
    couponStatus = { valid: false, error: 'Select a customer account to redeem points' };
  }
  var manualDisc = Math.round(Math.min(Math.max(0, Number(body.manualDiscount || 0)), Math.max(0, sub - redeem)) * 100) / 100;
  var interstatePreview = false;
  if (customer && customer.gstin) {
    var shopState = String(require('../config').shop.stateCode || '').match(/^\d{2}/);
    interstatePreview = !!(shopState && String(customer.gstin).slice(0, 2).toUpperCase() !== shopState[0]);
  }
  var totals = pricing.computeTotals(resolved, couponStatus.valid ? code : '', db, redeem + manualDisc, { interstate: interstatePreview });

  res.json({
    totals: totals,
    couponStatus: couponStatus
  });
});

router.get('/admin/export', function (req, res) {
  if (!config.adminKey || req.query.key !== config.adminKey) return res.sendStatus(403);
  res.json(store.read());
});

module.exports = router;
