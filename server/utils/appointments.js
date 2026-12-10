// server/utils/appointments.js
// Règle « Planifié » : un RDV compte tant qu'il est à venir, puis tant que
// le rapport de maintenance correspondant n'est pas validé.
// Les fragments SQL ci-dessous s'appliquent à `appointments_history ah`.

// Types de travaux qui constituent une maintenance (dates mises à jour à la validation)
const MAINTENANCE_TYPES = [
  "service d'entretien", 'service-wartung',
  'première validation', 'erste validierung',
  're-validation', 're-validierung',
];

// L'intervention peut avoir été avancée sans que le RDV soit déplacé
const EARLY_DAYS = 14;
// Un RDV passé ne couvre que les machines dues autour de sa date : un vieux RDV
// resté sans rapport ne doit pas masquer l'échéance de l'année suivante
const COVERAGE_DAYS = 90;

const typeFilter = MAINTENANCE_TYPES
  .map((t) => `rep.work_type LIKE '%${t.replace(/'/g, "''")}%'`)
  .join(' OR ');

const NO_VALIDATED_REPORT = `NOT EXISTS (
  SELECT 1 FROM reports rep
  WHERE rep.client_id = ah.client_id
    AND rep.status IN ('validated', 'archived')
    AND (${typeFilter})
    AND date(COALESCE(
          (SELECT MIN(NULLIF(work_date, '')) FROM report_technicians WHERE report_id = rep.id),
          NULLIF(rep.technician_signature_date, ''),
          rep.created_at
        )) >= date(ah.appointment_date, '-${EARLY_DAYS} days')
)`;

// RDV ouvert pour une machine donnée (dueDate = colonne de son échéance)
const openRdvForMachine = (dueDate) => `(
  ah.appointment_date >= date('now')
  OR (${dueDate} <= date(ah.appointment_date, '+${COVERAGE_DAYS} days') AND ${NO_VALIDATED_REPORT})
)`;

// RDV ouvert pour un client : un RDV passé ne compte que s'il reste une machine due
const OPEN_RDV_FOR_CLIENT = `(
  ah.appointment_date >= date('now')
  OR (${NO_VALIDATED_REPORT} AND EXISTS (
    SELECT 1 FROM client_equipment due
    LEFT JOIN equipment_catalog due_ec ON due.equipment_id = due_ec.id
    WHERE due.client_id = ah.client_id
      AND (due.is_secondary = 0 OR due.is_secondary IS NULL)
      AND (due_ec.is_secondary = 0 OR due_ec.is_secondary IS NULL)
      AND due.next_maintenance_date <= date('now', '+30 days')
      AND due.next_maintenance_date <= date(ah.appointment_date, '+${COVERAGE_DAYS} days')
  ))
)`;

// RDV à venir d'abord (le plus proche), sinon le RDV passé le plus récent
const RDV_ORDER = `(ah.appointment_date < date('now')),
  CASE WHEN ah.appointment_date < date('now') THEN -julianday(ah.appointment_date)
       ELSE julianday(ah.appointment_date) END`;

module.exports = { MAINTENANCE_TYPES, openRdvForMachine, OPEN_RDV_FOR_CLIENT, RDV_ORDER };
