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
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', function (req, res) { res.json({ ok: true, version: require('./package.json').version }); });
app.get('/api/health', function (req, res) { res.json({ ok: true, version: require('./package.json').version }); });

app.use('/api', productRoutes);
app.use('/api', orderRoutes);
app.use('/api', customerRoutes);
app.use('/api', reportRoutes);
app.use('/api', manageRoutes);
app.use('/api', agentRoutes);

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
        store.write(db);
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
