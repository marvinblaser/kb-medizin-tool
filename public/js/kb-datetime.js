// public/js/kb-datetime.js
// Helpers de date partagés — fuseau de référence du site : Europe/Paris.
//
// Les timestamps générés par le serveur (created_at, updated_at, last_login_at…)
// sont stockés en UTC par SQLite au format "YYYY-MM-DD HH:MM:SS" sans marqueur
// de fuseau : kbParseDate les marque comme UTC avant parsing, sinon le
// navigateur les interprète en heure locale (décalage de 1-2h à l'affichage).
// Les dates saisies par les utilisateurs (rendez-vous, échéances) sont SANS
// heure ("YYYY-MM-DD") et passent telles quelles.

const KB_TZ = 'Europe/Paris';

function kbParseDate(v) {
  if (!v) return null;
  if (v instanceof Date) return v;
  let s = String(v);
  // Timestamp SQLite avec heure mais sans fuseau → c'est de l'UTC
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(s)) {
    s = s.replace(' ', 'T') + 'Z';
  }
  return new Date(s);
}

function kbFormatDate(v) {
  const d = kbParseDate(v);
  if (!d || isNaN(d)) return '—';
  return new Intl.DateTimeFormat('fr-CH', {
    day: '2-digit', month: '2-digit', year: 'numeric', timeZone: KB_TZ
  }).format(d);
}

function kbFormatDateTime(v) {
  const d = kbParseDate(v);
  if (!d || isNaN(d)) return '—';
  return new Intl.DateTimeFormat('fr-CH', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZone: KB_TZ
  }).format(d);
}

function kbTimeAgo(v) {
  const d = kbParseDate(v);
  if (!d || isNaN(d)) return '';
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1)   return "à l'instant";
  if (diffMin < 60)  return `il y a ${diffMin} min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24)    return `il y a ${diffH} h`;
  const diffD = Math.floor(diffH / 24);
  if (diffD < 7)     return `il y a ${diffD} j`;
  const diffW = Math.floor(diffD / 7);
  if (diffW < 5)     return `il y a ${diffW} sem.`;
  return `il y a ${Math.floor(diffD / 30)} mois`;
}
