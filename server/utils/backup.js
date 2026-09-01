// server/utils/backup.js
// Sauvegarde de la base SQLite via VACUUM INTO : produit un instantané
// cohérent même si le serveur écrit pendant la copie (contrairement à une
// copie brute du fichier). Utilisé par le cron quotidien et par le script
// manuel scripts/tools/backup.js.

const path = require('path');
const fs = require('fs');

const BACKUP_DIR = path.join(__dirname, '../../backups');
const RETENTION_DAYS = 7; // Nombre de jours de sauvegardes conservées

// Supprime les sauvegardes plus vieilles que RETENTION_DAYS
function cleanOldBackups() {
  fs.readdir(BACKUP_DIR, (err, files) => {
    if (err) return console.error('[backup] Erreur lecture dossier :', err.message);
    const maxAge = RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const now = Date.now();
    files.forEach((file) => {
      const filePath = path.join(BACKUP_DIR, file);
      fs.stat(filePath, (err, stats) => {
        if (err) return;
        if (now - stats.mtime.getTime() > maxAge) {
          fs.unlink(filePath, (err) => {
            if (err) console.error(`[backup] Erreur suppression ${file}:`, err.message);
            else console.log(`[backup] Nettoyage : ${file} supprimé (> ${RETENTION_DAYS} jours).`);
          });
        }
      });
    });
  });
}

/**
 * Sauvegarde la base via une connexion sqlite3 ouverte.
 * @param {object} db - Instance sqlite3.Database
 * @param {function} [cb] - callback(err, cheminDuFichier)
 */
function performBackup(db, cb = () => {}) {
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

  // Horodatage en heure de Paris (sv-SE donne "YYYY-MM-DD HH:MM:SS")
  const dateStr = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Paris' })
    .replace(' ', '_').replace(/:/g, '-');
  const destPath = path.join(BACKUP_DIR, `database_${dateStr}.db`);

  // VACUUM INTO refuse d'écraser un fichier existant
  if (fs.existsSync(destPath)) return cb(null, destPath);

  db.run('VACUUM INTO ?', [destPath], (err) => {
    if (err) {
      console.error('[backup] ERREUR DE SAUVEGARDE :', err.message);
      return cb(err);
    }
    console.log(`✅ [backup] Sauvegarde réussie : ${path.basename(destPath)}`);
    cleanOldBackups();
    cb(null, destPath);
  });
}

module.exports = { performBackup, BACKUP_DIR, RETENTION_DAYS };
