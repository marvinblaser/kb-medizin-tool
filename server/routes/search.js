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

  // Recherche mot à mot : chaque mot doit apparaître dans AU MOINS un des
  // champs, peu importe l'ordre et les espaces (les données contiennent
  // parfois des doubles espaces).
  const words = q.split(/\s+/).filter(Boolean).slice(0, 6);
  const whereWords = (cols) => ({
    clause: words.map(() => '(' + cols.map((c) => `${c} LIKE ?`).join(' OR ') + ')').join(' AND '),
    params: words.flatMap((w) => cols.map(() => `%${w}%`)),
  });

  try {
    const wClients   = whereWords(['cabinet_name', 'contact_name', 'city', 'email', 'phone']);
    const wEquipment = whereWords(['ce.serial_number', 'ec.name', 'ec.brand']);
    const wTickets   = whereWords(['t.title', 't.description']);
    const wReports   = whereWords(['report_number', 'cabinet_name', 'work_type']);
    const wRmas      = whereWords(['r.rma_number', 'r.title', 'r.description']);
    const wLoans     = whereWords(['d.name', 'd.brand', 'd.serial_number']);
    const wMaterials = whereWords(['name', 'product_code']);

    const [clients, equipment, tickets, reports, rmas, loans, materials] = await Promise.all([
      dbAll(
        `SELECT id, cabinet_name, contact_name, city
         FROM clients
         WHERE ${wClients.clause}
         ORDER BY cabinet_name LIMIT ${LIMIT}`,
        wClients.params
      ),
      dbAll(
        `SELECT ce.id, ce.serial_number, ec.brand, ec.name AS eq_name,
                c.id AS client_id, c.cabinet_name
         FROM client_equipment ce
         JOIN equipment_catalog ec ON ce.equipment_id = ec.id
         JOIN clients c ON ce.client_id = c.id
         WHERE ${wEquipment.clause}
         ORDER BY ec.brand, ec.name LIMIT ${LIMIT}`,
        wEquipment.params
      ),
      dbAll(
        `SELECT t.id, t.title, t.status, c.cabinet_name
         FROM tickets t
         LEFT JOIN clients c ON t.client_id = c.id
         WHERE (${wTickets.clause}) OR CAST(t.id AS TEXT) = ?
         ORDER BY t.created_at DESC LIMIT ${LIMIT}`,
        [...wTickets.params, q.replace('#', '')]
      ),
      dbAll(
        `SELECT id, report_number, cabinet_name, status, work_type
         FROM reports
         WHERE ${wReports.clause}
         ORDER BY created_at DESC LIMIT ${LIMIT}`,
        wReports.params
      ),
      dbAll(
        `SELECT r.id, r.rma_number, r.title, r.status, c.cabinet_name
         FROM rmas r
         LEFT JOIN clients c ON r.client_id = c.id
         WHERE ${wRmas.clause}
         ORDER BY r.created_at DESC LIMIT ${LIMIT}`,
        wRmas.params
      ),
      dbAll(
        `SELECT l.id, l.status, d.name AS device_name, d.brand, d.serial_number, c.cabinet_name
         FROM loans l
         LEFT JOIN loan_devices d ON l.device_id = d.id
         LEFT JOIN clients c ON l.client_id = c.id
         WHERE ${wLoans.clause}
         ORDER BY l.created_at DESC LIMIT ${LIMIT}`,
        wLoans.params
      ),
      dbAll(
        `SELECT id, name, product_code, unit_price
         FROM materials
         WHERE ${wMaterials.clause}
         ORDER BY name LIMIT ${LIMIT}`,
        wMaterials.params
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
        link: `/clients.html?open=${e.client_id}&eq=${e.id}`,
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
        newTab: true, // le rapport s'ouvre dans un nouvel onglet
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
        link: `/admin.html?tab=materials&hl=${m.id}`,
      })),
    });
  } catch (err) { next(err); }
});

module.exports = router;
