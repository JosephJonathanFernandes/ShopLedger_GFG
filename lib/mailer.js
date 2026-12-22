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

exports.sendInvoiceEmail = async function (order, to, transportOverride, db) {
  var transport = transportOverride || exports.createTransport();
  if (!transport) {
    return { ok: false, error: 'Email is not configured (set SMTP_HOST and related SMTP_* env vars)' };
  }
  if (!to || String(to).indexOf('@') === -1) {
    return { ok: false, error: 'A valid recipient email address is required' };
  }
  var config = require('../config');
  var prefix = config.shop.invoicePrefix || 'INV-';
  var html = require('./invoice').render(order, db);
  var text = require('./share').billText(order);
  var info = await transport.sendMail({
    from: process.env.SMTP_FROM || 'ShopLedger <no-reply@shopledger.local>',
    to: String(to),
    subject: 'Invoice ' + prefix + order.id + ' - ' + config.shop.name,
    text: text,
    html: html
  });
  return { ok: true, messageId: info.messageId || null, to: String(to) };
};
