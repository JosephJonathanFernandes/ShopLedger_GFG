// Automation rules: evaluate shop state and raise notifications.
// Runs on demand (POST /api/automations/run) and optionally on a timer
// when AGENT_SCHEDULE_MS is set (see server.js).

var dates = require('./dates');
var inventory = require('./inventory');
var ledger = require('./ledger');
var reports = require('./reports');

function money(n) { return 'Rs.' + Number(n || 0).toFixed(2); }

exports.RULES = [
  { name: 'low_stock', description: 'Alert when a product is at/below its reorder level.' },
  { name: 'khata_near_limit', description: 'Alert when a customer balance reaches 80% of their credit limit.' },
  { name: 'gst_mismatch', description: 'Alert when invoice vs ledger GST reconciliation has mismatches.' },
  { name: 'pending_orders', description: 'Alert when orders are awaiting dispatch (pending status).' },
  { name: 'expiry_soon', description: 'Alert when products expire within 30 days (or are already expired).' },
  { name: 'overdue_dispatch', description: 'Alert when a pending order is past its delivery date.' },
  { name: 'stock_value_drop', description: 'Informational: total stock value at sell price.' }
];

exports.evaluate = function (db) {
  var alerts = [];
  var today = dates.today();

  inventory.lowStock(db.products || []).forEach(function (p) {
    alerts.push({
      key: 'low_stock:' + p.id + ':' + today,
      type: 'low_stock',
      ref: p.sku,
      title: (p.outOfStock ? 'Out of stock: ' : 'Low stock: ') + p.name,
      detail: p.sellable + ' sellable (reorder level ' + p.reorderLevel + ')',
      severity: p.outOfStock ? 'high' : 'medium'
    });
  });

  ledger.listCustomers(db).forEach(function (c) {
    if (c.balance > 0 && c.creditLimit && c.balance >= c.creditLimit * 0.8) {
      alerts.push({
        key: 'khata_near_limit:' + c.id + ':' + today,
        type: 'khata_near_limit',
        ref: String(c.id),
        title: 'Khata near limit: ' + c.name,
        detail: money(c.balance) + ' due of ' + money(c.creditLimit) + ' limit',
        severity: c.balance >= c.creditLimit ? 'high' : 'medium'
      });
    }
  });

  inventory.expiringSoon(db.products || [], 30).forEach(function (p) {
    alerts.push({
      key: 'expiry_soon:' + p.id + ':' + today,
      type: 'expiry_soon',
      ref: p.sku,
      title: (p.expired ? 'EXPIRED: ' : 'Expiring soon: ') + p.name,
      detail: 'Expiry ' + p.expiryDate + ' (' + (p.expired ? Math.abs(p.daysToExpiry) + ' day(s) overdue' : p.daysToExpiry + ' day(s) left') + '), ' + p.sellable + ' sellable',
      severity: p.expired ? 'high' : 'medium'
    });
  });

  var recon = reports.getGstReconciliation(db);
  if (recon.mismatchCount > 0) {
    alerts.push({
      key: 'gst_mismatch:' + today,
      type: 'gst_mismatch',
      ref: 'gst',
      title: 'GST reconciliation mismatches: ' + recon.mismatchCount,
      detail: 'Total delta ' + money(recon.totalDelta) + ' across ' + recon.totalChecked + ' orders',
      severity: 'high'
    });
  }

  var todayKey = dates.comparableKey(today);
  (db.orders || []).filter(function (o) { return o.status === 'pending' || o.status === 'dispatched'; }).forEach(function (o) {
    if (!o.deliveryDate) return;
    var dueKey = dates.comparableKey(o.deliveryDate);
    if (!dueKey || dueKey >= todayKey) return;
    alerts.push({
      key: 'overdue_dispatch:' + o.id + ':' + today,
      type: 'overdue_dispatch',
      ref: String(o.id),
      title: 'Overdue dispatch: Order #' + o.id + (o.token ? ' (Token #' + o.token + ')' : ''),
      detail: (o.customer || 'Walk-in') + ' — delivery was due ' + dates.normalizeDateKey(o.deliveryDate),
      severity: 'high'
    });
  });

  var pending = (db.orders || []).filter(function (o) { return o.status === 'pending' || o.status === 'dispatched'; });
  if (pending.length) {
    alerts.push({
      key: 'pending_orders:' + today,
      type: 'pending_orders',
      ref: 'orders',
      title: pending.length + ' order(s) pending dispatch',
      detail: pending.map(function (o) { return '#' + o.id; }).join(', '),
      severity: 'medium'
    });
  }

  return alerts;
};

exports.run = function (db) {
  if (!db.notifications) db.notifications = [];
  var seen = {};
  db.notifications.forEach(function (n) { seen[n.key] = true; });
  var created = [];
  exports.evaluate(db).forEach(function (a) {
    if (seen[a.key]) return;
    var entry = {
      id: db.nextNotificationId++,
      key: a.key, type: a.type, ref: a.ref,
      title: a.title, detail: a.detail, severity: a.severity,
      date: dates.today(), ts: new Date().toISOString(), read: false
    };
    db.notifications.unshift(entry);
    created.push(entry);
  });
  if (db.notifications.length > 200) db.notifications = db.notifications.slice(0, 200);
  return { created: created, notifications: db.notifications };
};
