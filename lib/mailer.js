// Outbound email (SMTP via nodemailer), env-gated:
//   SMTP_HOST, SMTP_PORT (587), SMTP_SECURE (true/false), SMTP_USER, SMTP_PASS, SMTP_FROM
// Unconfigured => sendInvoiceEmail returns a clean error instead of throwing.

var nodemailer = require('nodemailer');

exports.createTransport = function (env) {
  env = env || process.env;
  if (!env.SMTP_HOST) return null;
  var opts = {
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT || 587),
    secure: String(env.SMTP_SECURE || '').toLowerCase() === 'true'
  };
  if (env.SMTP_USER) {
    opts.auth = { user: env.SMTP_USER, pass: env.SMTP_PASS || '' };
  }
  return nodemailer.createTransport(opts);
};

exports.isConfigured = function (env) {
  return !!(env || process.env).SMTP_HOST;
};

exports.sendEmail = async function (message, transportOverride) {
  var transport = transportOverride || exports.createTransport();
  if (!transport) {
    return { ok: false, error: 'Email is not configured (set SMTP_HOST and related SMTP_* env vars)' };
  }
  if (!message.to || String(message.to).indexOf('@') === -1) {
    return { ok: false, error: 'A valid recipient email address is required' };
  }
  var info = await transport.sendMail({
    from: process.env.SMTP_FROM || 'ShopLedger <no-reply@shopledger.local>',
    to: String(message.to),
    subject: message.subject,
    text: message.text || '',
    html: message.html || undefined
  });
  return { ok: true, messageId: info.messageId || null, to: String(message.to) };
};

exports.sendInvoiceEmail = async function (order, to, transportOverride, db) {
  var config = require('../config');
  var prefix = config.shop.invoicePrefix || 'INV-';
  return exports.sendEmail({
    to: to,
    subject: 'Invoice ' + prefix + order.id + ' - ' + config.shop.name,
    text: require('./share').billText(order),
    html: require('./invoice').render(order, db)
  }, transportOverride);
};

exports.purchaseOrderText = function (po) {
  var config = require('../config');
  var lines = [
    'Purchase Order #' + po.id + ' (' + po.date + ')',
    config.shop.name,
    'Supplier: ' + (po.supplierName || 'General'),
    ''
  ];
  (po.lines || []).forEach(function (l) {
    lines.push('- ' + l.name + ' (' + l.sku + '): ' + l.qty + ' @ Rs.' + Number(l.unitCost || 0).toFixed(2) + ' = Rs.' + Number(l.amount || 0).toFixed(2));
  });
  lines.push('');
  lines.push('Estimated total: Rs.' + Number(po.total || 0).toFixed(2));
  if (po.note) lines.push('Note: ' + po.note);
  return lines.join('\n');
};

exports.sendPurchaseOrderEmail = async function (po, to, transportOverride) {
  var config = require('../config');
  return exports.sendEmail({
    to: to,
    subject: 'Purchase Order #' + po.id + ' - ' + config.shop.name,
    text: exports.purchaseOrderText(po)
  }, transportOverride);
};
