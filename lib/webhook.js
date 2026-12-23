// Outbound webhook for automation alerts. Set SHOPLEDGER_WEBHOOK_URL to a
// URL that accepts JSON POSTs; unset = no-op. Fire-and-report: failures are
// returned to the caller, never thrown into the request path.

exports.buildPayload = function (db, created) {
  return {
    app: 'shopledger',
    event: 'automations.alerts',
    ts: new Date().toISOString(),
    count: created.length,
    alerts: created
  };
};

exports.deliver = async function (url, payload, timeoutMs) {
  var controller = new AbortController();
  var timer = setTimeout(function () { controller.abort(); }, timeoutMs || 3000);
  try {
    var res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'ShopLedger-Webhook/1.0' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    return { delivered: res.ok, status: res.status };
  } finally {
    clearTimeout(timer);
  }
};

exports.notifyEvent = async function (payload, urlOverride) {
  var url = urlOverride || process.env.SHOPLEDGER_WEBHOOK_URL || '';
  if (!url) return { skipped: true };
  try {
    var result = await exports.deliver(url, Object.assign({ app: 'shopledger', ts: new Date().toISOString() }, payload));
    result.url = url;
    return result;
  } catch (e) {
    return { delivered: false, error: String((e && e.message) || e), url: url };
  }
};

exports.notifyAlerts = async function (db, created, urlOverride) {
  var url = urlOverride || process.env.SHOPLEDGER_WEBHOOK_URL || '';
  if (!url || !created || !created.length) return { skipped: true };
  try {
    var result = await exports.deliver(url, exports.buildPayload(db, created));
    result.url = url;
    return result;
  } catch (e) {
    return { delivered: false, error: String((e && e.message) || e), url: url };
  }
};
