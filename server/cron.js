// server/cron.js
const { db } = require('./config/database');
const { openRdvForMachine } = require('./utils/appointments');

// Date "YYYY-MM-DD" dans le fuseau de référence du site (Europe/Paris).
// toISOString() donnerait la date UTC : fausse entre minuit et 1-2h du matin.
const parisDateStr = (d = new Date()) =>
    d.toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });

// ─── Persistance des dates de dernière exécution ─────────────────────────────
// Stockées dans app_settings (et non en mémoire) pour ne PAS renvoyer les
// mêmes notifications à chaque redémarrage du serveur.
const getSetting = (key, cb) => {
    db.get('SELECT value FROM app_settings WHERE key = ?', [key], (err, row) => {
        cb(err ? null : (row ? row.value : null));
    });
};

const setSetting = (key, value) => {
    db.run(
        `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)`,
        [key, value],
        (err) => { if (err) console.error(`[CRON] Erreur sauvegarde ${key}:`, err.message); }
    );
};

const checkExpirations = () => {
    const todayStr = parisDateStr();

    // Sécurité : on ne lance les alertes qu'une seule fois par jour (persisté en DB)
    getSetting('cron_last_expiration_check', (lastRunDate) => {
    if (lastRunDate === todayStr) return;

    console.log("⏳ [CRON] Vérification des expirations de machines...");

    // Petite fonction pour calculer les dates futures exactement
    const getTargetDate = (daysToAdd) => {
        const d = new Date();
        d.setDate(d.getDate() + daysToAdd);
        return parisDateStr(d);
    };

    const in30 = getTargetDate(30);
    const in7 = getTargetDate(7);
    const today = getTargetDate(0);

    // REQUÊTE INTELLIGENTE : 
    // - Cherche J-30, J-7 et Jour J
    // - Exclut les machines "Secondaires / Hors contrat"
    // - Exclut les clients masqués
    // - EXCLUT les machines couvertes par un RDV (à venir ou en attente de rapport)
    const sql = `
        SELECT 
            ce.id as equipment_id, 
            ce.next_maintenance_date, 
            c.id as client_id, 
            c.cabinet_name, 
            ec.name, 
            ec.brand
        FROM client_equipment ce
        JOIN clients c ON ce.client_id = c.id
        JOIN equipment_catalog ec ON ce.equipment_id = ec.id
        WHERE 
            (ce.is_secondary = 0 OR ce.is_secondary IS NULL)
            AND (ec.is_secondary = 0 OR ec.is_secondary IS NULL)
            AND (c.is_hidden = 0 OR c.is_hidden IS NULL)
            AND ce.next_maintenance_date IN (?, ?, ?)
            AND NOT EXISTS (
                SELECT 1 FROM appointments_history ah 
                WHERE ah.client_id = c.id AND ${openRdvForMachine('ce.next_maintenance_date')}
            )
    `;

    db.all(sql, [in30, in7, today], (err, rows) => {
        if (err) {
            console.error("Erreur Cron Expirations:", err.message);
            return;
        }

        if (rows && rows.length > 0) {
            // Qui reçoit les alertes ? Admins et Secrétariat
            db.all("SELECT id FROM users WHERE role IN ('admin', 'secretary', 'sales_director')", [], (err, users) => {
                if (err || !users) return;

                rows.forEach(row => {
                    let msg = "";
                    let type = "warning";

                    if (row.next_maintenance_date === in30) {
                        msg = `⏳ Dans 30 jours : Maintenance requise pour ${row.brand} ${row.name} chez ${row.cabinet_name}.`;
                    } else if (row.next_maintenance_date === in7) {
                        msg = `⚠️ Urgent (J-7) : Maintenance requise pour ${row.brand} ${row.name} chez ${row.cabinet_name}.`;
                    } else if (row.next_maintenance_date === today) {
                        msg = `❌ EXPIRÉ AUJOURD'HUI : ${row.brand} ${row.name} chez ${row.cabinet_name}. Aucun RDV fixé !`;
                        type = "error"; // Toast Rouge
                    }

                    // Envoi des notifications
                    users.forEach(u => {
                        db.run("INSERT INTO notifications (user_id, type, message, link) VALUES (?, ?, ?, ?)",
                            [u.id, type, msg, `/clients.html?open=${row.client_id}`]
                        );
                    });
                });
            });
        }

        setSetting('cron_last_expiration_check', todayStr); // Job fait pour aujourd'hui
        console.log(`✅ [CRON] Vérification terminée. ${rows ? rows.length : 0} alertes envoyées.`);
    });
    });
};

