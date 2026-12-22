// server/routes/travel-zones.js
// Frais de déplacement par zone (table travel_zones, migration 031).
// Lecture : tout le staff (formulaire de rapport, aperçu PDF). Écriture : admin uniquement.

const express = require('express');
const router  = express.Router();
const { db }  = require('../config/database');
const { requireAdmin, requireStaff } = require('../middleware/auth');
const { toInt, isNonEmptyString } = require('../utils/validators');
const log = require('../utils/logger');

const run = (sql, p = []) => new Promise((res, rej) =>
  db.run(sql, p, function (err) { err ? rej(err) : res(this); }));
const all = (sql, p = []) => new Promise((res, rej) =>
  db.all(sql, p, (err, rows) => err ? rej(err) : res(rows)));
const get = (sql, p = []) => new Promise((res, rej) =>
  db.get(sql, p, (err, row) => err ? rej(err) : res(row)));

// Les 26 cantons proposés dans le formulaire de rapport
const CANTONS = ['AG','AI','AR','BE','BL','BS','FR','GE','GL','GR','JU','LU','NE',
                 'NW','OW','SG','SH','SO','SZ','TG','TI','UR','VD','VS','ZG','ZH'];

const splitCantons = (s) => String(s || '').split(',').map(c => c.trim().toUpperCase()).filter(Boolean);
const toDto = (r) => ({ id: r.id, label: r.label, amount: r.amount, cantons: splitCantons(r.cantons), sort_order: r.sort_order });

// Valide le corps d'une requête ; renvoie { error } ou { value }
async function validate(body, excludeId = null) {
  const label = isNonEmptyString(body.label) ? body.label.trim() : '';
  if (!label) return { error: 'Libellé requis.' };
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount < 0) return { error: 'Montant invalide.' };
  const raw = Array.isArray(body.cantons) ? body.cantons : splitCantons(body.cantons);
  const cantons = [...new Set(raw.map(c => String(c).trim().toUpperCase()).filter(Boolean))];
  const unknown = cantons.filter(c => !CANTONS.includes(c));
  if (unknown.length) return { error: `Canton(s) inconnu(s) : ${unknown.join(', ')}` };

  // Un canton ne peut appartenir qu'à une seule zone
  const others = await all('SELECT id, label, cantons FROM travel_zones WHERE id != ?', [excludeId || 0]);
  for (const o of others) {
    const clash = splitCantons(o.cantons).filter(c => cantons.includes(c));
    if (clash.length) return { error: `${clash.join(', ')} déjà rattaché(s) à « ${o.label} ».` };
  }
  const sort_order = toInt(body.sort_order, 0);
  return { value: { label, amount: Math.round(amount * 100) / 100, cantons: cantons.join(','), sort_order } };
}

// ── GET /api/travel-zones
router.get('/', requireStaff, async (req, res, next) => {
  try {
    const rows = await all('SELECT * FROM travel_zones ORDER BY sort_order ASC, amount ASC, id ASC');
    res.json(rows.map(toDto));
  } catch (err) { next(err); }
});

// ── POST /api/travel-zones
router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const v = await validate(req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    const { label, amount, cantons, sort_order } = v.value;
    const r = await run('INSERT INTO travel_zones (label, amount, cantons, sort_order) VALUES (?, ?, ?, ?)',
      [label, amount, cantons, sort_order]);
    log.create(req, 'déplacement', r.lastID, `${label} — ${amount} CHF (${cantons || 'aucun canton'})`);
    res.json({ id: r.lastID });
  } catch (err) { next(err); }
});

// ── PUT /api/travel-zones/:id
router.put('/:id', requireAdmin, async (req, res, next) => {
  try {
    const id = toInt(req.params.id);
    const existing = await get('SELECT * FROM travel_zones WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Zone introuvable.' });
    const v = await validate(req.body, id);
    if (v.error) return res.status(400).json({ error: v.error });
    const { label, amount, cantons, sort_order } = v.value;
    await run('UPDATE travel_zones SET label=?, amount=?, cantons=?, sort_order=? WHERE id=?',
      [label, amount, cantons, sort_order, id]);
    log.update(req, 'déplacement', id, `${label} — ${existing.amount} → ${amount} CHF (${cantons || 'aucun canton'})`);
    res.json({ success: true });
  } catch (err) { next(err); }
});

// ── DELETE /api/travel-zones/:id
router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    const id = toInt(req.params.id);
    const existing = await get('SELECT * FROM travel_zones WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Zone introuvable.' });
    await run('DELETE FROM travel_zones WHERE id = ?', [id]);
    log.delete(req, 'déplacement', id, `${existing.label} — ${existing.amount} CHF`);
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
module.exports.CANTONS = CANTONS;
