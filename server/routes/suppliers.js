// server/routes/suppliers.js
// Fournisseurs (table suppliers, migration 032), utilisés par les RMA (rmas.supplier_name).
// Lecture : tout le staff (formulaires et filtres RMA). Écriture : admin uniquement.
//
// Les RMA référencent le fournisseur par son NOM (texte) :
//  - renommer un fournisseur renomme aussi ses RMA, sinon ils sortiraient des filtres ;
//  - un fournisseur utilisé par des RMA ne peut pas être supprimé : on le désactive
//    (il disparaît des nouveaux RMA mais reste affiché sur les anciens).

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

const SELECT_WITH_COUNT = `
  SELECT s.*, (SELECT COUNT(*) FROM rmas r WHERE r.supplier_name = s.name COLLATE NOCASE) AS rma_count
  FROM suppliers s`;

const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

function validate(body) {
  if (!isNonEmptyString(body.name)) return { error: 'Nom requis.' };
  const name = body.name.trim();
  if (name.length > 80) return { error: 'Nom trop long (80 caractères max).' };
  const color = /^#[0-9a-fA-F]{6}$/.test(body.color || '') ? body.color : '#94a3b8';
  const email = clean(body.email);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'Email invalide.' };
  return {
    value: {
      name, color, email,
      phone: clean(body.phone),
      notes: clean(body.notes),
      is_active: body.is_active === false || body.is_active === 0 || body.is_active === '0' ? 0 : 1,
      sort_order: toInt(body.sort_order, 0),
    },
  };
}

// ── GET /api/suppliers
router.get('/', requireStaff, async (req, res, next) => {
  try {
    res.json(await all(`${SELECT_WITH_COUNT} ORDER BY s.sort_order ASC, s.name COLLATE NOCASE ASC`));
  } catch (err) { next(err); }
});

// ── POST /api/suppliers
router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const v = validate(req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    const s = v.value;
    const dup = await get('SELECT id FROM suppliers WHERE name = ? COLLATE NOCASE', [s.name]);
    if (dup) return res.status(409).json({ error: `Le fournisseur « ${s.name} » existe déjà.` });
    const r = await run(
      'INSERT INTO suppliers (name, color, email, phone, notes, is_active, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [s.name, s.color, s.email, s.phone, s.notes, s.is_active, s.sort_order]);
    log.create(req, 'fournisseur', r.lastID, s.name);
    res.json({ id: r.lastID });
  } catch (err) { next(err); }
});

// ── PUT /api/suppliers/:id
router.put('/:id', requireAdmin, async (req, res, next) => {
  try {
    const id = toInt(req.params.id);
    const old = await get('SELECT * FROM suppliers WHERE id = ?', [id]);
    if (!old) return res.status(404).json({ error: 'Fournisseur introuvable.' });
    const v = validate(req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    const s = v.value;
    const dup = await get('SELECT id FROM suppliers WHERE name = ? COLLATE NOCASE AND id != ?', [s.name, id]);
    if (dup) return res.status(409).json({ error: `Le fournisseur « ${s.name} » existe déjà.` });

    const renamed = old.name !== s.name;
    await run('BEGIN');
    try {
      await run(
        'UPDATE suppliers SET name=?, color=?, email=?, phone=?, notes=?, is_active=?, sort_order=? WHERE id=?',
        [s.name, s.color, s.email, s.phone, s.notes, s.is_active, s.sort_order, id]);
      let moved = 0;
      if (renamed) {
        const r = await run('UPDATE rmas SET supplier_name = ? WHERE supplier_name = ? COLLATE NOCASE', [s.name, old.name]);
        moved = r.changes || 0;
      }
      await run('COMMIT');
      const parts = [];
      if (renamed) parts.push(`« ${old.name} » → « ${s.name} » (${moved} RMA mis à jour)`);
      if (old.is_active !== s.is_active) parts.push(s.is_active ? 'réactivé' : 'désactivé');
      log.update(req, 'fournisseur', id, parts.length ? `${s.name} : ${parts.join(', ')}` : s.name);
      res.json({ success: true, rmas_renamed: moved });
    } catch (e) {
      await run('ROLLBACK').catch(() => {});
      throw e;
    }
  } catch (err) { next(err); }
});

// ── DELETE /api/suppliers/:id
router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    const id = toInt(req.params.id);
    const s = await get(`${SELECT_WITH_COUNT} WHERE s.id = ?`, [id]);
    if (!s) return res.status(404).json({ error: 'Fournisseur introuvable.' });
    if (s.rma_count > 0) {
      return res.status(409).json({
        error: `« ${s.name} » est utilisé par ${s.rma_count} RMA : désactivez-le plutôt que de le supprimer.`,
      });
    }
    await run('DELETE FROM suppliers WHERE id = ?', [id]);
    log.delete(req, 'fournisseur', id, s.name);
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
