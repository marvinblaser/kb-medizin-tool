// server/middleware/security.js

const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

// ─── Application de tous les middlewares de sécurité ──────────────────────────
function applySecurityMiddleware(app) {
  // Helmet : headers HTTP sécurisés
  app.use(
    helmet({
      contentSecurityPolicy: false // à activer plus tard (les handlers inline doivent d'abord être migrés)
    })
  );

  // ── Rate limiting ───────────────────────────────────────────────────────────
  // Les utilisateurs du bureau partagent la même IP publique : la limite API
  // globale est volontairement très large (anti-emballement, pas anti-usage).
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5000, // ~5,5 req/s en continu pour tout le bureau — jamais atteint en usage normal
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Trop de requêtes, veuillez réessayer dans quelques minutes.'
    }
  });

  // Login : seules les tentatives ÉCHOUÉES comptent. Un utilisateur qui se
  // connecte normalement n'est jamais impacté, même après 100 logins réussis.
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Trop de tentatives de connexion. Réessayez dans 15 minutes.'
    }
  });

  app.use('/api', apiLimiter);
  app.use('/api/auth/login', loginLimiter);
}

module.exports = { applySecurityMiddleware };
