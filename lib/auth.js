// Optional PIN protection for mutating API calls, now with multi-user roles.
// Enable via SHOPLEDGER_PIN (env super-admin) and/or DB users (admin/cashier
// with hashed PINs, managed via /api/users). When neither is set, the app
// behaves exactly as before (local/trusted deployment).

var crypto = require('crypto');

function hashPin(pin, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  var hash = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return salt + ':' + hash;
}

function verifyPin(pin, stored) {
  if (!stored || String(stored).indexOf(':') === -1) return false;
  var parts = String(stored).split(':');
  var candidate = crypto.scryptSync(String(pin), parts[0], 32).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(parts[1], 'hex'));
}

function extractPin(req) {
  if (!req) return '';
  var header = null;
  if (req.get) header = req.get('x-shop-pin');
  if (!header && req.headers && req.headers['x-shop-pin']) header = req.headers['x-shop-pin'];
  if (header) return String(header);
  if (req.query && req.query.pin) return String(req.query.pin);
  if (req.body && req.body.pin) return String(req.body.pin);
  return '';
}

exports.hashPin = hashPin;
exports.verifyPin = verifyPin;
exports.extractPin = extractPin;

exports.isEnabled = function (db) {
  if (process.env.SHOPLEDGER_PIN) return true;
  if (db && db.users) {
    return db.users.some(function (u) { return u.active !== false; });
  }
  return false;
};

// Resolve the caller from PIN: env PIN => super-admin; else DB user (hashed PIN).
exports.resolveUser = function (db, req) {
  var pin = extractPin(req);
  if (!pin) return null;
  if (process.env.SHOPLEDGER_PIN && pin === process.env.SHOPLEDGER_PIN) {
    return { name: 'Admin (env)', role: 'admin', env: true };
  }
  if (db && db.users) {
    for (var i = 0; i < db.users.length; i++) {
      var u = db.users[i];
      if (u.active === false) continue;
      if (verifyPin(pin, u.pinHash)) {
        return { id: u.id, name: u.name, role: u.role === 'admin' ? 'admin' : 'cashier' };
      }
    }
  }
  return null;
};

exports.checkPin = function (req, db) {
  if (!exports.isEnabled(db)) return true;
  return !!exports.resolveUser(db, req);
};

// Paths/methods cashiers may not perform (admins and the env PIN may).
// `db` is optional here (used only for the price-hike rule below).
exports.isAdminOnly = function (req, db) {
  var method = req.method || 'GET';
  var p = req.path || req.url || '';
  if (method === 'DELETE') return true;
  if (p.indexOf('/api/admin') === 0) return true;
  if (p === '/api/settings' && method === 'PUT') return true;
  if (p === '/api/expenses' && method === 'POST' && req.body && Number(req.body.amount || 0) > 5000) return true;
  if (p === '/api/users' && method === 'POST') return true;
  if (/^\/api\/products\/[^/]+$/.test(p) && method === 'PUT') {
    if (!req.body || req.body.price == null) return false;
    if (!db || !db.products) return false;
    var id = p.split('/')[3];
    var prod = null;
    db.products.forEach(function (x) { if (String(x.id) === String(id)) prod = x; });
    if (!prod || !(Number(prod.price) > 0)) return false;
    // Small edits are fine for cashiers; hikes over 10% need an admin.
    return Number(req.body.price) > Number(prod.price) * 1.1;
  }
  if (/^\/api\/coupons(\/|$)/.test(p) && (method === 'PUT' || method === 'DELETE')) return true;
  return false;
};

// Failed-PIN attempt lockout (per client key). Pure/testable with injected time.
exports.createAttemptLimiter = function (opts) {
  opts = opts || {};
  var max = opts.max || 5;
  var windowMs = opts.windowMs || 5 * 60 * 1000;
  var lockMs = opts.lockMs || 5 * 60 * 1000;
  var state = new Map();
  function entry(key, t) {
    var e = state.get(key);
    if (!e || t - e.windowStart >= windowMs) {
      e = { count: 0, windowStart: t, lockedUntil: 0 };
      state.set(key, e);
    }
    return e;
  }
  return {
    isLocked: function (key, now) {
      var t = now == null ? Date.now() : now;
      var e = state.get(key);
      return !!e && e.lockedUntil > t;
    },
    retryAfterMs: function (key, now) {
      var t = now == null ? Date.now() : now;
      var e = state.get(key);
      return e ? Math.max(0, e.lockedUntil - t) : 0;
    },
    recordFailure: function (key, now) {
      var t = now == null ? Date.now() : now;
      var e = entry(key, t);
      if (e.lockedUntil > t) return;
      e.count++;
      if (e.count >= max) e.lockedUntil = t + lockMs;
    },
    recordSuccess: function (key) { state.delete(key); },
    reset: function (key) { state.delete(key); }
  };
};