const checkLoanReminders = () => {
  const todayStr = parisDateStr();

  // Garde-fou journalier persisté : sans lui, les mêmes rappels partaient
  // à chaque passage horaire du setInterval (24 doublons par jour).
  getSetting('cron_last_loan_reminder', (lastRun) => {
  if (lastRun === todayStr) return;

  // J-3 : retour prévu dans 3 jours
  const in3Days = new Date();
  in3Days.setDate(in3Days.getDate() + 3);
  const in3Str = parisDateStr(in3Days);
 
  // Prêts en retard depuis exactement 7 jours (rappel hebdo)
  const minus7 = new Date();
  minus7.setDate(minus7.getDate() - 7);
 
  const sql = `
    SELECT l.id, l.expected_return_date, l.start_date,
      d.name as device_name, c.cabinet_name
    FROM loans l
    LEFT JOIN loan_devices d ON l.device_id = d.id
    LEFT JOIN clients c ON l.client_id = c.id
    WHERE l.status = 'En cours'
    AND (
      l.expected_return_date = ?
      OR l.expected_return_date = ?
      OR (l.expected_return_date < ? AND (CAST(julianday(?) - julianday(l.expected_return_date) AS INTEGER)) % 7 = 0)
    )
  `;
 
  db.all(sql, [in3Str, todayStr, todayStr, todayStr], (err, loans) => {
    if (err) return;
    setSetting('cron_last_loan_reminder', todayStr); // Job fait pour aujourd'hui
    if (!loans?.length) return;

    // Qui notifier : admins + secrétaires
    db.all("SELECT id FROM users WHERE role IN ('admin', 'secretary') AND is_active = 1", [], (err, users) => {
      if (err || !users?.length) return;
 
      loans.forEach(loan => {
        const isToday   = loan.expected_return_date === todayStr;
        const isIn3Days = loan.expected_return_date === in3Str;
        const isOverdue = loan.expected_return_date < todayStr;
 
        let msg = '';
        if (isToday) {
          msg = `🚨 Retour prévu AUJOURD'HUI : ${loan.device_name}${loan.cabinet_name ? ` chez ${loan.cabinet_name}` : ''}.`;
        } else if (isIn3Days) {
          msg = `🔔 Retour prévu dans 3 jours : ${loan.device_name}${loan.cabinet_name ? ` chez ${loan.cabinet_name}` : ''}.`;
        } else if (isOverdue) {
          const days = Math.floor((new Date() - new Date(loan.expected_return_date)) / 86400000);
          msg = `🚨 Appareil en retard depuis ${days} jours : ${loan.device_name}${loan.cabinet_name ? ` chez ${loan.cabinet_name}` : ''}.`;
        }
 
        if (msg) {
          users.forEach(u => {
            db.run(
              "INSERT INTO notifications (user_id, type, message, link) VALUES (?, 'warning', ?, '/loans.html')",
              [u.id, msg]
            );
          });
        }
      });
 
      console.log(`✅ [CRON] ${loans.length} rappel(s) prêt(s) envoyé(s).`);
    });
  });
  });
};

// ─── Escalade tickets (SLA) ────────────────────────────────────────────────────
const TICKET_SLA_HOURS = { 'Urgente': 4, 'Haute': 24, 'Normale': 72, 'Basse': 168 };
const ESCALATION_COOLDOWN_MS = 24 * 3600000; // pas de relance avant 24h

