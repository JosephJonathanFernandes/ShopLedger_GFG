var express = require('express');
var bodyParser = require('body-parser');
var path = require('path');

var config = require('./config');
var store = require('./lib/store');
var orders = require('./lib/orders');
var invoice = require('./lib/invoice');

var productRoutes = require('./routes/products');
var orderRoutes = require('./routes/orders');
var customerRoutes = require('./routes/customers');
var reportRoutes = require('./routes/reports');
var manageRoutes = require('./routes/manage');
var agentRoutes = require('./routes/agent');
var coreRoutes = require('./routes/core');

var app = express();
app.disable('x-powered-by');

// Apply saved shop settings (if any) on boot.
try {
  var bootDb = store.read();
  if (bootDb.settings) {
    Object.keys(bootDb.settings).forEach(function (k) { config.shop[k] = bootDb.settings[k]; });
  }
} catch (e) { /* db will be seeded on first read */ }

app.use(function (req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(bodyParser.json({ limit: '1mb' }));
app.use(require('./lib/auth').middleware);

// Rate-limit agent endpoints (60/min) and email endpoints (10/min) per client.
var agentLimiter = require('./lib/ratelimit').createFixedWindow({ limit: 60, windowMs: 60000 });
var emailLimiter = require('./lib/ratelimit').createFixedWindow({ limit: 10, windowMs: 60000 });
app.use('/api', function (req, res, next) {
  if (req.method !== 'POST') return next();
  var p = req.path || '';
  var isEmail = /^\/(orders|purchase-orders)\/[^/]+\/email$/.test(p);
  var isAgent = p.startsWith('/agent/');
  if (!isEmail && !isAgent) return next();
  var verdict = (isEmail ? emailLimiter : agentLimiter).check(req.ip || 'local');
  if (!verdict.allowed) {
    res.setHeader('Retry-After', String(Math.ceil(verdict.retryAfterMs / 1000)));
    return res.status(429).json({ error: 'Rate limit exceeded. Retry in ' + Math.ceil(verdict.retryAfterMs / 1000) + 's.' });
  }
  return next();
});
app.use(express.static(path.join(__dirname, 'public')));

function healthHandler(req, res) {
  var out = { ok: true, version: require('./package.json').version };
  try {
    var db = store.read();
    var backups = require('./lib/backup').listBackups(require('./lib/backup').backupDirFor(store.dbFile));
    var shift = null;
    try { shift = require('./lib/manage').currentShift(db); } catch (e) {}
    out.db = {
      orders: (db.orders || []).length,
      archivedOrders: (db.archivedOrders || []).length,
      products: (db.products || []).length,
      customers: (db.customers || []).length,
      users: (db.users || []).length
    };
    out.openShift = !!shift;
    out.backups = { count: backups.length, lastCreatedAt: backups.length ? backups[0].createdAt : null };
  } catch (e) {
    out.dbError = String((e && e.message) || e);
  }
  res.json(out);
}
app.get('/health', healthHandler);
app.get('/api/health', healthHandler);

app.use('/api', productRoutes);
app.use('/api', orderRoutes);
app.use('/api', customerRoutes);
app.use('/api', reportRoutes);
app.use('/api', manageRoutes);
app.use('/api', agentRoutes);
app.use('/api', coreRoutes);

// Printable HTML invoice view for the accountant
app.get('/orders/:id/invoice', function (req, res) {
  var db = store.read();
  var o = orders.get(db, req.params.id);
  if (!o) return res.status(404).send('Order not found');
  res.send(invoice.render(o, db));
});

// 80mm thermal receipt view
app.get('/orders/:id/receipt', function (req, res) {
  var db = store.read();
  var o = orders.get(db, req.params.id);
  if (!o) return res.status(404).send('Order not found');
  res.send(require('./lib/receipt').render(o));
});

// Delivery challan (dispatch note, quantities only)
app.get('/orders/:id/challan', function (req, res) {
  var db = store.read();
  var o = orders.get(db, req.params.id);
  if (!o) return res.status(404).send('Order not found');
  res.send(require('./lib/challan').render(o));
});

app.use('/api', function (req, res) { res.status(404).json({ error: 'Not found: ' + req.method + ' ' + req.originalUrl }); });
app.use(function (err, req, res, next) {
  console.error(err && err.stack || err);
  res.status(500).json({ error: 'Internal server error' });
});

// Optional automation scheduler: AGENT_SCHEDULE_MS=900000 runs alert rules periodically.
var scheduleMs = parseInt(process.env.AGENT_SCHEDULE_MS || '0', 10);
if (scheduleMs > 0) {
  var automations = require('./lib/automations');
  var timer = setInterval(function () {
    try {
      var db = store.read();
      var created = automations.run(db).created;
      if (created.length) {
        store.appendAudit(db, 'AUTOMATIONS_SCHEDULED', created.length + ' new notification(s)');
      }
      var backupLib = require('./lib/backup');
      var due = backupLib.maybeCreateBackup(db, backupLib.backupDirFor(store.dbFile), 24);
      if (due.created) store.appendAudit(db, 'BACKUP_SCHEDULED', due.backup.name);
      if (created.length || due.created) store.write(db);
      if (created.length) {
        require('./lib/webhook').notifyAlerts(db, created).catch(function () {});
      }
    } catch (e) { console.error('Automation run failed:', e && e.message); }
  }, scheduleMs);
  if (timer.unref) timer.unref();
}

if (require.main === module) {
  app.listen(config.port, function () {
    console.log('ShopLedger listening on http://localhost:' + config.port);
  });
}

module.exports = app;
