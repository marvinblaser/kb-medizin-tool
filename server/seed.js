// server/seed.js
// Initialisation d'une base neuve : `npm run init`
//
// Le schéma est UNIQUEMENT défini dans config/database.js + migrations/.
// Ce script se contente de : (1) créer le schéma via initDatabase(),
// (2) insérer les données de référence, (3) créer le compte admin.

require('dotenv').config();
const bcrypt = require('bcrypt');
const { db, initDatabase } = require('./config/database');

const SALT_ROUNDS = 12;

// --- DONNÉES DE RÉFÉRENCE ---
const SECTORS = ['ORL', 'Gynécologie', 'Stérilisation', 'Dermatologie', 'Médecine Générale', 'Ophtalmologie', 'Chirurgie Esthétique'];
const DEVICE_TYPES = ['Fauteuil d\'examen', 'Microscope', 'Autoclave', 'Laveur-Désinfecteur', 'Unité de consultation', 'Aspirateur chirurgical', 'Lampe scialytique', 'Colposcope'];

// Compte admin par défaut (surchargeable via .env)
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@kbmed.ch';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

const run = (sql, params = []) => new Promise((resolve, reject) =>
  db.run(sql, params, function (err) { err ? reject(err) : resolve(this); })
);
const get = (sql, params = []) => new Promise((resolve, reject) =>
  db.get(sql, params, (err, row) => err ? reject(err) : resolve(row))
);

async function seed() {
  console.log('🏗️  Initialisation de la base de données (schéma + migrations)...');
  await initDatabase(); // Schéma complet + rôles par défaut + migrations

  // Secteurs
  for (const s of SECTORS) {
    await run('INSERT OR IGNORE INTO sectors (name, slug) VALUES (?, ?)',
      [s, s.toLowerCase().replace(/[^a-z0-9]/g, '')]);
  }

  // Types d'appareils
  for (const t of DEVICE_TYPES) {
    await run('INSERT OR IGNORE INTO device_types (name) VALUES (?)', [t]);
  }

  // Compte admin (créé uniquement s'il n'existe pas)
  const existing = await get('SELECT id FROM users WHERE email = ?', [ADMIN_EMAIL]);
  if (existing) {
    console.log(`👤 Admin déjà existant : ${ADMIN_EMAIL} (aucune modification)`);
  } else {
    const hash = await bcrypt.hash(ADMIN_PASSWORD, SALT_ROUNDS);
    await run(
      'INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?, ?, ?, ?, 1)',
      ['Super Admin', ADMIN_EMAIL, hash, 'admin']
    );
    console.log(`👤 Admin créé : ${ADMIN_EMAIL}`);
    console.log('⚠️  Changez ce mot de passe immédiatement après la première connexion !');
  }

  console.log('🚀 Base de données prête !');
}

seed()
  .then(() => db.close())
  .catch((err) => {
    console.error('❌ Erreur seed :', err);
    process.exit(1);
  });
