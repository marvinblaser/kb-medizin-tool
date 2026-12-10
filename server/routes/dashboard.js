// server/routes/dashboard.js
const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const log = require('../utils/logger');
const { openRdvForMachine, OPEN_RDV_FOR_CLIENT } = require('../utils/appointments');

// --- STATISTIQUES GLOBALES ---
router.get('/stats', requireAuth, (req, res) => {
  const today = new Date().toISOString().split('T')[0];

  // 1. TOTAL CLIENTS
  const sqlClients = `SELECT count(*) as count FROM clients WHERE (is_hidden = 0 OR is_hidden IS NULL)`;

  // 2. MAINTENANCES EXPIRÉES
  const sqlExpired = `
    SELECT count(*) as count 
    FROM client_equipment ce
    JOIN clients c ON ce.client_id = c.id
    LEFT JOIN equipment_catalog ec ON ce.equipment_id = ec.id
    WHERE ce.next_maintenance_date < ?
    AND (ec.is_secondary = 0 OR ec.is_secondary IS NULL)
    AND (ce.is_secondary = 0 OR ce.is_secondary IS NULL)
    AND (c.is_hidden = 0 OR c.is_hidden IS NULL)
    AND NOT EXISTS (
        SELECT 1 FROM appointments_history ah 
        WHERE ah.client_id = c.id AND ${openRdvForMachine('ce.next_maintenance_date')}
    )
  `;
  
  // 3. À FIXER / BIENTÔT
  const sqlWarning = `
    SELECT count(*) as count 
    FROM client_equipment ce
    JOIN clients c ON ce.client_id = c.id
    LEFT JOIN equipment_catalog ec ON ce.equipment_id = ec.id
    WHERE ce.next_maintenance_date >= ? AND ce.next_maintenance_date <= date('now', '+30 days')
    AND (ec.is_secondary = 0 OR ec.is_secondary IS NULL)
    AND (ce.is_secondary = 0 OR ce.is_secondary IS NULL)
    AND (c.is_hidden = 0 OR c.is_hidden IS NULL)
    AND NOT EXISTS (
        SELECT 1 FROM appointments_history ah 
        WHERE ah.client_id = c.id AND ${openRdvForMachine('ce.next_maintenance_date')}
    )
  `;
  
  // 4. CLIENTS À JOUR
  const sqlUpToDate = `
    SELECT count(DISTINCT c.id) as count 
    FROM clients c
    WHERE (c.is_hidden = 0 OR c.is_hidden IS NULL)
    AND NOT EXISTS (
        SELECT 1 FROM client_equipment ce
        LEFT JOIN equipment_catalog ec ON ce.equipment_id = ec.id
        WHERE ce.client_id = c.id 
        AND ce.next_maintenance_date < date('now', '+30 days')
        AND (ec.is_secondary = 0 OR ec.is_secondary IS NULL)
        AND (ce.is_secondary = 0 OR ce.is_secondary IS NULL)
    )
  `;

  // 5. TOTAL MACHINES ACTIVES
  const sqlEquip = `
    SELECT count(*) as count 
    FROM client_equipment ce
    JOIN clients c ON ce.client_id = c.id
    LEFT JOIN equipment_catalog ec ON ce.equipment_id = ec.id
    WHERE (c.is_hidden = 0 OR c.is_hidden IS NULL)
    AND (ec.is_secondary = 0 OR ec.is_secondary IS NULL)
    AND (ce.is_secondary = 0 OR ce.is_secondary IS NULL)
  `;

  Promise.all([
    new Promise(res => db.get(sqlClients, [], (err, row) => res(row ? row.count : 0))),
    new Promise(res => db.get(sqlExpired, [today], (err, row) => res(row ? row.count : 0))),
    new Promise(res => db.get(sqlWarning, [today], (err, row) => res(row ? row.count : 0))),
    new Promise(res => db.get(sqlUpToDate, [], (err, row) => res(row ? row.count : 0))),
    new Promise(res => db.get(sqlEquip, [], (err, row) => res(row ? row.count : 0)))
  ]).then(results => {
    res.json({
        totalClients: results[0],
        expiredMaintenances: results[1],
        soonMaintenances: results[2],
        clientsUpToDate: results[3],
        equipmentInstalled: results[4]
    });
  }).catch(e => res.status(500).json({error: e.message}));
});

