// server/routes/search.js
// Recherche globale : clients, équipements (n° de série), tickets, rapports,
// RMAs, prêts et matériel — interrogés en parallèle, 5 résultats par catégorie.

const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireStaff } = require('../middleware/auth');

const LIMIT = 5;

const dbAll = (sql, params) => new Promise((resolve, reject) =>
  db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || []))
);

router.get('/', requireStaff, async (req, res, next) => {
  const q = (req.query.q || '').trim();
  if (q.length < 2) return res.json({});

  const like = `%${q}%`;

  try {
    const [clients, equipment, tickets, reports, rmas, loans, materials] = await Promise.all([
      dbAll(
        `SELECT id, cabinet_name, contact_name, city
         FROM clients
         WHERE cabinet_name LIKE ? OR contact_name LIKE ? OR city LIKE ? OR email LIKE ? OR phone LIKE ?
         ORDER BY cabinet_name LIMIT ${LIMIT}`,
        [like, like, like, like, like]
      ),
      dbAll(
        `SELECT ce.id, ce.serial_number, ec.brand, ec.name AS eq_name,
                c.id AS client_id, c.cabinet_name
         FROM client_equipment ce
         JOIN equipment_catalog ec ON ce.equipment_id = ec.id
         JOIN clients c ON ce.client_id = c.id
         WHERE ce.serial_number LIKE ? OR ec.name LIKE ? OR ec.brand LIKE ?
         ORDER BY ec.brand, ec.name LIMIT ${LIMIT}`,
        [like, like, like]
      ),
      dbAll(
        `SELECT t.id, t.title, t.status, c.cabinet_name
         FROM tickets t
         LEFT JOIN clients c ON t.client_id = c.id
         WHERE t.title LIKE ? OR t.description LIKE ? OR CAST(t.id AS TEXT) = ?
         ORDER BY t.created_at DESC LIMIT ${LIMIT}`,
        [like, like, q.replace('#', '')]
      ),
      dbAll(
        `SELECT id, report_number, cabinet_name, status, work_type
         FROM reports
         WHERE report_number LIKE ? OR cabinet_name LIKE ? OR work_type LIKE ?
         ORDER BY created_at DESC LIMIT ${LIMIT}`,
        [like, like, like]
      ),
      dbAll(
        `SELECT r.id, r.rma_number, r.title, r.status, c.cabinet_name
         FROM rmas r
         LEFT JOIN clients c ON r.client_id = c.id
         WHERE r.rma_number LIKE ? OR r.title LIKE ? OR r.description LIKE ?
         ORDER BY r.created_at DESC LIMIT ${LIMIT}`,
        [like, like, like]
      ),
      dbAll(
        `SELECT l.id, l.status, d.name AS device_name, d.brand, d.serial_number, c.cabinet_name
         FROM loans l
         LEFT JOIN loan_devices d ON l.device_id = d.id
         LEFT JOIN clients c ON l.client_id = c.id
         WHERE d.name LIKE ? OR d.brand LIKE ? OR d.serial_number LIKE ?
         ORDER BY l.created_at DESC LIMIT ${LIMIT}`,
        [like, like, like]
      ),
      dbAll(
        `SELECT id, name, product_code, unit_price
         FROM materials
         WHERE name LIKE ? OR product_code LIKE ?
         ORDER BY name LIMIT ${LIMIT}`,
        [like, like]
      ),
    ]);

    res.json({
      clients: clients.map((c) => ({
        label: c.cabinet_name,
        sub: [c.contact_name, c.city].filter(Boolean).join(' · '),
        link: `/clients.html?open=${c.id}`,
      })),
      equipment: equipment.map((e) => ({
        label: `${e.brand || ''} ${e.eq_name || ''}`.trim() + (e.serial_number ? ` — SN ${e.serial_number}` : ''),
        sub: e.cabinet_name,
        link: `/clients.html?open=${e.client_id}`,
      })),
      tickets: tickets.map((t) => ({
        label: `#${t.id} ${t.title}`,
        sub: [t.status, t.cabinet_name].filter(Boolean).join(' · '),
        link: `/tickets.html?open=${t.id}`,
      })),
      reports: reports.map((r) => ({
        label: `${r.report_number || `Rapport ${r.id}`} — ${r.cabinet_name}`,
        sub: [r.work_type, r.status].filter(Boolean).join(' · '),
        link: `/report-view.html?id=${r.id}`,
      })),
      rmas: rmas.map((r) => ({
        label: r.title || r.rma_number || `RMA ${r.id}`,
        sub: [r.rma_number, r.status, r.cabinet_name].filter(Boolean).join(' · '),
        link: `/rmas.html?open=${r.id}`,
      })),
      loans: loans.map((l) => ({
        label: `${l.brand || ''} ${l.device_name || 'Appareil'}`.trim() + (l.serial_number ? ` — SN ${l.serial_number}` : ''),
        sub: [l.status, l.cabinet_name].filter(Boolean).join(' · '),
        link: `/loans.html?open=${l.id}`,
      })),
      materials: materials.map((m) => ({
        label: m.name,
        sub: [m.product_code, m.unit_price ? `${m.unit_price.toFixed(2)} CHF` : null].filter(Boolean).join(' · '),
        link: '/admin.html',
      })),
    });
  } catch (err) { next(err); }
});

module.exports = router;
