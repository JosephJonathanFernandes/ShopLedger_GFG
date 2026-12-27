var express = require('express');
var store = require('../lib/store');
var agent = require('../lib/agent');
var automations = require('../lib/automations');

var router = express.Router();

function logAgent(db, entry) {
  if (!db.agentLog) db.agentLog = [];
  entry.ts = new Date().toISOString();
  db.agentLog.unshift(entry);
  if (db.agentLog.length > 200) db.agentLog = db.agentLog.slice(0, 200);
}

router.get('/agent/skills', function (req, res) {
  res.json({ skills: agent.listSkills() });
});

router.post('/agent/run', function (req, res) {
  var db = store.read();
  var body = req.body || {};
  var result = agent.runSkill(db, body.skill, body.args || {}, { confirm: !!body.confirm });
  logAgent(db, { via: 'run', skill: body.skill, mutating: !!result.mutating, needsConfirmation: !!result.needsConfirmation, ok: !!result.ok });
  if (result.mutating && result.ok) {
    store.appendAudit(db, 'AGENT_' + String(body.skill).toUpperCase(), result.text);
  }
  if (result.ok || result.needsConfirmation) store.write(db);
  res.status(result.ok ? 200 : 400).json(result);
});

router.post('/agent/chat', function (req, res) {
  var db = store.read();
  var body = req.body || {};
  // Direct skill execution when the client confirms a previous proposal.
  if (body.confirm && body.skill) {
    var direct = agent.runSkill(db, body.skill, body.args || {}, { confirm: true });
    logAgent(db, { via: 'chat-confirm', skill: body.skill, message: body.message || '', ok: !!direct.ok });
    if (direct.mutating && direct.ok) store.appendAudit(db, 'AGENT_' + String(body.skill).toUpperCase(), direct.text);
    if (direct.ok) store.write(db);
    return res.status(direct.ok ? 200 : 400).json(direct);
  }
  var result = agent.chat(db, body.message || '', { confirm: !!body.confirm, context: body.context || {} });
  logAgent(db, { via: 'chat', skill: result.skill, message: body.message || '', needsConfirmation: !!result.needsConfirmation, ok: !!result.ok });
  if (result.mutating && result.ok) {
    store.appendAudit(db, 'AGENT_' + String(result.skill).toUpperCase(), result.text);
  }
  store.write(db);
  res.json(result);
});

router.get('/agent/log', function (req, res) {
  var db = store.read();
  res.json((db.agentLog || []).slice(0, 50));
});

// ---- automations / notifications ----
router.get('/automations', function (req, res) {
  var db = store.read();
  res.json({ rules: automations.RULES, notifications: (db.notifications || []).slice(0, 100) });
});

router.post('/automations/run', async function (req, res) {
  var db = store.read();
  var result = automations.run(db);
  if (result.created.length) {
    store.appendAudit(db, 'AUTOMATIONS_RUN', result.created.length + ' new notification(s)');
  }
  store.write(db);
  if (result.created.length) {
    result.webhook = await require('../lib/webhook').notifyAlerts(db, result.created);
  }
  res.json(result);
});

router.post('/automations/:id/read', function (req, res) {
  var db = store.read();
  var found = null;
  (db.notifications || []).forEach(function (n) { if (String(n.id) === String(req.params.id)) { n.read = true; found = n; } });
  if (!found) return res.status(404).json({ error: 'Notification not found' });
  store.write(db);
  res.json(found);
});

module.exports = router;
