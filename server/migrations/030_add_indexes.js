// server/migrations/030_add_indexes.js
// Index sur les colonnes les plus consultées (filtres, jointures, tris).
// La base n'avait quasiment aucun index : tout passait en full scan.

module.exports = {
  up: (db, done) => {
    const indexes = [
      // Notifications : la cloche interroge (user_id, is_read) en permanence
      'CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications (user_id, is_read)',
      // Logs d'activité : listés par date, filtrés par utilisateur
      'CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON activity_logs (created_at)',
      'CREATE INDEX IF NOT EXISTS idx_activity_logs_user ON activity_logs (user_id)',
      // Équipements clients : cron des expirations + fiches clients
      'CREATE INDEX IF NOT EXISTS idx_client_equipment_client ON client_equipment (client_id)',
      'CREATE INDEX IF NOT EXISTS idx_client_equipment_next_maint ON client_equipment (next_maintenance_date)',
      // Tickets : filtres par statut + sous-requêtes commentaires/assignés
      'CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets (status)',
      'CREATE INDEX IF NOT EXISTS idx_ticket_comments_ticket ON ticket_comments (ticket_id)',
      'CREATE INDEX IF NOT EXISTS idx_ticket_assignees_ticket ON ticket_assignees (ticket_id)',
      // Rapports : listes filtrées par client/statut + tables liées
      'CREATE INDEX IF NOT EXISTS idx_reports_client ON reports (client_id)',
      'CREATE INDEX IF NOT EXISTS idx_reports_status ON reports (status)',
      'CREATE INDEX IF NOT EXISTS idx_report_materials_report ON report_materials (report_id)',
      'CREATE INDEX IF NOT EXISTS idx_report_technicians_report ON report_technicians (report_id)',
      'CREATE INDEX IF NOT EXISTS idx_report_equipment_report ON report_equipment (report_id)',
      'CREATE INDEX IF NOT EXISTS idx_report_stk_tests_report ON report_stk_tests (report_id)',
      // RMAs : kanban par statut + commentaires/pièces jointes
      'CREATE INDEX IF NOT EXISTS idx_rmas_status ON rmas (status)',
      'CREATE INDEX IF NOT EXISTS idx_rma_comments_rma ON rma_comments (rma_id)',
      'CREATE INDEX IF NOT EXISTS idx_rma_attachments_rma ON rma_attachments (rma_id)',
      // Rendez-vous : historique par client, cron par date
      'CREATE INDEX IF NOT EXISTS idx_appointments_client ON appointments_history (client_id)',
      'CREATE INDEX IF NOT EXISTS idx_appointments_date ON appointments_history (appointment_date)',
      // Prêts : cron des rappels filtre par statut
      'CREATE INDEX IF NOT EXISTS idx_loans_status ON loans (status)',
    ];

    let remaining = indexes.length;
    let failed = false;
    indexes.forEach((sql) => {
      db.run(sql, (err) => {
        if (failed) return;
        if (err) { failed = true; return done(err); }
        if (--remaining === 0) done();
      });
    });
  }
};