// --- LISTES DÉTAILLÉES (POPUP) ---
router.get('/details', requireAuth, (req, res) => {
    const type = req.query.type; 
    const baseQuery = `
        SELECT ce.*, c.cabinet_name, c.city, ec.name as catalog_name, ec.brand 
        FROM client_equipment ce
        JOIN clients c ON ce.client_id = c.id
        LEFT JOIN equipment_catalog ec ON ce.equipment_id = ec.id
        WHERE ce.next_maintenance_date IS NOT NULL
        AND (ec.is_secondary = 0 OR ec.is_secondary IS NULL)
        AND (ce.is_secondary = 0 OR ce.is_secondary IS NULL)
        AND (c.is_hidden = 0 OR c.is_hidden IS NULL)
        AND NOT EXISTS (
            SELECT 1 FROM appointments_history ah 
            WHERE ah.client_id = c.id AND ${openRdvForMachine('ce.next_maintenance_date')}
        )
    `;

    let query = "";
    if (type === 'expired') {
        query = baseQuery + ` AND ce.next_maintenance_date < date('now') ORDER BY ce.next_maintenance_date ASC`;
    } else if (type === 'warning') {
        query = baseQuery + ` AND ce.next_maintenance_date >= date('now') AND ce.next_maintenance_date <= date('now', '+30 days') ORDER BY ce.next_maintenance_date ASC`;
    } else {
        return res.json([]);
    }

    db.all(query, [], (err, rows) => {
        if (err) return res.status(500).json({error: err.message});
        res.json(rows);
    });
});

// --- PROCHAINS RDV ---
router.get('/upcoming-appointments', requireAuth, (req, res) => {
    const sql = `
        SELECT ah.id as appointment_id, ah.appointment_date, ah.client_id, 
               c.cabinet_name, c.city,
               (SELECT group_concat(u.name, ', ') 
                FROM appointment_technicians at 
                JOIN users u ON at.user_id = u.id 
                WHERE at.appointment_id = ah.id) as technician_names
        FROM appointments_history ah
        JOIN clients c ON ah.client_id = c.id
        WHERE ah.appointment_date >= date('now')
        ORDER BY ah.appointment_date ASC
    `;
    db.all(sql, [], (err, rows) => err ? res.status(500).json({error: err.message}) : res.json(rows));
});

// --- CLIENTS À CONTACTER ---
router.get('/clients-to-contact', requireAuth, (req, res) => {
    const sql = `
        SELECT c.id, c.cabinet_name, c.city, c.phone, 
               MIN(ce.next_maintenance_date) as maintenance_due_date
        FROM clients c
        JOIN client_equipment ce ON c.id = ce.client_id
        LEFT JOIN equipment_catalog ec ON ce.equipment_id = ec.id
        WHERE ce.next_maintenance_date <= date('now', '+30 days')
        AND (c.is_hidden = 0 OR c.is_hidden IS NULL)
        AND (ec.is_secondary = 0 OR ec.is_secondary IS NULL)
        AND (ce.is_secondary = 0 OR ce.is_secondary IS NULL)
        AND NOT EXISTS (
            SELECT 1 FROM appointments_history ah 
            WHERE ah.client_id = c.id AND ${openRdvForMachine('ce.next_maintenance_date')}
        )
        GROUP BY c.id
        ORDER BY maintenance_due_date ASC
    `;
    db.all(sql, [], (err, rows) => err ? res.status(500).json({error: err.message}) : res.json(rows));
});

