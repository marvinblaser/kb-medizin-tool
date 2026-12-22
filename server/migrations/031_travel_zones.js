// server/migrations/031_travel_zones.js
// Rend les frais de déplacement par zone gérables depuis l'admin (onglet « Déplacements »)
// au lieu d'être figés dans public/js/reports.js et public/js/report-view.js.
// Seed avec les 4 zones jusque-là codées en dur pour garder un comportement identique.
// Les rapports existants stockent leur montant dans reports.travel_costs : rien n'y est touché.

const SEED = [
  { label: 'Zone 1', amount: 50,  cantons: 'BS,BL' },
  { label: 'Zone 2', amount: 75,  cantons: 'AG,SO,JU' },
  { label: 'Zone 3', amount: 125, cantons: 'SH,ZH,BE,LU,NE,FR,ZG,UR,OW,NW,SZ' },
  { label: 'Zone 4', amount: 200, cantons: 'GE,VD,VS,TI,GR,SG,GL,TG,AI,AR' },
];

module.exports = {
  id: '031_travel_zones',
  up(db, callback) {
    db.run(
      `CREATE TABLE IF NOT EXISTS travel_zones (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        label      TEXT NOT NULL,
        amount     REAL NOT NULL DEFAULT 0,
        cantons    TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0
      )`,
      (err) => {
        if (err) return callback(err);
        db.get('SELECT COUNT(*) AS cnt FROM travel_zones', (err, row) => {
          if (err) return callback(err);
          if (row && row.cnt > 0) return callback(null); // déjà rempli : on ne touche à rien
          const stmt = db.prepare('INSERT INTO travel_zones (label, amount, cantons, sort_order) VALUES (?, ?, ?, ?)');
          SEED.forEach((z, i) => stmt.run(z.label, z.amount, z.cantons, i + 1));
          stmt.finalize((err) => callback(err || null));
        });
      }
    );
  }
};