exports.createMiddleware = function (getDb) {
  var attempts = exports.createAttemptLimiter();
  return function (req, res, next) {
    var pathOnly = (req.path || req.url || '').split('?')[0];
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    if (pathOnly === '/health' || pathOnly === '/api/health' || pathOnly === '/api/auth/me') return next();
    var db = null;
    try { db = getDb ? getDb() : require('./store').read(); } catch (e) { db = null; }
    if (!exports.isEnabled(db)) return next();
    var attemptKey = req.ip || (req.headers && req.headers['x-forwarded-for']) || 'local';
    if (attempts.isLocked(attemptKey)) {
      var retrySec = Math.ceil(attempts.retryAfterMs(attemptKey) / 1000);
      return res.status(429).json({ error: 'Too many failed PIN attempts. Try again in ' + retrySec + 's.' });
    }
    var user = exports.resolveUser(db, req);
    if (!user) {
      attempts.recordFailure(attemptKey);
      return res.status(401).json({ error: 'PIN required for this action (send x-shop-pin header)' });
    }
    attempts.recordSuccess(attemptKey);
    // Bootstrap: while no admin exists (and no env PIN), a signed-in cashier
    // may create the first admin user — otherwise the shop could lock itself out.
    var hasAdmin = !!process.env.SHOPLEDGER_PIN ||
      (db && db.users && db.users.some(function (u) { return u.role === 'admin' && u.active !== false; }));
    var isBootstrap = !hasAdmin && pathOnly === '/api/users' && req.method === 'POST';
    if (user.role !== 'admin' && !isBootstrap && exports.isAdminOnly({ method: req.method, path: pathOnly, body: req.body }, db)) {
      return res.status(403).json({ error: 'This action needs an admin PIN (you are signed in as ' + user.name + ', cashier)' });
    }
    req.user = user;
    return next();
  };
};

exports.middleware = exports.createMiddleware();

// ---- User management (called from routes/manage.js) ----
exports.publicUser = function (u) {
  return { id: u.id, name: u.name, role: u.role === 'admin' ? 'admin' : 'cashier', active: u.active !== false };
};

exports.createUser = function (db, data) {
  data = data || {};
  var name = String(data.name || '').trim();
  if (!name) return { ok: false, error: 'User name is required' };
  var pin = String(data.pin || '');
  if (pin.length < 4) return { ok: false, error: 'PIN must be at least 4 characters' };
  var role = data.role === 'admin' ? 'admin' : 'cashier';
  if (!db.users) db.users = [];
  var dup = db.users.some(function (u) { return u.name.toLowerCase() === name.toLowerCase(); });
  if (dup) return { ok: false, error: 'User already exists: ' + name };
  var user = {
    id: db.nextUserId++,
    name: name,
    role: role,
    pinHash: hashPin(pin),
    active: true
  };
  db.users.push(user);
  return { ok: true, user: exports.publicUser(user) };
};

exports.updateUser = function (db, id, data) {
  data = data || {};
  if (!db.users) db.users = [];
  var user = null;
  db.users.forEach(function (u) { if (String(u.id) === String(id)) user = u; });
  if (!user) return { ok: false, error: 'User not found' };
  if (data.role != null) user.role = data.role === 'admin' ? 'admin' : 'cashier';
  if (data.active != null) user.active = !!data.active;
  if (data.pin != null && String(data.pin).length >= 4) user.pinHash = hashPin(String(data.pin));
  return { ok: true, user: exports.publicUser(user) };
};

exports.listUsers = function (db) {
  return (db.users || []).map(exports.publicUser);
};
