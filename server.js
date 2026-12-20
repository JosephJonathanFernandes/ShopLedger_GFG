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
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', function (req, res) { res.json({ ok: true, version: require('./package.json').version }); });
app.get('/api/health', function (req, res) { res.json({ ok: true, version: require('./package.json').version }); });

app.use('/api', productRoutes);
app.use('/api', orderRoutes);
app.use('/api', customerRoutes);
app.use('/api', reportRoutes);
app.use('/api', manageRoutes);

// Printable HTML invoice view for the accountant
app.get('/orders/:id/invoice', function (req, res) {
  var db = store.read();
  var o = orders.get(db, req.params.id);
  if (!o) return res.status(404).send('Order not found');
  res.send(invoice.render(o));
});

app.use('/api', function (req, res) { res.status(404).json({ error: 'Not found: ' + req.method + ' ' + req.originalUrl }); });
app.use(function (err, req, res, next) {
  console.error(err && err.stack || err);
  res.status(500).json({ error: 'Internal server error' });
});

if (require.main === module) {
  app.listen(config.port, function () {
    console.log('ShopLedger listening on http://localhost:' + config.port);
  });
}

module.exports = app;