// --- DONNÉES CARTE ---
router.get('/clients-map', requireAuth, (req, res) => {
    const sql = `
        SELECT 
            c.id, c.cabinet_name, c.contact_name, c.latitude, c.longitude, c.city, c.canton, c.address, c.postal_code, c.phone,
            
            CASE 
                -- 1. Client masqué manuellement
                WHEN c.is_hidden = 1 THEN 'ghost'
                
                -- 2. RDV Planifié
                WHEN EXISTS (
                    SELECT 1 FROM appointments_history ah 
                    WHERE ah.client_id = c.id AND ${OPEN_RDV_FOR_CLIENT}
                ) THEN 'planned'
                
                -- 3. Urgence sur machine active
                WHEN EXISTS (
                    SELECT 1 FROM client_equipment ce 
                    JOIN equipment_catalog ec ON ce.equipment_id = ec.id
                    WHERE ce.client_id = c.id 
                    AND ce.next_maintenance_date < date('now')
                    AND (ec.is_secondary = 0 OR ec.is_secondary IS NULL)
                    AND (ce.is_secondary = 0 OR ce.is_secondary IS NULL)
                ) THEN 'expired'
                
                -- 4. Bientôt sur machine active
                WHEN EXISTS (
                    SELECT 1 FROM client_equipment ce 
                    JOIN equipment_catalog ec ON ce.equipment_id = ec.id
                    WHERE ce.client_id = c.id 
                    AND ce.next_maintenance_date <= date('now', '+30 days')
                    AND ce.next_maintenance_date >= date('now')
                    AND (ec.is_secondary = 0 OR ec.is_secondary IS NULL)
                    AND (ce.is_secondary = 0 OR ce.is_secondary IS NULL)
                ) THEN 'warning'

                -- 5. Le client a au moins une machine active valide (OK)
                WHEN EXISTS (
                    SELECT 1 FROM client_equipment ce 
                    JOIN equipment_catalog ec ON ce.equipment_id = ec.id
                    WHERE ce.client_id = c.id 
                    AND (ec.is_secondary = 0 OR ec.is_secondary IS NULL)
                    AND (ce.is_secondary = 0 OR ce.is_secondary IS NULL)
                ) THEN 'ok'
                
                -- 6. Le client est nouveau et n'a aucune machine (OK par défaut)
                WHEN NOT EXISTS (
                    SELECT 1 FROM client_equipment ce WHERE ce.client_id = c.id
                ) THEN 'ok'
                
                -- 7. SINON : Il n'a QUE des machines secondaires
                ELSE 'ghost'
            END as status

        FROM clients c
        WHERE c.latitude IS NOT NULL AND c.longitude IS NOT NULL
    `;
    db.all(sql, [], (err, rows) => err ? res.status(500).json({error: err.message}) : res.json(rows));
});

// ── ALERTES CROSS-MODULES (RMAs, Prêts, Rapports) ─────────────────────────────
router.get('/alerts', requireAuth, (req, res) => {
  Promise.all([
    // RMAs actifs (non archivés)
    new Promise(r => db.get(
      `SELECT COUNT(*) as count FROM rmas WHERE status != 'Archives'`,
      [], (_, row) => r(row?.count || 0))),
    // RMAs dépassant leur échéance
    new Promise(r => db.get(
      `SELECT COUNT(*) as count FROM rmas WHERE status != 'Archives' AND due_date IS NOT NULL AND due_date < date('now')`,
      [], (_, row) => r(row?.count || 0))),
    // Liste RMAs urgents (dépassés ou dans les 7 prochains jours)
    new Promise(r => db.all(`
      SELECT r.id, r.rma_number, r.due_date, r.status, r.supplier_name,
        c.cabinet_name, ec.name as equipment_name
      FROM rmas r
      LEFT JOIN clients c ON r.client_id = c.id
      LEFT JOIN equipment_catalog ec ON r.equipment_id = ec.id
      WHERE r.status != 'Archives' AND r.due_date IS NOT NULL
        AND r.due_date <= date('now', '+7 days')
      ORDER BY r.due_date ASC LIMIT 6`,
      [], (_, rows) => r(rows || []))),
    // Prêts actifs
    new Promise(r => db.get(
      `SELECT COUNT(*) as count FROM loans WHERE status = 'En cours'`,
      [], (_, row) => r(row?.count || 0))),
    // Prêts en retard
    new Promise(r => db.get(
      `SELECT COUNT(*) as count FROM loans WHERE status = 'En cours' AND expected_return_date IS NOT NULL AND expected_return_date < date('now')`,
      [], (_, row) => r(row?.count || 0))),
    // Liste prêts en retard
    new Promise(r => db.all(`
      SELECT l.id, l.start_date, l.expected_return_date,
        d.name as device_name, d.brand as device_brand, c.cabinet_name
      FROM loans l
      LEFT JOIN loan_devices d ON l.device_id = d.id
      LEFT JOIN clients c ON l.client_id = c.id
      WHERE l.status = 'En cours' AND l.expected_return_date IS NOT NULL
        AND l.expected_return_date < date('now')
      ORDER BY l.expected_return_date ASC LIMIT 6`,
      [], (_, rows) => r(rows || []))),
    // Rapports soumis en attente de validation
    new Promise(r => db.get(
      `SELECT COUNT(*) as count FROM reports WHERE status = 'submitted'`,
      [], (_, row) => r(row?.count || 0))),
  ]).then(([rmasActive, rmasOverdue, rmasUrgent, loansActive, loansOverdue, loansOverdueList, reportsPending]) => {
    res.json({ rmasActive, rmasOverdue, rmasUrgent, loansActive, loansOverdue, loansOverdueList, reportsPending });
  }).catch(e => res.status(500).json({ error: e.message }));
});

module.exports = router;