const checkTicketEscalation = () => {
    const sql = `
        SELECT t.id, t.title, t.priority, t.owner_id, t.created_at, t.last_escalated_at,
            (SELECT MAX(created_at) FROM ticket_comments WHERE ticket_id = t.id AND is_system = 0) as last_comment_at,
            (SELECT GROUP_CONCAT(user_id) FROM ticket_assignees WHERE ticket_id = t.id) as assignee_ids
        FROM tickets t
        WHERE t.status != 'Clôturé'
    `;

    db.all(sql, [], (err, rows) => {
        if (err || !rows || !rows.length) return;

        const now = Date.now();
        const toUtcDate = (s) => new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');

        const overdue = rows.filter((row) => {
            const thresholdH = TICKET_SLA_HOURS[row.priority];
            if (!thresholdH) return false;

            const lastActivity = toUtcDate(row.last_comment_at || row.created_at);
            const hoursSince = (now - lastActivity.getTime()) / 3600000;
            if (hoursSince < thresholdH) return false;

            if (row.last_escalated_at) {
                const sinceEscalation = now - toUtcDate(row.last_escalated_at).getTime();
                if (sinceEscalation < ESCALATION_COOLDOWN_MS) return false;
            }
            return true;
        });

        if (!overdue.length) return;

        db.all("SELECT id FROM users WHERE role IN ('admin', 'secretary') AND is_active = 1", [], (err, fallbackUsers) => {
            const fallbackIds = (fallbackUsers || []).map((u) => u.id);

            overdue.forEach((row) => {
                let recipients;
                if (row.owner_id) recipients = [row.owner_id];
                else if (row.assignee_ids) recipients = row.assignee_ids.split(',').map(Number);
                else recipients = fallbackIds;

                const msg = `⏰ Ticket en attente depuis plus de ${TICKET_SLA_HOURS[row.priority]}h (priorité ${row.priority}) : ${row.title}`;
                recipients.forEach((uid) => {
                    db.run("INSERT INTO notifications (user_id, type, message, link) VALUES (?, 'warning', ?, ?)",
                        [uid, msg, `/tickets.html?open=${row.id}`]);
                });

                db.run("UPDATE tickets SET last_escalated_at = datetime('now') WHERE id = ?", [row.id]);
            });

            console.log(`✅ [CRON] Escalade tickets : ${overdue.length} relance(s) envoyée(s).`);
        });
    });
};

// ─── Sauvegarde quotidienne de la base ───────────────────────────────────────
const { performBackup } = require('./utils/backup');

const checkDailyBackup = () => {
    const todayStr = parisDateStr();
    getSetting('cron_last_db_backup', (lastRun) => {
        if (lastRun === todayStr) return;
        console.log('⏳ [CRON] Sauvegarde quotidienne de la base...');
        performBackup(db, (err) => {
            if (err) return; // on retentera au prochain passage horaire
            setSetting('cron_last_db_backup', todayStr);
        });
    });
};

// ─── Sync Bexio ──────────────────────────────────────────────────────────────
const syncBexioIfNeeded = async () => {
    if (!process.env.BEXIO_API_TOKEN) return; // Token non configuré → skip

    const todayStr = parisDateStr();
    const lastBexioDate = await new Promise((res) => getSetting('cron_last_bexio_sync', res));
    if (lastBexioDate === todayStr) return; // Déjà fait aujourd'hui (persisté en DB)

    try {
        console.log('⏳ [CRON] Sync Bexio automatique...');
        const { syncBexio } = require('./routes/bexio');
        const result = await syncBexio();
        console.log(`✅ [CRON] Bexio sync : ${result.message}`);
        setSetting('cron_last_bexio_sync', todayStr);
    } catch (e) {
        console.error('❌ [CRON] Bexio sync échouée:', e.message);
    }
};

// ─── Init ────────────────────────────────────────────────────────────────────
const initCronJobs = () => {
    checkExpirations();
    checkDailyBackup(); // ← sauvegarde quotidienne (au démarrage si pas encore faite)
    syncBexioIfNeeded(); // ← sync au démarrage
    checkLoanReminders(); // ← sync au démarrage
    checkTicketEscalation(); // ← sync au démarrage

    // Vérifie toutes les heures
    setInterval(() => {
        checkExpirations();
        checkDailyBackup();
        syncBexioIfNeeded();
        checkLoanReminders(); // ← sync une fois par jour via l'intervalle horaire
        checkTicketEscalation();
    }, 3600000);
};

module.exports = { initCronJobs, checkTicketEscalation };