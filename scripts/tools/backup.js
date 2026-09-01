// scripts/tools/backup.js
// Sauvegarde MANUELLE de la base : node scripts/tools/backup.js
//
// NB : une sauvegarde automatique tourne déjà chaque jour via le cron du
// serveur (voir server/cron.js). Ce script sert pour les sauvegardes à la
// demande (avant une manipulation risquée, par exemple).
// La logique commune (VACUUM INTO + rétention) vit dans server/utils/backup.js.

require('dotenv').config();
const path = require('path');
const sqlite3 = require('sqlite3');
const { performBackup } = require('../../server/utils/backup');

const dbPath = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(__dirname, '../../server/database.db');

console.log('Démarrage du processus de sauvegarde...');
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('ERREUR : impossible d\'ouvrir la base :', err.message);
    process.exit(1);
  }
  performBackup(db, (err) => {
    db.close();
    process.exit(err ? 1 : 0);
  });
});
