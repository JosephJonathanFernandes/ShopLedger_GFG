// Optional PIN protection for mutating API calls.
// Enable by setting SHOPLEDGER_PIN in the environment. When unset, the app
// behaves exactly as before (local/trusted deployment).

exports.isEnabled = function () {
  return !!process.env.SHOPLEDGER_PIN;
};

exports.checkPin = function (req) {
  if (!exports.isEnabled()) return true;
  var pin = process.env.SHOPLEDGER_PIN;
  var header = null;
  if (req.get) header = req.get('x-shop-pin');
  if (!header && req.headers && req.headers['x-shop-pin']) header = req.headers['x-shop-pin'];
  if (header && header === pin) return true;
  if (req.query && req.query.pin === pin) return true;
  if (req.body && String(req.body.pin || '') === pin) return true;
  return false;
};

exports.middleware = function (req, res, next) {
  if (!exports.isEnabled()) return next();
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (req.path === '/health' || req.path === '/api/health') return next();
  if (exports.checkPin(req)) return next();
  return res.status(401).json({ error: 'PIN required for this action (set SHOPLEDGER_PIN or send x-shop-pin header)' });
};
