'use strict';

var express = require('express');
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
app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false);

// Apply saved shop settings (if any) on boot.
try {
  var bootDb = store.read();
  if (bootDb.settings) {
    Object.keys(bootDb.settings).forEach(function (k) { config.shop[k] = bootDb.settings[k]; });
  }
} catch (e) { /* db will be seeded on first read */ }

// Optional CORS allowlist: CORS_ALLOWED_ORIGINS=https://pos.example.com,https://admin.example.com
var allowedOrigins = String(process.env.CORS_ALLOWED_ORIGINS || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
app.use(function (req, res, next) {
  var origin = req.get && req.get('Origin');
  if (origin && allowedOrigins.indexOf(origin) !== -1) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-shop-pin');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
  }
  next();
});

app.use(function (req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'self'");
  next();
});
app.use(express.json({ limit: '1mb' }));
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
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h', etag: true }));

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

// Liveness vs readiness: /ready fails (503) when the DB is unreadable.
app.get('/ready', function (req, res) {
  try {
    store.read();
    res.json({ ready: true, version: require('./package.json').version });
  } catch (e) {
    res.status(503).json({ ready: false, error: String((e && e.message) || e) });
  }
});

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
// Express identifies error handlers by arity (4 args); `next` is intentionally unused.
app.use(function (err, req, res, next) { // eslint-disable-line no-unused-vars
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }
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
  var server = app.listen(config.port, function () {
    console.log('ShopLedger listening on http://localhost:' + config.port);
  });
  // Graceful shutdown: stop accepting, drain briefly, then exit.
  var shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(signal + ' received, shutting down…');
    server.close(function () { process.exit(0); });
    setTimeout(function () { process.exit(1); }, 10000).unref();
  }
  process.on('SIGTERM', function () { shutdown('SIGTERM'); });
  process.on('SIGINT', function () { shutdown('SIGINT'); });
}

module.exports = app;
