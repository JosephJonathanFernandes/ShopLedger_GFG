var express = require('express');
var store = require('../lib/store');
var inventory = require('../lib/inventory');
var tax = require('../lib/tax');
var coupons = require('../lib/coupons');

var router = express.Router();

router.get('/products', function (req, res) {
  var db = store.read();
  var category = req.query.category;
  var search = (req.query.search || '').toLowerCase().trim();

  var list = (db.products || []).map(function (p) {
    return {
      id: p.id,
      sku: p.sku || ('SKU-' + p.id),
      name: p.name,
      category: p.category || 'General',
      unit: p.unit || 'unit',
      hsn: p.hsn || '',
      gstPercent: tax.getSlabPercent(p),
      price: p.price,
      wholesalePrice: p.wholesalePrice || null,
      mrp: p.mrp || null,
      barcode: p.barcode || '',
      aliases: p.aliases || '',
      favorite: p.favorite === true,
      active: p.active !== false,
      offer: p.offer || null,
      stock: p.stock,
      reserved: p.reserved || 0,
      sellable: inventory.getSellableStock(p),
      expiryDate: p.expiryDate || '',
      daysToExpiry: inventory.daysToExpiry(p),
      reorderLevel: p.reorderLevel || 10
    };
  });

  if (req.query.includeInactive !== '1') {
    list = list.filter(function (p) { return p.active !== false; });
  }

  if (category && category !== 'all') {
    list = list.filter(function (p) {
      return p.category.toLowerCase() === category.toLowerCase();
    });
  }

  if (search) {
    list = list.filter(function (p) { return inventory.matchesSearch(p, search); });
  }

  res.json(list);
});

// Printable shelf labels for active products.
router.get('/labels', function (req, res) {
  var db = store.read();
  var active = (db.products || []).filter(function (p) { return p.active !== false; });
  res.send(require('../lib/labels').render(active));
});

router.get('/categories', function (req, res) {
  var db = store.read();
  res.json(inventory.categories(db.products || []));
});

router.get('/coupons', function (req, res) {
  var db = store.read();
  res.json(coupons.listActive(db));
});

module.exports = router;
