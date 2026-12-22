// server/migrations/032_suppliers.js
// Fournisseurs gérables depuis l'admin (onglet « Fournisseurs ») au lieu de la liste
// Xion / Heinemann / Autre figée dans public/js/rmas.js et public/rmas.html.
// Les RMA gardent le NOM du fournisseur (rmas.supplier_name, TEXT) : pas de clé étrangère,
// aucune donnée RMA n'est modifiée ici. On ajoute aussi tout nom déjà présent dans les RMA
// pour qu'aucun fournisseur existant ne disparaisse des listes.

const SEED = [
  { name: 'Xion',      color: '#ef4444', sort_order: 1 },
  { name: 'Heinemann', color: '#3b82f6', sort_order: 2 },
  { name: 'Autre',     color: '#94a3b8', sort_order: 99 },
];

module.exports = {
  id: '032_suppliers',
  up(db, callback) {
    db.run(
      `CREATE TABLE IF NOT EXISTS suppliers (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
        color      TEXT NOT NULL DEFAULT '#94a3b8',
        email      TEXT,
        phone      TEXT,
        notes      TEXT,
        is_active  INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      (err) => {
        if (err) return callback(err);
        const stmt = db.prepare('INSERT OR IGNORE INTO suppliers (name, color, sort_order) VALUES (?, ?, ?)');
        SEED.forEach((s) => stmt.run(s.name, s.color, s.sort_order));
        stmt.finalize((err) => {
          if (err) return callback(err);
          // Noms déjà utilisés dans les RMA mais absents du seed
          db.run(
            `INSERT OR IGNORE INTO suppliers (name, sort_order)
             SELECT DISTINCT TRIM(supplier_name), 50 FROM rmas
             WHERE supplier_name IS NOT NULL AND TRIM(supplier_name) != ''`,
            (err) => callback(err || null)
          );
        });
      }
    );
  }
};
