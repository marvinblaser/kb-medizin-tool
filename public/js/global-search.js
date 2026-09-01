// public/js/global-search.js
// Recherche globale — Ctrl+K (ou clic sur la loupe du header).
// S'auto-injecte sur toutes les pages, comme la cloche de notifications.

(function () {
  'use strict';

  const CATEGORIES = [
    { key: 'clients',   label: 'Clients',     icon: 'fa-users' },
    { key: 'equipment', label: 'Équipements', icon: 'fa-server' },
    { key: 'tickets',   label: 'Tickets',     icon: 'fa-ticket-alt' },
    { key: 'reports',   label: 'Rapports',    icon: 'fa-file-alt' },
    { key: 'rmas',      label: 'RMA',         icon: 'fa-wrench' },
    { key: 'loans',     label: 'Prêts',       icon: 'fa-hand-holding' },
    { key: 'materials', label: 'Matériel',    icon: 'fa-boxes' },
  ];

  let debounceTimer = null;
  let flatResults = [];   // liste à plat pour la navigation clavier
  let activeIndex = -1;
  let lastQuery = '';

  function esc(t) {
    if (!t) return '';
    const d = document.createElement('div');
    d.textContent = String(t);
    return d.innerHTML;
  }

  // ── Styles ────────────────────────────────────────────────────────────────
  function injectStyles() {
    if (document.getElementById('kb-search-styles')) return;
    const style = document.createElement('style');
    style.id = 'kb-search-styles';
    style.innerHTML = `
      .kb-search-btn {
        width: 36px; height: 36px;
        display: flex; align-items: center; justify-content: center;
        background: var(--bg-secondary, #f3f4f6);
        border: 1px solid var(--border-primary, #e5e7eb);
        border-radius: 8px;
        color: var(--text-secondary, #4b5563);
        cursor: pointer; font-size: 15px;
        flex-shrink: 0;
        transition: background .15s, color .15s;
      }
      .kb-search-btn:hover {
        background: var(--bg-tertiary, #e5e7eb);
        color: var(--color-primary, #2c5aa0);
      }
      .kb-search-overlay {
        position: fixed; inset: 0; z-index: 9998;
        background: rgba(15, 23, 42, .45);
        display: none;
      }
      .kb-search-overlay.open { display: block; }
      .kb-search-modal {
        position: fixed; z-index: 9999;
        top: 10vh; left: 50%; transform: translateX(-50%);
        width: min(640px, calc(100vw - 32px));
        max-height: 70vh;
        display: none; flex-direction: column;
        background: var(--bg-primary, #fff);
        border: 1px solid var(--border-primary, #e5e7eb);
        border-radius: 12px;
        box-shadow: 0 20px 50px rgba(0,0,0,.3);
        overflow: hidden;
      }
      .kb-search-modal.open { display: flex; }
      .kb-search-input-wrap {
        display: flex; align-items: center; gap: 10px;
        padding: 14px 16px;
        border-bottom: 1px solid var(--border-primary, #e5e7eb);
        color: var(--text-tertiary, #9ca3af);
      }
      .kb-search-input-wrap input {
        flex: 1; border: none; outline: none; background: transparent;
        font-size: 15px; color: var(--text-primary, #111827);
      }
      .kb-search-kbd {
        font-size: 11px; padding: 2px 6px; border-radius: 4px;
        border: 1px solid var(--border-primary, #e5e7eb);
        color: var(--text-tertiary, #9ca3af);
      }
      .kb-search-results { overflow-y: auto; padding: 6px 0; }
      .kb-search-cat {
        padding: 8px 16px 4px;
        font-size: 11px; font-weight: 700; text-transform: uppercase;
        letter-spacing: .05em;
        color: var(--text-tertiary, #9ca3af);
      }
      .kb-search-item {
        display: flex; align-items: center; gap: 12px;
        padding: 8px 16px; cursor: pointer;
        color: var(--text-primary, #111827);
      }
      .kb-search-item.active,
      .kb-search-item:hover { background: var(--bg-secondary, #f3f4f6); }
      .kb-search-item i {
        width: 18px; text-align: center;
        color: var(--text-tertiary, #9ca3af); font-size: 13px;
        flex-shrink: 0;
      }
      .kb-search-item-body { min-width: 0; }
      .kb-search-item-label {
        font-size: 14px; font-weight: 600;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .kb-search-item-sub {
        font-size: 12px; color: var(--text-tertiary, #9ca3af);
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .kb-search-empty {
        padding: 28px 16px; text-align: center;
        color: var(--text-tertiary, #9ca3af); font-size: 13px;
      }
    `;
    document.head.appendChild(style);
  }

  // ── Bouton loupe dans le header ───────────────────────────────────────────
  function injectButton() {
    if (document.getElementById('kb-search-btn')) return;
    const target = document.querySelector('.page-header .header-actions-group')
                || document.querySelector('.rma-topbar-actions')
                || document.querySelector('.topbar-right')
                || document.querySelector('.page-header');
    if (!target) return;
    const btn = document.createElement('button');
    btn.id = 'kb-search-btn';
    btn.className = 'kb-search-btn';
    btn.title = 'Recherche globale (Ctrl+K)';
    btn.innerHTML = '<i class="fas fa-search"></i>';
    btn.onclick = () => openSearch();
    target.appendChild(btn);
  }

  // ── Modal ─────────────────────────────────────────────────────────────────
  function injectModal() {
    if (document.getElementById('kb-search-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'kb-search-overlay';
    overlay.className = 'kb-search-overlay';
    overlay.onclick = () => closeSearch();
    document.body.appendChild(overlay);

    const modal = document.createElement('div');
    modal.id = 'kb-search-modal';
    modal.className = 'kb-search-modal';
    modal.innerHTML = `
      <div class="kb-search-input-wrap">
        <i class="fas fa-search"></i>
        <input id="kb-search-input" type="text"
          placeholder="Rechercher un client, ticket, rapport, n° de série…"
          autocomplete="off" spellcheck="false">
        <span class="kb-search-kbd">Échap</span>
      </div>
      <div class="kb-search-results" id="kb-search-results">
        <div class="kb-search-empty">Tapez au moins 2 caractères…</div>
      </div>
    `;
    document.body.appendChild(modal);

    const input = modal.querySelector('#kb-search-input');
    input.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => runSearch(input.value.trim()), 250);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.keyCode === 40) { e.preventDefault(); moveActive(1); }
      else if (e.key === 'ArrowUp' || e.keyCode === 38) { e.preventDefault(); moveActive(-1); }
      else if (e.key === 'Enter' || e.keyCode === 13) {
        e.preventDefault();
        goTo(activeIndex >= 0 ? activeIndex : 0);
      }
    });
  }

  function openSearch() {
    injectModal();
    document.getElementById('kb-search-overlay').classList.add('open');
    document.getElementById('kb-search-modal').classList.add('open');
    const input = document.getElementById('kb-search-input');
    input.select();
    input.focus();
  }

  function closeSearch() {
    const o = document.getElementById('kb-search-overlay');
    const m = document.getElementById('kb-search-modal');
    if (o) o.classList.remove('open');
    if (m) m.classList.remove('open');
  }

  function isOpen() {
    const m = document.getElementById('kb-search-modal');
    return m && m.classList.contains('open');
  }

  // Ouvre le résultat n° idx (nouvel onglet si le backend le demande —
  // dans ce cas la recherche reste ouverte pour enchaîner les consultations)
  function goTo(idx) {
    const item = flatResults[idx];
    if (!item) return;
    if (item.newTab) {
      window.open(item.link, '_blank');
    } else {
      window.location.href = item.link;
    }
  }
  window.kbSearchGo = goTo;

  // ── Recherche + rendu ─────────────────────────────────────────────────────
  async function runSearch(q) {
    const box = document.getElementById('kb-search-results');
    if (!box) return;
    lastQuery = q;
    if (q.length < 2) {
      flatResults = []; activeIndex = -1;
      box.innerHTML = '<div class="kb-search-empty">Tapez au moins 2 caractères…</div>';
      return;
    }
    try {
      const res = await fetch('/api/search?q=' + encodeURIComponent(q));
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (q !== lastQuery) return; // une frappe plus récente a pris le relais

      flatResults = []; activeIndex = -1;
      let html = '';
      for (const cat of CATEGORIES) {
        const items = data[cat.key] || [];
        if (!items.length) continue;
        html += `<div class="kb-search-cat">${cat.label}</div>`;
        for (const item of items) {
          const idx = flatResults.length;
          flatResults.push(item);
          html += `
            <div class="kb-search-item" data-idx="${idx}" onclick="kbSearchGo(${idx})">
              <i class="fas ${cat.icon}"></i>
              <div class="kb-search-item-body">
                <div class="kb-search-item-label">${esc(item.label)}</div>
                ${item.sub ? `<div class="kb-search-item-sub">${esc(item.sub)}</div>` : ''}
              </div>
            </div>`;
        }
      }
      box.innerHTML = html || '<div class="kb-search-empty">Aucun résultat pour « ' + esc(q) + ' »</div>';
    } catch {
      box.innerHTML = '<div class="kb-search-empty">Erreur de recherche</div>';
    }
  }

  function moveActive(delta) {
    if (!flatResults.length) return;
    activeIndex = (activeIndex + delta + flatResults.length) % flatResults.length;
    document.querySelectorAll('.kb-search-item').forEach((el) => {
      const on = Number(el.dataset.idx) === activeIndex;
      el.classList.toggle('active', on);
      if (on) el.scrollIntoView({ block: 'nearest' });
    });
  }

  // ── Raccourci clavier global ──────────────────────────────────────────────
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      isOpen() ? closeSearch() : openSearch();
    } else if (e.key === 'Escape' && isOpen()) {
      closeSearch();
    }
  });

  // ── Init ──────────────────────────────────────────────────────────────────
  function init() {
    injectStyles();
    injectButton();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
