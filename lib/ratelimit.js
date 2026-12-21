// Simple fixed-window rate limiter (in-memory, per-process).

exports.createFixedWindow = function (opts) {
  opts = opts || {};
  var limit = opts.limit || 60;
  var windowMs = opts.windowMs || 60000;
  var buckets = new Map();
  return {
    limit: limit,
    windowMs: windowMs,
    check: function (key, now) {
      var t = now == null ? Date.now() : now;
      var b = buckets.get(key);
      if (!b || t - b.start >= windowMs) {
        b = { start: t, count: 0 };
        buckets.set(key, b);
      }
      b.count++;
      var retryAfterMs = Math.max(0, b.start + windowMs - t);
      return { allowed: b.count <= limit, remaining: Math.max(0, limit - b.count), retryAfterMs: retryAfterMs, count: b.count };
    },
    reset: function (key) { buckets.delete(key); }
  };
};
