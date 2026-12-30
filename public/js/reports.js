// public/js/reports.js

// CONFIGURATION
// Frais de déplacement par zone : gérés dans Admin > Déplacements (table travel_zones)
let TRAVEL_ZONES = []; // [{ id, label, amount, cantons: ["BS", ...] }]
async function loadTravelZones() {
  try {
    const res = await fetch("/api/travel-zones");
    if (res.ok) TRAVEL_ZONES = await res.json();
  } catch (e) { console.error("Zones de déplacement indisponibles", e); }
}
function travelAmountForCanton(canton) {
  if (!canton) return null;
  const z = TRAVEL_ZONES.find((t) => (t.cantons || []).includes(canton));
  return z ? Number(z.amount) : null;
}
const HOURLY_RATE = 160; // Tarif horaire en CHF (Modifiez cette valeur selon vos tarifs)
let currentPage = 1;
let currentStatusFilter = "draft";
let currentSortBy = "created_at";
let currentSortDir = "desc";
let currentArchiveSort = "client_asc";
let lastArchivedReports = [];
let currentUser = null;
let reportToDelete = null;
let clients = [],
  technicians = [],
  materials = [];
  let isProgrammaticChange = false; // <--- AJOUTEZ CETTE VARIABLE
  let currentClientHasContract = false;

document.addEventListener("DOMContentLoaded", async () => {
  await checkAuth();
  await updateBadges();

  // Chargements initiaux
  await Promise.all([loadClients(), loadTechnicians(), loadMaterials(), loadTravelZones()]);
  populateFilterSelects();

  // --- LOGIQUE DE REDIRECTION ---
  const urlParams = new URLSearchParams(window.location.search);
  const action = urlParams.get("action");

  if (action === "create") {
    const clientId = urlParams.get("client");
    const eqId = urlParams.get("eq");
    openReportModal();
    if (clientId) {
      const clientSelect = document.getElementById("client-select");
      clientSelect.value = clientId;
      await handleClientChange(clientId);
      if (eqId) {
        setTimeout(() => {
          const cb = document.getElementById(`rep-eq-${eqId}`);
          if (cb) {
            cb.checked = true;
            updateInstallationText();
          }
        }, 100);
      }
    }
    window.history.replaceState({}, document.title, "/reports.html");
    switchTab("draft", true);
} else if (urlParams.get('open')) {
  const openId = parseInt(urlParams.get('open'));
  window.history.replaceState({}, document.title, '/reports.html');
  switchTab(currentStatusFilter, false);
  if (openId) setTimeout(() => window.open(`/report-view.html?id=${openId}`, '_blank'), 300);
} else {
  switchTab(currentStatusFilter, false);
}

  // Event Listeners
  document
    .getElementById("add-report-btn")
    .addEventListener("click", () => openReportModal());
  document
    .getElementById("travel-canton")
    .addEventListener("change", updateTravelCost);
  document.getElementById("travel-costs").addEventListener("input", calculateTotal);
  document
    .getElementById("report-type")
    .addEventListener("change", updateReportTitleHeader);

    document.getElementById("report-language").addEventListener("change", async function () {
      // 1. On bloque le rechargement si c'est le système qui ouvre un brouillon
      if (isProgrammaticChange) return; 

      const clientId = document.getElementById("client-select").value;
      if (clientId) {
          await loadClientEquipmentForReport(clientId);
          updateInstallationText(); // Met à jour le texte du rapport avec la nouvelle langue !
      }
  });

  document.getElementById("global-search").addEventListener(
    "input",
    debounce(() => { currentPage = 1; loadReports(); }, 300)
  );

  // Filtres (type, client, auteur, période)
  ["filter-type", "filter-client", "filter-author", "filter-date-from", "filter-date-to"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("change", () => { currentPage = 1; loadReports(); });
  });

  document.getElementById("reset-filters-btn")?.addEventListener("click", () => {
    document.getElementById("filter-type").value = "";
    document.getElementById("filter-date-from").value = "";
    document.getElementById("filter-date-to").value = "";
    if (window.setSlimSelect) {
      window.setSlimSelect("filter-client", "");
      window.setSlimSelect("filter-author", "");
    } else {
      document.getElementById("filter-client").value = "";
      document.getElementById("filter-author").value = "";
    }
    document.getElementById("global-search").value = "";
    currentPage = 1;
    loadReports();
  });

  document.getElementById("prev-page").addEventListener("click", () => {
    if (currentPage > 1) {
      currentPage--;
      loadReports();
    }
  });
  document.getElementById("next-page").addEventListener("click", () => {
    currentPage++;
    loadReports();
  });

  // Navigation Onglets
  ["draft", "pending", "validated", "archived"].forEach((status) => {
    document
      .getElementById(`tab-${status}`)
      .addEventListener("click", () => switchTab(status));
  });

  // Tri du tableau (clic sur un en-tête de colonne)
  setupReportSortableHeaders();

  // Tri des archives (menu déroulant)
  const archiveSortSelect = document.getElementById("archive-sort-select");
  if (archiveSortSelect) {
    archiveSortSelect.addEventListener("change", (e) => {
      currentArchiveSort = e.target.value;
      renderArchivedFolders(lastArchivedReports);
    });
  }

  // Listener Client Select
document.getElementById('client-select').addEventListener('change', async function() {
  if (isProgrammaticChange) return; // ← Fix bug 2 : ignore les changements programmatiques

  const clientId = this.value;
  currentClientHasContract = false;

  const indicator = document.getElementById('contract-indicator');
  if (indicator) indicator.style.display = 'none';

  if (!clientId) return;

  try {
    const res  = await fetch(`/api/clients/${clientId}`);
    const data = await res.json();

    // Remplissage des champs client
    document.getElementById('cabinet-name').value  = data.cabinet_name || '';
    document.getElementById('address').value       = data.address      || '';
    document.getElementById('postal-code').value   = data.postal_code  || '';
    document.getElementById('city').value          = data.city         || '';
    document.getElementById('interlocutor').value  = data.contact_name || '';

    // ← Fix bug 1 : remplissage déplacement
    document.getElementById('travel-city').value   = data.city         || '';
    if (data.canton) {
      document.getElementById('travel-canton').value = data.canton;
      window._travelCanton = data.canton;
      if (window.setSlimSelect) window.setSlimSelect('travel-canton', data.canton);
    }
    updateTravelCost();

    // Indicateur contrat
    currentClientHasContract = data.has_contract === 1 || data.has_contract === true;
    if (indicator) {
      indicator.style.display = 'flex';
      indicator.innerHTML = currentClientHasContract
        ? `<i class="fas fa-file-contract" style="color:var(--color-success)"></i>
           <span style="color:var(--color-success);font-weight:600">Contrat de maintenance actif</span>`
        : `<i class="fas fa-times-circle" style="color:var(--text-tertiary)"></i>
           <span style="color:var(--text-tertiary)">Pas de contrat de maintenance</span>`;
    }

    // Charge les équipements du client
    await loadClientEquipmentForReport(clientId);

  } catch(e) { console.error('Erreur chargement client:', e); }
});

  document
    .getElementById("add-technician-btn")
    .addEventListener("click", () => addTechnicianRow());
  document
    .getElementById("add-material-btn")
    .addEventListener("click", () => addMaterialRow());
  document
    .getElementById("add-stk-test-btn")
    .addEventListener("click", () => addStkTestRow());
  document
    .getElementById("add-work-btn")
    .addEventListener("click", () => addWorkRow());
  document
    .getElementById("cancel-delete-btn")
    .addEventListener("click", closeDeleteModal);
  document
    .getElementById("confirm-delete-btn")
    .addEventListener("click", confirmDelete);
  document
    .getElementById("confirm-reject-btn")
    .addEventListener("click", confirmReject);

  if (action !== "create") await loadReports();
});

// --- FONCTIONS CLIENT ---
async function handleClientChange(clientId) {
  console.log('handleClientChange appelé avec ID:', clientId);
  console.log('Client trouvé:', clients.find(x => x.id == clientId));
  if (!clientId) return;
  const c = clients.find((x) => x.id == clientId);
  if (c) {
    ["cabinet_name", "address", "city"].forEach(
      (k) => (document.getElementById(k.replace("_", "-")).value = c[k] || "")
    );
    document.getElementById("postal-code").value = c.postal_code || "";
    document.getElementById("interlocutor").value = c.contact_name || "";
    document.getElementById("travel-city").value = c.city || '';

// Si le client a un canton en DB, le remplir aussi
if (c.canton) {
    document.getElementById("travel-canton").value = c.canton;
    window._travelCanton = c.canton;
}

// Toujours recalculer (même si canton vide, l'utilisateur le sélectionne manuellement)
updateTravelCost();
if (window.setSlimSelect) window.setSlimSelect("travel-canton", c.canton);
    await loadClientEquipmentForReport(c.id);
  }
}

function updateInstallationText() {
  const container = document.getElementById("client-equipment-list");
  const selected = Array.from(container.querySelectorAll(".eq-cb:checked")).map(
    (c) => c.dataset.txt
  );
  document.getElementById("installation-text").value = selected.join(", ");
}

// --- UTILITAIRES UX ---
function toggleSection(header) {
    header.parentElement.classList.toggle('open');
    const icon = header.querySelector('.fa-chevron-down');
    if(icon) icon.style.transform = header.parentElement.classList.contains('open') ? 'rotate(0deg)' : 'rotate(-90deg)';
}

function scrollToSection(id) {
    const el = document.getElementById(id);
    if(el) {
        // Ouvre la section si fermée
        el.classList.add('open');
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        // Retour visuel immédiat au clic (le scroll-spy reprendra la main une fois le scroll terminé)
        document.querySelectorAll('.sidebar-link').forEach(l => l.classList.remove('active'));
        document.querySelector(`.sidebar-link[data-section="${id}"]`)?.classList.add('active');
    }
}

// --- SCROLL-SPY : surligne dans le sommaire la section actuellement visible ---
let _sectionObserver = null;

function setupScrollSpy() {
    const root = document.getElementById('main-scroll-area');
    const sections = document.querySelectorAll('.ux-section[id]');
    if (!root || !sections.length) return;

    if (_sectionObserver) _sectionObserver.disconnect();

    _sectionObserver = new IntersectionObserver((entries) => {
        // Parmi les sections actuellement visibles, on retient la plus haute à l'écran
        const visible = entries.filter(e => e.isIntersecting);
        if (!visible.length) return;
        visible.sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const current = visible[0].target.id;

        document.querySelectorAll('.sidebar-link').forEach(l =>
            l.classList.toggle('active', l.dataset.section === current)
        );
    }, {
        root,
        rootMargin: '0px 0px -70% 0px',
        threshold: 0
    });

    sections.forEach(s => _sectionObserver.observe(s));
}

// Initialise le Drag & Drop sur toutes les listes
function initDragAndDrop() {
    ['work-list', 'materials-list', 'technicians-list', 'stk-tests-list'].forEach(id => {
        const el = document.getElementById(id);
        if(el) {
            new Sortable(el, {
                handle: '.drag-handle', // On ne peut draguer qu'en tirant la poignée
                animation: 150,
                ghostClass: 'sortable-ghost' // Classe ajoutée à l'élément en cours de déplacement
            });
        }
    });
}

// --- BADGES ---
async function updateBadges() {
    try {
        // 1. Récupération des données
        const [statsRes, userRes] = await Promise.all([
            fetch("/api/reports/stats"),
            fetch("/api/me")
        ]);

        if (!statsRes.ok || !userRes.ok) return;

        const stats = await statsRes.json();
        const userData = await userRes.json();
        const role = userData.user.role;

        // 2. Rôles
        const isVerifier = ["admin", "validator", "verifier", "verificateur", "sales_director"].includes(role);
        const isSecretary = ["admin", "secretary"].includes(role);

        // 3. Mapping Textes -> Status API
        const textToStatus = {
            "Brouillons": "draft",
            "En attente": "pending",
            "Validés": "validated",
            "Archivés": "archived",
            "Archives": "archived",
            "Refusés": "rejected"
        };

        // 4. Ciblage : On prend tous les boutons de navigation
        const buttons = document.querySelectorAll(".nav-text-btn");

        buttons.forEach((btn) => {
            // --- A. IDENTIFICATION (Lecture du texte sans le badge) ---
            let labelText = "";
            btn.childNodes.forEach(node => {
                if (node.nodeType === Node.TEXT_NODE) {
                    labelText += node.textContent;
                }
            });
            labelText = labelText.trim();

            const status = textToStatus[labelText];
            if (!status) return; 

            const count = stats[status] || 0;

            // --- B. NETTOYAGE (Reset complet) ---
            // 1. On supprime les badges existants pour éviter les doublons
            btn.querySelectorAll('span').forEach(span => span.remove());
            
            // 2. On retire les styles forcés (couleur, gras, et surtout bordure)
            btn.style.color = "";
            btn.style.fontWeight = "";
            btn.style.borderBottom = ""; // IMPORTANT : On efface tout soulignement forcé

            // --- C. LOGIQUE D'URGENCE ---
            let isUrgent = false;
            if (status === 'pending' && isVerifier && count > 0) isUrgent = true;
            if (status === 'validated' && isSecretary && count > 0) isUrgent = true;

            // --- D. CRÉATION DU BADGE ET STYLE ---
            if (count > 0) {
                const badge = document.createElement("span");
                badge.className = "badge"; 
                badge.textContent = count;
                
                // Style commun du badge
                badge.style.marginLeft = "8px";
                badge.style.padding = "2px 8px";
                badge.style.borderRadius = "10px";
                badge.style.fontSize = "0.75rem";
                badge.style.fontWeight = "600";
                badge.style.display = "inline-block";
                badge.style.lineHeight = "1.2";

                if (isUrgent) {
                    // STYLE URGENT : Juste le texte en rouge (pas de soulignement !)
                    btn.style.color = "#dc2626";
                    btn.style.fontWeight = "700";

                    // Badge Rouge
                    badge.style.backgroundColor = "#dc2626";
                    badge.style.color = "white";
                } else {
                    // STYLE NORMAL : Badge Gris
                    badge.style.backgroundColor = "#f1f5f9";
                    badge.style.color = "#64748b";
                }
                
                btn.appendChild(badge);
            }
        });

    } catch (e) {
        console.error("Erreur updateBadges:", e);
    }
}

// --- ONGLETS & AFFICHAGE ---
function switchTab(status, reload = true) {
  currentStatusFilter = status;
  currentPage = 1;

  document
    .querySelectorAll(".nav-text-btn")
    .forEach((b) => b.classList.remove("active"));
  document.getElementById(`tab-${status}`).classList.add("active");

  document.getElementById("add-report-btn").style.display =
    status === "draft" ? "inline-flex" : "none";

  const tableView = document.getElementById("table-view-container");
  const archivesView = document.getElementById("archives-container");
  const archivesSortBar = document.getElementById("archives-sort-bar");
  const pagination = document.getElementById("pagination-controls");

  if (status === "archived") {
    tableView.style.display = "none";
    archivesView.style.display = "block"; // <--- CHANGEZ "grid" PAR "block"
    if (archivesSortBar) archivesSortBar.style.display = "flex";
    pagination.style.display = "none";
  } else {
    tableView.style.display = "block";
    archivesView.style.display = "none";
    if (archivesSortBar) archivesSortBar.style.display = "none";
    pagination.style.display = "flex";
  }

  if (reload) loadReports();
}

// --- TRI DU TABLEAU (en-têtes cliquables) ---
function setupReportSortableHeaders() {
  document.querySelectorAll(".erp-table th[data-sort]").forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.dataset.sort;
      if (currentSortBy === key) currentSortDir = currentSortDir === "asc" ? "desc" : "asc";
      else { currentSortBy = key; currentSortDir = "asc"; }
      currentPage = 1;
      updateReportSortIndicators();
      loadReports();
    });
  });
  updateReportSortIndicators();
}

function updateReportSortIndicators() {
  document.querySelectorAll(".erp-table th[data-sort]").forEach((th) => {
    const icon = th.querySelector(".sort-icon");
    const isActive = th.dataset.sort === currentSortBy;
    th.classList.toggle("sorted", isActive);
    if (icon) icon.className = "fas sort-icon " + (isActive ? (currentSortDir === "asc" ? "fa-sort-up" : "fa-sort-down") : "fa-sort");
  });
}

function buildReportFilterParams() {
  const params = new URLSearchParams();
  const search   = document.getElementById("global-search").value;
  const type     = document.getElementById("filter-type").value;
  const clientId = document.getElementById("filter-client")?.value;
  const authorId = document.getElementById("filter-author")?.value;
  const dateFrom = document.getElementById("filter-date-from")?.value;
  const dateTo   = document.getElementById("filter-date-to")?.value;

  if (search)   params.set("search", search);
  if (type)     params.set("type", type);
  if (clientId) params.set("client_id", clientId);
  if (authorId) params.set("author_id", authorId);
  if (dateFrom) params.set("date_from", dateFrom);
  if (dateTo)   params.set("date_to", dateTo);
  params.set("status", currentStatusFilter);
  params.set("sortBy", currentSortBy);
  params.set("sortDir", currentSortDir);
  return params;
}

// Taille des lots : le serveur plafonne chaque réponse à 200 rapports
const ARCHIVE_BATCH_SIZE = 200;
// Incrémenté à chaque chargement : une réponse tardive (autre recherche ou autre
// onglet entre-temps) est ignorée
let reportsLoadId = 0;

// Début de la période affichée par défaut dans les archives : 1er janvier d'il y a
// deux ans (en 2028 → 01.01.2026, en 2029 → 01.01.2027)
function getArchiveWindowStart() {
  return `${new Date().getFullYear() - 2}-01-01`;
}

// Limite les archives aux deux dernières années, sauf si on cherche un client
// (recherche ou filtre) ou une période précise : tout l'historique est alors consulté
function applyArchiveWindow(params) {
  const fullHistory = ["search", "client_id", "date_from", "date_to"].some((k) => params.has(k));
  const start = getArchiveWindowStart();
  if (!fullHistory) params.set("date_from", start);

  const info = document.getElementById("archive-window-info");
  if (info) {
    info.textContent = fullHistory
      ? "Recherche dans toutes les archives"
      : `Archives depuis le ${start.split("-").reverse().join(".")}. Pour les plus anciennes, recherchez un client ou une période.`;
  }
}

async function fetchAllArchives(params, isStale) {
  const reports = [];
  let page = 1;
  let totalPages = 1;
  do {
    params.set("page", String(page));
    params.set("limit", String(ARCHIVE_BATCH_SIZE));
    const res = await fetch(`/api/reports?${params.toString()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    reports.push(...(data.reports || []));
    totalPages = data.pagination?.totalPages || 1;
    page++;
  } while (page <= totalPages && !isStale());
  return reports;
}

async function loadReports() {
  const loadId = ++reportsLoadId;
  const isStale = () => loadId !== reportsLoadId;

  // --- PARTIE 1 : GESTION DES ARCHIVES (Vue Dossiers) ---
  if (currentStatusFilter === "archived") {
    const container = document.getElementById("archives-container");
    container.innerHTML =
      '<div style="grid-column:1/-1; text-align:center; padding:40px; color:var(--neutral-400);"><i class="fas fa-spinner fa-spin fa-2x"></i><p>Chargement des archives...</p></div>';

    try {
        const params = buildReportFilterParams();
        applyArchiveWindow(params);
        const reports = await fetchAllArchives(params, isStale);
        if (isStale()) return;

        lastArchivedReports = reports;
        renderArchivedFolders(lastArchivedReports);
    } catch(e) { 
        if (isStale()) return;
        console.error("Erreur JS:", e);
        container.innerHTML = '<div class="text-center text-danger">Erreur de chargement.</div>';
    }
    return;
  }

  // --- PARTIE 2 : GESTION STANDARD ---
  try {
    const params = buildReportFilterParams();
    params.set("page", String(currentPage));
    params.set("limit", "25");
    const res = await fetch(`/api/reports?${params.toString()}`);
    const data = await res.json();
    if (isStale()) return;
    renderReports(data.reports);
    updatePagination(data.pagination);
  } catch (e) {
    console.error(e);
  }
}

// --- RENDER TABLEAU STANDARD ---
function renderReports(reports) {
  const tbody = document.getElementById("reports-tbody");

  if (!reports || !Array.isArray(reports) || reports.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center" style="padding:2rem; color:var(--neutral-500);">Aucun rapport trouvé.</td></tr>`;
    return;
  }

  const badges = {
    draft: "badge badge-secondary",
    pending: "badge badge-warning",
    validated: "badge badge-success",
    archived: "badge badge-info",
  };
  const names = {
    draft: "Brouillon",
    pending: "En attente",
    validated: "Validé",
    archived: "Archivé",
  };

  tbody.innerHTML = reports
    .map((r) => generateReportRow(r, badges, names))
    .join("");
}

function generateReportRow(r, badges, names) {
  const installationText = r.installation || "-";
  const installationDisplay =
    installationText.length > 50
      ? installationText.substring(0, 50) + "..."
      : installationText;
  
  const canDelete = true; 

  // Définition de la classe de couleur selon le statut
  let statusClass = "row-status-draft"; // Par défaut
  if (r.status === 'pending') statusClass = "row-status-pending";
  if (r.status === 'validated') statusClass = "row-status-validated";
  if (r.status === 'archived') statusClass = "row-status-archived";

  // Notez le onclick sur le <tr> et le event.stopPropagation() sur les boutons
  return `
      <tr class="${statusClass}" onclick="openReportModal(${r.id})">
        
        <td>
            <div class="cell-report-id">${escapeHtml(r.report_number)}</div>
        </td>

        <td>
            <span class="cell-meta-info" style="font-weight:500;">${escapeHtml(r.work_type)}</span>
        </td>

        <td>
            <span class="cell-client-name">${escapeHtml(r.cabinet_name)}</span>
            <span class="cell-meta-info">${escapeHtml(r.city || '')}</span>
        </td>

        <td title="${escapeHtml(installationText)}">
            <div class="cell-meta-info">${escapeHtml(installationDisplay)}</div>
        </td>

        <td>
            <span class="cell-meta-info">${formatDate(r.created_at)}</span>
        </td>

        <td><span class="${badges[r.status]}">${names[r.status]}</span></td>

        <td style="text-align:right;">
          <div class="table-actions">
            <button class="btn-icon-sm btn-icon-primary" 
                    onclick="event.stopPropagation(); window.open('/report-view.html?id=${r.id}','_blank')" 
                    title="PDF">
                <i class="fas fa-file-pdf"></i>
            </button>
            
            ${ canDelete ? `
            <button class="btn-icon-sm btn-icon-danger" 
                    onclick="event.stopPropagation(); openDeleteModal(${r.id})" 
                    title="Supprimer">
                <i class="fas fa-trash"></i>
            </button>` : "" }
          </div>
        </td>
      </tr>`;
}

function renderArchivedFolders(reports) {
  const container = document.getElementById("archives-container");
  if (!reports.length) {
    container.innerHTML =
      '<div class="text-center" style="padding:40px; color:var(--neutral-500);">Aucune archive trouvée.</div>';
    return;
  }

  const groups = {};
  reports.forEach((r) => {
    const name = r.cabinet_name || "Sans Nom";
    if (!groups[name]) groups[name] = [];
    groups[name].push(r);
  });

  // Ordre des rapports à l'intérieur de chaque dossier client
  const dateDir = currentArchiveSort === "date_asc" ? -1 : 1;
  Object.values(groups).forEach((clientReports) => {
    clientReports.sort(
      (a, b) => dateDir * (new Date(b.created_at) - new Date(a.created_at))
    );
  });

  // Ordre des dossiers clients eux-mêmes
  let clientNames = Object.keys(groups);
  if (currentArchiveSort === "client_desc") {
    clientNames.sort((a, b) => b.localeCompare(a));
  } else if (currentArchiveSort === "date_desc" || currentArchiveSort === "date_asc") {
    clientNames.sort((a, b) => {
      const da = new Date(groups[a][0]?.created_at || 0);
      const db = new Date(groups[b][0]?.created_at || 0);
      return currentArchiveSort === "date_asc" ? da - db : db - da;
    });
  } else if (currentArchiveSort === "count_desc") {
    clientNames.sort((a, b) => groups[b].length - groups[a].length);
  } else {
    clientNames.sort((a, b) => a.localeCompare(b)); // client_asc (défaut)
  }

  let html = "";

  clientNames.forEach((clientName, index) => {
    const clientReports = groups[clientName];
    const lastDate = clientReports[0]
      ? formatDate(clientReports[0].created_at)
      : "";

    html += `
        <div class="folder-item" id="folder-item-${index}">
            <div class="folder-header" id="header-${index}" onclick="toggleFolder(${index})">
                <div style="display:flex; align-items:center;">
                    <i class="fas fa-folder"></i>
                    <span>${escapeHtml(clientName)}</span>
                </div>
                <div class="folder-meta">
                    <span class="date">${lastDate}</span>
                    <span style="color:#cbd5e1; margin:0 10px;">|</span>
                    <span class="count">${
                      clientReports.length
                    } élément(s)</span>
                    <i class="fas fa-chevron-right" id="arrow-${index}" style="margin-left:10px; transition: transform 0.2s;"></i>
                </div>
            </div>
            
            <div class="folder-content" id="folder-${index}">
                ${clientReports
                  .map((r) => {
                    const machineName = r.installation || "";

                    return `
                    <div class="archive-row">
                        <div class="archive-main">
                            <div class="archive-icon"><i class="far fa-file-alt"></i></div>
                            <div class="archive-details">
                                <div class="archive-title">
                                    <span style="color:var(--color-primary);">${escapeHtml(
                                      r.report_number
                                    )}</span>
                                    <span style="font-weight:400; color:#94a3b8; margin:0 5px;">•</span>
                                    <span>${escapeHtml(r.work_type)}</span>
                                </div>
                                <div class="archive-subtitle">
                                    ${formatDate(r.created_at)}
                                    ${
                                      machineName
                                        ? `
                                        <div class="archive-machine-badge">
                                            <i class="fas fa-server"></i> ${escapeHtml(
                                              machineName
                                            )}
                                        </div>`
                                        : ""
                                    }
                                </div>
                            </div>
                        </div>
                        
                        <div class="archive-actions">
                            <button class="btn-action-soft" onclick="window.open('/report-view.html?id=${r.id}','_blank')" title="Télécharger PDF">
                                <i class="fas fa-file-pdf"></i>
                            </button>
                            <button class="btn-action-soft" onclick="openReportModal(${r.id})" title="Voir détails">
                                <i class="fas fa-eye"></i>
                            </button>
                            <button class="btn-action-soft text-danger" onclick="openDeleteModal(${r.id})" title="Supprimer définitivement">
                                <i class="fas fa-trash"></i>
                            </button>
                        </div>
                    </div>
                    `;
                  })
                  .join("")}
            </div>
        </div>
        `;
  });

  container.innerHTML = html;
}

window.toggleFolder = function (index) {
  const targetContent = document.getElementById(`folder-${index}`);
  const targetArrow = document.getElementById(`arrow-${index}`);
  const targetItem = document.getElementById(`folder-item-${index}`);

  const isCurrentlyOpen = targetContent.style.display === "block";

  // 1. Fermer tous les dossiers (Mode Accordéon)
  document
    .querySelectorAll(".folder-content")
    .forEach((el) => (el.style.display = "none"));
  document
    .querySelectorAll(".folder-header .fa-chevron-right")
    .forEach((el) => (el.style.transform = "rotate(0deg)"));
  document
    .querySelectorAll(".folder-item")
    .forEach((el) => el.classList.remove("open"));

  // 2. Ouvrir le dossier cible
  if (!isCurrentlyOpen) {
    targetContent.style.display = "block";
    targetArrow.style.transform = "rotate(90deg)";
    targetItem.classList.add("open");
  }
};

// --- MODAL & WORKFLOW ---
async function openReportModal(reportId = null) {
  
  await loadTechnicians();
  const modal = document.getElementById("report-modal");
  const form = document.getElementById("report-form");
  const pdfBtn = document.getElementById("header-pdf-btn");
  const metaInfo = document.getElementById("report-meta-info");

  form.reset();
  resetDynamicLists();
  document.getElementById("rejection-msg-box").style.display = "none";

  if (reportId) {
    try {
      const res = await fetch(`/api/reports/${reportId}`);
      const r = await res.json();
      fillReportForm(r);
      renderWorkflowButtons(r);

      if (r.author_name)
        metaInfo.innerHTML = `<i class="fas fa-pen-nib"></i> Rédigé par <strong>${escapeHtml(
          r.author_name
        )}</strong> le ${formatDate(r.created_at)}`;
      else
        metaInfo.innerHTML = `<i class="fas fa-clock"></i> Créé le ${formatDate(
          r.created_at
        )}`;

      pdfBtn.style.display = "inline-flex";
      pdfBtn.onclick = () =>
        window.open(`/report-view.html?id=${r.id}`, "_blank");
      document.getElementById(
        "report-modal-title"
      ).innerText = `Rapport ${r.report_number}`;
    } catch (e) {
      console.error(e);
    }
  } else {
    document.getElementById("report-modal-title").innerText = "Nouveau rapport";
    metaInfo.innerHTML = "Création d'un nouveau document";
    document.getElementById("report-id").value = "";

    const badge = document.getElementById("current-status-badge");
    badge.className = "badge badge-secondary";
    badge.innerText = "Brouillon";

    document.getElementById("validator-info").innerText = "";
    pdfBtn.style.display = "none";

    document.getElementById(
      "workflow-buttons"
    ).innerHTML = `<button class="btn btn-primary" onclick="saveReport()"><i class="fas fa-save"></i> Enregistrer Brouillon</button>`;

    addTechnicianRow();
    addWorkRow();
  }
  modal.classList.add("active");
  document.getElementById("main-scroll-area").scrollTop = 0;
  document.querySelectorAll('.sidebar-link').forEach(l => l.classList.remove('active'));
  document.querySelector('.sidebar-link[data-section="sec-info"]')?.classList.add('active');

  setTimeout(initDragAndDrop, 100);
  setTimeout(setupScrollSpy, 150);
}

function renderWorkflowButtons(r) {
  const footer = document.getElementById("workflow-buttons");
  const statusLabel = document.getElementById("current-status-badge");
  const validInfo = document.getElementById("validator-info");

  const stMap = {
    draft: "badge badge-secondary",
    pending: "badge badge-warning",
    validated: "badge badge-success",
    archived: "badge badge-info",
  };
  const stName = {
    draft: "Brouillon",
    pending: "En attente",
    validated: "Validé",
    archived: "Archivé",
  };

  statusLabel.className = stMap[r.status];
  statusLabel.innerText = stName[r.status];

  if (r.validator_name)
    validInfo.innerHTML = `<i class="fas fa-check-double"></i> Validé par : <strong>${r.validator_name}</strong>`;
  else validInfo.innerText = "";

  if (r.status === "draft" && r.rejection_reason) {
    document.getElementById("rejection-msg-box").style.display = "flex";
    document.getElementById("rejection-reason-text").innerText =
      r.rejection_reason;
  } else {
    document.getElementById("rejection-msg-box").style.display = "none";
  }

  const role = currentUser.role;
  // --- CORRECTION ICI : Ajout de 'verifier' en plus de 'verificateur' ---
  const isValidator = ["admin", "validator", "verificateur", "verifier", "sales_director"].includes(role);
  const isSecretary = ["admin", "secretary"].includes(role);

  footer.innerHTML = "";
  const canEdit =
    r.status === "draft" || (r.status === "pending" && isValidator);

  if (canEdit)
    footer.innerHTML += `<button class="btn btn-secondary" onclick="saveReport()"><i class="fas fa-save"></i> Enregistrer</button>`;

  if (r.status === "draft") {
    footer.innerHTML += `<button class="btn btn-primary" onclick="changeStatus(${r.id}, 'pending')"><i class="fas fa-paper-plane"></i> Soumettre</button>`;
  } else if (r.status === "pending") {
    if (isValidator) {
      footer.innerHTML += `<button class="btn btn-danger" onclick="openRejectModal(${r.id})">Refuser</button><button class="btn btn-success" onclick="changeStatus(${r.id}, 'validated')"><i class="fas fa-check"></i> Valider</button>`;
    } else
      footer.innerHTML += `<span style="color:var(--color-warning); align-self:center; font-weight:600;"><i class="fas fa-clock"></i> En attente de validation...</span>`;
  } else if (r.status === "validated") {
    if (isSecretary)
      footer.innerHTML += `<button class="btn btn-dark" style="background:var(--neutral-800); color:white;" onclick="changeStatus(${r.id}, 'archived')"><i class="fas fa-archive"></i> Archiver</button>`;
  }
}

async function changeStatus(id, newStatus) {
  const messages = {
    pending:   'Soumettre ce rapport pour validation ?',
    validated: 'Valider définitivement ce rapport ?',
    archived:  'Archiver ce rapport ?',
    draft:     'Renvoyer ce rapport en brouillon ?'
  };
  const types = {
    pending: 'primary', validated: 'primary',
    archived: 'warning', draft: 'warning'
  };
  const ok = await showConfirm({
    title:       'Confirmer',
    message:     messages[newStatus] || 'Confirmer le changement de statut ?',
    confirmText: 'Confirmer',
    cancelText:  'Annuler',
    type:        types[newStatus] || 'primary'
  });
  if (!ok) return;
 
  try {
    const res = await fetch(`/api/reports/${id}/status`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ status: newStatus }),
    });
    if (res.ok) {
      closeReportModal();
      loadReports();
      updateBadges();
    } else {
      const err = await res.json();
      if (window.toast) toast.error('Erreur', err.error || 'Changement de statut impossible.');
    }
  } catch (e) { console.error(e); }
}

function openDeleteModal(id) {
  reportToDelete = id;
  document.getElementById("delete-modal").classList.add("active");
}
function closeDeleteModal() {
  document.getElementById("delete-modal").classList.remove("active");
  reportToDelete = null;
}
async function confirmDelete() {
  if (!reportToDelete) return;
  try {
    const res = await fetch(`/api/reports/${reportToDelete}`, {
      method: "DELETE",
    });
    if (res.ok) {
      closeDeleteModal();
      loadReports();
      updateBadges();
    } else {
      alert("Erreur suppression.");
    }
  } catch (e) {
    console.error(e);
  }
}

let reportToReject = null;
function openRejectModal(id) {
  reportToReject = id;
  document.getElementById("reject-reason").value = "";
  document.getElementById("reject-modal").classList.add("active");
}
async function confirmReject() {
  const reason = document.getElementById("reject-reason").value.trim();
  if (!reason) {
    alert("Motif requis.");
    return;
  }
  try {
    const res = await fetch(`/api/reports/${reportToReject}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "draft", reason }),
    });
    if (res.ok) {
      document.getElementById("reject-modal").classList.remove("active");
      closeReportModal();
      loadReports();
      updateBadges();
    }
  } catch (e) {
    console.error(e);
  }
}

async function saveReport() {
  const reportId = document.getElementById("report-id").value;
  const data = getFormData();
  const method = reportId ? "PUT" : "POST";
  const url = reportId ? `/api/reports/${reportId}` : "/api/reports";

  // Petit effet de chargement sur le bouton
  const btn = document.querySelector("#workflow-buttons button:first-child");
  const originalText = btn ? btn.innerHTML : "";
  if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> ...';
  }

  try {
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });

    if (res.ok) {
      const json = await res.json(); // Le serveur renvoie { success: true, id: ... }
      
      // Mise à jour des listes en arrière-plan
      updateBadges();
      await loadReports();

      // --- LE CORRECTIF EST ICI ---
      // On récupère immédiatement la version à jour du rapport complet
      // Cela garantit qu'on a le bon 'status' pour réafficher le bouton Enregistrer
      const freshRes = await fetch(`/api/reports/${json.id}`);
      const freshReport = await freshRes.json();

      if (!reportId && json.id) {
          // Si c'était une création, on bascule tout le modal en mode "Édition"
          openReportModal(json.id);
      } else {
          // Si c'était une modif, on régénère juste les boutons avec les données fraîches
          renderWorkflowButtons(freshReport);
          
          // Optionnel : On peut aussi mettre à jour les champs si le serveur a calculé des trucs
          // fillReportForm(freshReport); 
      }
      
      // Feedback visuel optionnel (Toast ou petit changement de couleur)
      // Pas d'alerte bloquante pour garder le flux fluide

    } else {
      const err = await res.json();
      alert("Erreur: " + err.error);
      
      // En cas d'erreur, on remet le bouton comme avant
      if (btn) {
          btn.innerHTML = originalText;
          btn.disabled = false;
      }
    }
  } catch (e) {
    console.error(e);
    if (btn) {
        btn.innerHTML = originalText;
        btn.disabled = false;
    }
  }
}

function closeReportModal() {
  document.getElementById("report-modal").classList.remove("active");
  if (_sectionObserver) { _sectionObserver.disconnect(); _sectionObserver = null; }
  loadReports();
}

function getFormData() {
    // 1. RÉCUPÉRATION CRITIQUE DES ÉQUIPEMENTS COCHÉS
    // On sélectionne toutes les cases .eq-cb qui sont cochées (:checked)
    const equipmentIds = Array.from(document.querySelectorAll('.eq-cb:checked'))
                              .map(cb => cb.value);

    // 2. Récupération du Type de Travaux (Multi-select)
    const typeSelect = document.getElementById("report-type");
    let workType = [];
    if (typeSelect) {
        workType = Array.from(typeSelect.selectedOptions)
            .map(opt => {
                // Force la récupération du texte si la 'value' HTML est vide
                const val = (opt.value && opt.value.trim() !== "") ? opt.value : opt.text;
                return val.trim();
            })
            .filter(val => val !== "" && !val.includes("--")); // Ignore les options type "-- Sélectionner --"
    }

    // 3. Construction de l'objet de données complet
    const data = {
        // IDs et Infos de base
        client_id: parseInt(document.getElementById("client-select").value) || null,
        title: document.getElementById("report-custom-title").value.trim(),
        language: document.getElementById("report-language").value || 'fr',
        
        // Champs formatés
        work_type: workType.join(", "), // On envoie une chaîne "Mise en marche, Réparation"
        status: "draft", // Par défaut (sera géré par le backend ou le bouton)
        
        // Coordonnées Client (Champs textes)
        cabinet_name: document.getElementById("cabinet-name").value,
        address: document.getElementById("address").value,
        postal_code: document.getElementById("postal-code").value,
        city: document.getElementById("city").value,
        interlocutor: document.getElementById("interlocutor").value,
        
        // Corps du rapport
        installation: document.getElementById("installation-text").value,
        remarks: document.getElementById("remarks").value,
        
        // Déplacement
        travel_location: `${document.getElementById("travel-city").value} (${document.getElementById("travel-canton").value})`,
        travel_costs: parseFloat(document.getElementById("travel-costs").value) || 0,
        travel_included: document.getElementById("travel-incl").checked, // true/false
        
        // Dates
        technician_signature_date: document.getElementById("tech-signature-date").value,

        // --- LISTES DYNAMIQUES (Supposant que vous avez ces fonctions helpers) ---
        technicians: typeof getTechniciansData === 'function' ? getTechniciansData() : [],
        stk_tests: typeof getStkTestsData === 'function' ? getStkTestsData() : [],
        materials: typeof getMaterialsData === 'function' ? getMaterialsData() : [],
        
        // Travaux accomplis (Conversion du texte en lignes si nécessaire)
        work_accomplished: typeof getWorkData === 'function' ? getWorkData() : [],

        // --- LE CHAMP CRUCIAL QUI MANQUAIT ---
        equipment_ids: equipmentIds 
    };

    return data;
}

async function fillReportForm(report) {
  console.log("📂 Ouverture du rapport :", report.id);
  
  // A. On lève le bouclier AU TOUT DÉBUT pour bloquer tous les événements parasites
  isProgrammaticChange = true; 
  
  // 1. Initialisation
  document.getElementById("report-id").value = report.id;
  document.getElementById("report-custom-title").value = report.title || "";
  
  // Selects multiples (Type & Langue)
  const typeString = report.work_type || "";
  const typesArray = typeString.split(',').map(s => s.trim()).filter(s => s !== "");
  if (window.setSlimSelect) window.setSlimSelect("report-type", typesArray);
  
  const lang = report.language || "fr";
  if (window.setSlimSelect) window.setSlimSelect("report-language", lang);

  // =========================================================
  // 2. GESTION CRITIQUE : CLIENT & ÉQUIPEMENTS
  // =========================================================
  const clientId = report.client_id || "";
  
  if (window.setSlimSelect) {
      window.setSlimSelect("client-select", clientId);
  } else {
      document.getElementById("client-select").value = clientId;
  }

  // B. On charge manuellement la liste des équipements (avec catégories)
  if (clientId) {
      try {
    const clientData = await fetch(`/api/clients/${report.client_id}`).then(r => r.json());
    currentClientHasContract = clientData.has_contract === 1;
    const indicator = document.getElementById('contract-indicator');
    if (indicator) {
      indicator.style.display = 'flex';
      indicator.innerHTML = currentClientHasContract
        ? `<i class="fas fa-file-contract" style="color:var(--color-success)"></i>
           <span style="color:var(--color-success);font-weight:600">Contrat de maintenance actif</span>`
        : `<i class="fas fa-times-circle" style="color:var(--text-tertiary)"></i>
           <span style="color:var(--text-tertiary)">Pas de contrat de maintenance</span>`;
    }
  } catch(e) {}
}


if (clientId) {
    await loadClientEquipmentForReport(clientId);
}
  // C. On coche les cases
  if (report.equipment_ids && Array.isArray(report.equipment_ids)) {
    console.log("✅ Coche des équipements IDs :", report.equipment_ids);
    const idsToCheck = report.equipment_ids.map(id => String(id));
    
    document.querySelectorAll('.eq-cb').forEach(cb => {
        if (idsToCheck.includes(String(cb.value))) {
            cb.checked = true;
        }
    });
  } else {
      console.warn("⚠️ Aucune donnée 'equipment_ids' trouvée dans le rapport");
  }

  // D. On baisse le bouclier après un court délai (pour laisser le temps à SlimSelect de finir)
  setTimeout(() => {
      isProgrammaticChange = false;
      console.log("🛡️ Bouclier désactivé (Prêt pour modif manuelle)");
  }, 200);
  // =========================================================

  // 3. Reste du formulaire (Adresses, etc.)
  document.getElementById("cabinet-name").value = report.cabinet_name;
  document.getElementById("address").value = report.address;
  document.getElementById("postal-code").value = report.postal_code || "";
  document.getElementById("city").value = report.city;
  document.getElementById("interlocutor").value = report.interlocutor || "";
  document.getElementById("installation-text").value = report.installation || "";
  document.getElementById("remarks").value = report.remarks || "";
  
  // Lieu & Canton
  if (report.travel_location) {
    const match = report.travel_location.match(/^(.*)\s\(([A-Z]{2})\)$/);
    if (match) {
      document.getElementById("travel-city").value = match[1];
      if (window.setSlimSelect) window.setSlimSelect("travel-canton", match[2]);
    } else {
      document.getElementById("travel-city").value = report.travel_location;
    }
  }
  
  updateTravelCost();
  
  if (report.travel_costs) document.getElementById("travel-costs").value = report.travel_costs;
  document.getElementById("travel-incl").checked = report.travel_included || false;
  
  if (report.technician_signature_date)
    document.getElementById("tech-signature-date").value = report.technician_signature_date.split("T")[0];
  
  // Listes dynamiques
  if (report.technicians) report.technicians.forEach((t) => addTechnicianRow(t));
  if (report.stk_tests) report.stk_tests.forEach((t) => addStkTestRow(t));
  if (report.materials) report.materials.forEach((m) => addMaterialRow(m));
  
  if (report.work_accomplished)
    report.work_accomplished.split("\n").forEach((line) => addWorkRow(line));
  else addWorkRow();
  
  if (typeof initDragAndDrop === 'function') setTimeout(initDragAndDrop, 100);
  updateMaterialsTotal();
  updateReportTitleHeader();
  calculateTotal();
}

// Utilitaires de base
async function checkAuth() {
  try {
    const res = await fetch("/api/me");
    if (!res.ok) throw new Error();
    const data = await res.json();
    currentUser = data.user;
    const ui = document.getElementById("user-info");
    if (ui)
      ui.innerHTML = `<div class="user-avatar">${currentUser.name[0]}</div><div class="user-details"><strong>${currentUser.name}</strong><span>${currentUser.role}</span></div>`;
  } catch {
    window.location.href = "/login.html";
  }
}
function populateFilterSelects() {
  const clientSelect = document.getElementById("filter-client");
  if (clientSelect) {
    clientSelect.innerHTML =
      '<option value="">Tous les clients</option>' +
      [...clients]
        .sort((a, b) => (a.cabinet_name || "").localeCompare(b.cabinet_name || ""))
        .map((c) => `<option value="${c.id}">${escapeHtml(c.cabinet_name)}</option>`)
        .join("");
  }

  const authorSelect = document.getElementById("filter-author");
  if (authorSelect) {
    authorSelect.innerHTML =
      '<option value="">Tous les auteurs</option>' +
      (window.technicians || [])
        .map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`)
        .join("");
  }
}

async function loadClients() {
  const res = await fetch("/api/clients?limit=1000");
  const d = await res.json();
  clients = d.clients;
  document.getElementById("client-select").innerHTML =
    '<option value="">-- Client --</option>' +
    clients
      .map(
        (c) => `<option value="${c.id}">${escapeHtml(c.cabinet_name)}</option>`
      )
      .join("");
}
async function loadTechnicians() {
  try {
    const res = await fetch("/api/admin/technicians");  // ← Change ici
    if (!res.ok) throw new Error('Erreur chargement utilisateurs');
    window.technicians = await res.json();
  } catch (e) {
    console.error('Erreur chargement techniciens:', e);
    window.technicians = [];
  }
}
function loadMaterials() {
  fetch("/api/admin/materials")
    .then((r) => r.json())
    .then((d) => (materials = d));
}

// GENERATEURS DE LIGNES (AVEC STYLE HARMONISÉ)
function addTechnicianRow(data = null) {

const technicians = window.technicians || [];  // ← AJOUTE ÇA

  if (!Array.isArray(window.technicians)) {
        console.error('technicians is not an array:', window.technicians);
        window.technicians = [];
    }

  const container = document.getElementById("technicians-list");
  const div = document.createElement("div");
  div.className = "draggable-item grid-cols-tech";
  
  const isChecked = data && data.included ? "checked" : "";

  div.innerHTML = `
    <div class="drag-handle"><i class="fas fa-grip-vertical"></i></div>
    <div><span class="field-label">Nom</span><select class="technician-select" style="width:100%"><option value="">--</option>${technicians.map(t => `<option value="${t.id}" ${data && data.technician_id == t.id ? "selected" : ""}>${escapeHtml(t.name)}</option>`).join("")}</select></div>
    <div><span class="field-label">Date</span><input type="date" class="tech-date" value="${data ? data.work_date : new Date().toISOString().split("T")[0]}" style="width:100%" /></div>
    <div><span class="field-label">Heures</span><input type="number" class="tech-hours-normal" step="0.5" value="${data ? data.hours_normal : 0}" style="width:100%" /></div>
    <div><span class="field-label">Sup.</span><input type="number" class="tech-hours-extra" step="0.5" value="${data ? data.hours_extra : 0}" style="width:100%" /></div>
    <div style="text-align:center;"><span class="field-label">Inclus</span><input type="checkbox" class="tech-included" style="width:16px; height:16px;" ${isChecked}></div>
    <div style="text-align:right;"><button type="button" class="btn-icon-sm btn-icon-danger" onclick="this.parentElement.remove(); calculateTotal();"><i class="fas fa-times"></i></button></div>
  `;

  // Listeners pour recalcule total
  const inputs = div.querySelectorAll('input');
  inputs.forEach(input => {
      input.addEventListener('change', calculateTotal);
      input.addEventListener('input', calculateTotal);
  });

  container.appendChild(div);
  setTimeout(calculateTotal, 100);
}

function addWorkRow(text = "") {
  const container = document.getElementById("work-list");
  const div = document.createElement("div");
  div.className = "work-item draggable-item"; // draggable-item active le style
  
  div.innerHTML = `
    <div class="drag-handle"><i class="fas fa-grip-vertical"></i></div>
    <input type="text" class="work-line-input" value="${escapeHtml(text)}" placeholder="Description du travail..." style="flex:1; border:none; outline:none;" />
    <button type="button" class="btn-icon-sm btn-icon-danger" onclick="this.parentElement.remove()" tabindex="-1"><i class="fas fa-times"></i></button>
  `;
  container.appendChild(div);
}

// Mise à jour de addStkTestRow pour qu'elle corresponde au style "Grid/Drag"
function addStkTestRow(data = null) {
  const container = document.getElementById("stk-tests-list");
  const div = document.createElement("div");
  div.className = "draggable-item stk-item";
  div.style.cssText = "display:flex;align-items:center;gap:10px;";

  const isChecked = data && (data.included === 1 || data.included === true) ? "checked" : "";
  const price     = data ? (data.price ?? 75) : 75;
  const discount  = data ? (data.discount || 0) : 0;
  const net       = price * (1 - discount / 100);

  let name = data ? (data.device_name || data.test_name || "") : "";
  const prefix = "Test de sécurité électrique obligatoire i.O - ";
  if (name.startsWith(prefix)) name = name.substring(prefix.length);

  div.innerHTML = `
    <div class="drag-handle"><i class="fas fa-grip-vertical"></i></div>
    <div style="flex:1;display:flex;align-items:center;">
      <span style="background:#e9ecef;padding:6px 10px;border:1px solid #ddd;border-right:none;
        border-radius:4px 0 0 4px;font-size:0.85em;color:#555;height:34px;line-height:20px;white-space:nowrap;">
        Test sécu. élec. i.O -
      </span>
      <input type="text" class="stk-name" value="${escapeHtml(name)}" placeholder="Nom de l'appareil..."
        style="flex:1;border:1px solid #ddd;padding:5px;border-radius:0 4px 4px 0;height:34px;">
    </div>
    <div style="width:90px;">
      <input type="number" class="stk-price text-right" step="0.01" value="${price}" readonly
        style="width:100%;background:#e9ecef;color:#555;cursor:not-allowed;border:1px solid #ddd;padding:5px;border-radius:4px;height:34px;">
    </div>
    <div style="width:80px;position:relative;">
      <input type="number" class="stk-discount text-right" min="0" max="100" step="1" value="${discount}"
        placeholder="0"
        style="width:100%;border:1px solid #ddd;padding:5px 20px 5px 5px;border-radius:4px;height:34px;"
        oninput="updateStkTotal(this)">
      <span style="position:absolute;right:6px;top:50%;transform:translateY(-50%);font-size:11px;color:#888;pointer-events:none;">%</span>
    </div>
    <div style="width:90px;">
      <input type="number" class="stk-net text-right" step="0.01" value="${net.toFixed(2)}" readonly
        style="width:100%;background:#e9ecef;color:#555;cursor:not-allowed;border:1px solid #ddd;padding:5px;border-radius:4px;height:34px;"
        title="Prix après rabais">
    </div>
    <div class="text-center" style="width:50px;">
      <input type="checkbox" class="stk-incl" ${isChecked} title="Inclus" style="width:18px;height:18px;">
    </div>
    <div style="width:30px;text-align:right;">
      <button type="button" class="btn-icon-sm btn-icon-danger"
        onclick="this.parentElement.parentElement.remove()">
        <i class="fas fa-times"></i>
      </button>
    </div>
  `;
  container.appendChild(div);
}

function updateStkTotal(discountInput) {
  const row     = discountInput.closest('.stk-item');
  const price   = parseFloat(row.querySelector('.stk-price').value) || 0;
  const discount = parseFloat(discountInput.value) || 0;
  const net     = price * (1 - discount / 100);
  row.querySelector('.stk-net').value = net.toFixed(2);
}

function getStkTestsData() {
  const rows = document.querySelectorAll('.stk-item');
  return Array.from(rows).map(row => {
    const userInput = row.querySelector('.stk-name').value.trim();
    const fullName  = userInput
      ? `Test de sécurité électrique obligatoire i.O - ${userInput}`
      : "";
    return {
      test_name:   fullName,
      device_name: userInput,
      price:       parseFloat(row.querySelector('.stk-price').value)    || 0,
      discount:    parseFloat(row.querySelector('.stk-discount')?.value) || 0,
      included:    row.querySelector('.stk-incl').checked,
    };
  }).filter(t => t.device_name !== "");
}

// public/js/reports.js

// public/js/reports.js

function addMaterialRow(data = null) {
  const container = document.getElementById("materials-list");
  const div = document.createElement("div");
  
  // Structure de la ligne
  div.className = "draggable-item grid-cols-material"; 
  
  const isIncluded = data && (data.included === 1 || data.included === true);
  div.style.background = isIncluded ? "#fffbeb" : "#fff";

  const discountVal = data ? data.discount || 0 : 0;
  const currentName = data ? data.material_name || "" : "";
  const productCode = data ? data.product_code || "" : "";
  const qty = data ? data.quantity : 1;
  const price = data ? data.unit_price : 0;
  const total = data ? data.total_price : 0;

  // Construction HTML
  div.innerHTML = `
    <div class="drag-handle"><i class="fas fa-grip-vertical"></i></div>
    
    <div>
        <span class="field-label">Catalogue</span>
        <select class="material-select" style="width:100%;">
            <option value="">-- Rechercher --</option>
            ${materials.map(m => {
                const label = m.product_code ? `${m.product_code} - ${m.name}` : m.name;
                return `<option value="${m.id}"
                    data-name="${escapeHtml(m.name)}"
                    data-price="${m.unit_price}"
                    data-code="${m.product_code}"
                    ${data && data.material_id == m.id ? "selected" : ""}>
                    ${escapeHtml(label)}
                </option>`;
            }).join("")}
        </select>
    </div>

    <div><span class="field-label">Désignation</span><input type="text" class="material-name-input" value="${escapeHtml(currentName)}" placeholder="Désignation" /></div>
    <div><span class="field-label">Code</span><input type="text" class="material-code" value="${escapeHtml(productCode)}" placeholder="Code" /></div>
    <div><span class="field-label">Qté</span><input type="number" class="material-qty text-right" min="1" value="${qty}" /></div>
    <div><span class="field-label">Prix</span><input type="number" class="material-price text-right" step="0.01" value="${price}" /></div>

    <div class="text-center">
        <span class="field-label">Inclus</span>
        <input type="checkbox" class="material-incl" style="width:18px; height:18px; cursor:pointer;" ${isIncluded ? "checked" : ""} />
    </div>

    <div><span class="field-label">Remise %</span><input type="number" class="material-discount text-right" min="0" max="100" step="1" value="${discountVal}" /></div>
    <div><span class="field-label">Total</span><input type="number" class="material-total text-right" step="0.01" value="${total}" readonly style="background:transparent; font-weight:bold; border:none;" /></div>

    <div class="text-right">
        <button type="button" class="btn-icon-sm btn-icon-danger delete-mat-btn">
            <i class="fas fa-times"></i>
        </button>
    </div>
  `;
  
  container.appendChild(div);
  
  // --- LOGIQUE JAVASCRIPT ---

  // 1. Récupération des éléments
  const sel = div.querySelector(".material-select");
  const nameIn = div.querySelector(".material-name-input");
  const codeIn = div.querySelector(".material-code");
  const qtyIn = div.querySelector(".material-qty");
  const priceIn = div.querySelector(".material-price");
  const inclIn = div.querySelector(".material-incl");
  const discountIn = div.querySelector(".material-discount");
  const totalIn = div.querySelector(".material-total");
  const delBtn = div.querySelector(".delete-mat-btn");

  // 2. Initialisation SlimSelect
  new SlimSelect({
      select: sel,
      settings: {
          showSearch: true,
          placeholderText: 'Rechercher...',
          searchText: 'Aucun résultat',
          searchPlaceholder: 'Nom ou Code...',
      },
      events: {
          // Utilisation de l'événement natif de SlimSelect pour plus de fiabilité
          afterChange: (newVal) => {
              // newVal est un tableau d'objets [{value, text, ...}]
              if (newVal && newVal.length > 0) {
                  const val = newVal[0].value;
                  // On retrouve l'option originale dans le DOM pour lire les data-attributes
                  const originalOption = sel.querySelector(`option[value="${val}"]`);
                  
                  if (originalOption) {
                      priceIn.value = parseFloat(originalOption.dataset.price || 0).toFixed(2);
                      codeIn.value = originalOption.dataset.code || "";
                      nameIn.value = originalOption.dataset.name || "";
                      update(); // On lance le calcul
                  }
              }
          }
      }
  });

  // 3. Fonction de calcul
  const update = () => {
    const q = parseFloat(qtyIn.value) || 0;
    const p = parseFloat(priceIn.value) || 0;
    const d = parseFloat(discountIn.value) || 0;
    const isIncl = inclIn.checked;
    
    // Calcul du total
    totalIn.value = isIncl ? "0.00" : (q * p * (1 - d / 100)).toFixed(2);
    
    // Changement visuel de la ligne
    div.style.background = isIncl ? "#fffbeb" : "#fff";
    
    // Mise à jour du total global du rapport
    updateMaterialsTotal();
  };

  // 4. Gestion de la Suppression (CORRIGÉE)
  // On utilise .closest() pour trouver le parent principal de la ligne, peu importe où est le bouton
  delBtn.addEventListener("click", () => {
      div.remove(); // On supprime directement la div conteneur créée au début
      updateMaterialsTotal(); // On recalcule le total global
  });

  // 5. Ajout des écouteurs pour le calcul automatique
  [qtyIn, priceIn, discountIn, inclIn].forEach((e) => {
    e.addEventListener("change", update);
    e.addEventListener("input", update);
  });
}

function updateMaterialsTotal() {
  let total = 0;
  document
    .querySelectorAll(".material-total")
    .forEach((i) => (total += parseFloat(i.value) || 0));
  document.getElementById("materials-total").innerText = total.toFixed(2);
  calculateTotal();
}

// Mise à jour du Chargement Équipements Client (Pour être sûr d'avoir la classe .eq-cb)
async function loadClientEquipmentForReport(clientId) {
    const container = document.getElementById('client-equipment-list');
    
    // NOUVEAU : Sauvegarde des ID des machines déjà cochées
    const checkedIds = Array.from(container.querySelectorAll('.eq-cb:checked')).map(cb => String(cb.value));
    
    container.innerHTML = `
        <div style="padding:20px; text-align:center; color:#94a3b8;">
            <i class="fas fa-circle-notch fa-spin"></i> Chargement du parc...
        </div>`;
    
    try {
        const res = await fetch(`/api/clients/${clientId}/equipment`);
        const equipments = await res.json();
        
        container.innerHTML = '';
        if(equipments.length === 0) {
            container.innerHTML = `
                <div style="padding:15px; text-align:center; background:#f8fafc; border:1px dashed #cbd5e1; border-radius:6px; color:#64748b;">
                    <i class="fas fa-box-open"></i> Aucun équipement pour ce client.
                </div>`;
            return;
        }

        const groups = {};
        equipments.forEach(eq => {
            const cat = eq.location && eq.location.trim() !== "" ? eq.location : "Général";
            if (!groups[cat]) groups[cat] = [];
            groups[cat].push(eq);
        });

        const langSelect = document.getElementById("report-language");
        const lang = langSelect ? langSelect.value : 'fr';

        Object.keys(groups).sort().forEach(category => {
            
            const catHeader = document.createElement('div');
            catHeader.style.cssText = `
                background: #f1f5f9; color: #475569; padding: 6px 10px; font-size: 0.75rem; 
                font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; 
                border-radius: 4px; margin-top: 12px; margin-bottom: 4px; border: 1px solid #e2e8f0;
            `;
            catHeader.innerHTML = `<i class="fas fa-layer-group" style="margin-right:6px; opacity:0.5;"></i> ${escapeHtml(category)}`;
            container.appendChild(catHeader);

            groups[category].forEach(eq => {
                const div = document.createElement('div');
                div.style.cssText = `padding: 6px 8px; border-bottom: 1px solid #f8fafc; transition: background 0.15s;`;
                div.onmouseover = () => div.style.backgroundColor = "#f8fafc";
                div.onmouseout = () => div.style.backgroundColor = "transparent";

                const finalEqName = (lang === 'de' && eq.name_de) ? eq.name_de : eq.name;
                const serialDisp = eq.serial_number || '-';
                const txtForInput = `${finalEqName} S/N : ${serialDisp}`;

                div.innerHTML = `
                    <label style="display:flex; align-items:flex-start; gap:10px; cursor:pointer; margin:0; width:100%;">
                        <div style="padding-top:2px;">
                            <input type="checkbox" class="eq-cb" value="${eq.id}"
                                  data-txt="${escapeHtml(txtForInput)}"
                                  data-brand="${escapeHtml(eq.brand || '')}"
                                  data-model="${escapeHtml(finalEqName || '')}"
                                  onchange="updateInstallationText(); applyContractPriceFromCheckbox(this);"
                                  style="width:16px; height:16px; cursor:pointer;">
                        </div>
                        <div style="line-height:1.3;">
                            <div style="color:#1e293b; font-size:0.9rem;">
                                <span style="font-weight:700;">${escapeHtml(eq.brand || '')}</span> 
                                <span>${escapeHtml(finalEqName)}</span>
                            </div>
                            <div style="color:#94a3b8; font-size:0.75rem; font-family:var(--font-family-mono, monospace);">
                                S/N: ${escapeHtml(serialDisp)}
                            </div>
                        </div>
                    </label>
                `;
                container.appendChild(div);
            });
        });

        // NOUVEAU : On restaure les cases qui étaient cochées avant le rechargement
        if (checkedIds.length > 0) {
            document.querySelectorAll('.eq-cb').forEach(cb => {
                if (checkedIds.includes(String(cb.value))) {
                    cb.checked = true;
                }
            });
        }

    } catch(e) {
        console.error(e);
        container.innerHTML = '<div style="color:#ef4444; padding:10px;">Erreur chargement équipements</div>';
    }
}

function updateTravelCost() {
  const sel = document.getElementById("travel-canton").value;
  const inp = document.getElementById("travel-costs");

  // 1. On bloque l'écrasement automatique si c'est l'ouverture d'un brouillon
  if (isProgrammaticChange) {
      calculateTotal();
      return;
  }

  const p = travelAmountForCanton(sel);
  
  // 2. On suggère le prix de base du canton
  if (p !== null) {
    inp.value = p.toFixed(2);
  }

  // 3. On libère le champ pour que vous puissiez taper votre propre prix !
  inp.readOnly = false;
  inp.style.backgroundColor = "";

  calculateTotal();
}

function resetDynamicLists() {
  document.getElementById("technicians-list").innerHTML = "";
  document.getElementById("work-list").innerHTML = "";
  document.getElementById("stk-tests-list").innerHTML = "";
  document.getElementById("materials-list").innerHTML = "";
  document.getElementById("client-equipment-list").innerHTML = "";
}


function debounce(f, w) {
  let t;
  return function (...a) {
    clearTimeout(t);
    t = setTimeout(() => f.apply(this, a), w);
  };
}

function escapeHtml(t) {
  if (!t) return "";
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function formatDate(s) {
  return s ? kbFormatDate(s) : "-";
}

function updatePagination(p) {
    if (!p) return;
  document.getElementById(
    "pagination-info"
  ).textContent = `Page ${p.page}/${p.totalPages}`;
  document.getElementById("prev-page").disabled = p.page === 1;
  document.getElementById("next-page").disabled = p.page === p.totalPages;
}

function updateReportTitleHeader() {
  const customTitle = document.getElementById("report-custom-title").value.trim();
  const typeSelect = document.getElementById("report-type");
  const titleElement = document.getElementById("report-modal-title");
  const reportId = document.getElementById("report-id").value;
  
  let typeText = "Rapport";

  if (customTitle) {
      // Si un titre personnalisé est entré, on l'utilise directement
      typeText = customTitle;
  } else {
      // Sinon, logique automatique existante
      let selectedOptions = Array.from(typeSelect.selectedOptions);
      // "Contrôle" est un contrôle de routine : on ne l'affiche pas dans le titre
      // s'il y a d'autres types sélectionnés à côté (on le garde si c'est le seul).
      if (selectedOptions.length > 1) {
          const withoutControle = selectedOptions.filter((o) => o.value !== 'Contrôle');
          if (withoutControle.length > 0) selectedOptions = withoutControle;
      }
      if (selectedOptions.length === 1) {
          typeText = "Rapport de " + selectedOptions[0].text;
      } else if (selectedOptions.length > 1) {
          if (selectedOptions.length > 2) {
               typeText = `Rapport (${selectedOptions.length} types de travaux)`;
          } else {
               const names = selectedOptions.map(o => o.text).join(' + ');
               typeText = "Rapport de " + names;
          }
      }
  }

  // Affichage final avec l'icône et le numéro
  if (reportId) {
    const currentTitle = titleElement.innerText;
    const match = currentTitle.match(/\d{4}-\d{4}/); // Récupère le numéro type "2024-0001" s'il est déjà affiché
    // Note: Si le numéro n'est pas dans le titre HTML actuel, il faudra peut-être le récupérer autrement, 
    // mais ta logique précédente se basait sur le DOM, donc on garde ça.
    
    let numberSuffix = "";
    if (match) numberSuffix = ` <span style="font-size:0.8em; opacity:0.7;">(${match[0]})</span>`;
    
    titleElement.innerHTML = `<i class="fas fa-file-alt"></i> ${escapeHtml(typeText)}${numberSuffix}`;
  } else {
    titleElement.innerHTML = `<i class="fas fa-plus-circle"></i> ${escapeHtml(typeText)}`;
  }
}

// --- CALCUL DU TOTAL GLOBAL ---
function calculateTotal() {
    let total = 0;

    // 1. Matériel (On récupère le total déjà calculé)
    document.querySelectorAll('.material-total').forEach(input => {
        total += parseFloat(input.value) || 0;
    });

    // 2. Tests STK (Si non inclus)
    document.querySelectorAll('#stk-tests-list .stk-item').forEach(row => {
      const price    = parseFloat(row.querySelector('.stk-price').value)    || 0;
      const discount = parseFloat(row.querySelector('.stk-discount')?.value) || 0;
      const included = row.querySelector('.stk-incl').checked;
      if (!included) total += price * (1 - discount / 100);
  });
    
    // 3. Main d'œuvre (Si non inclus)
    let laborCost = 0;
    document.querySelectorAll('#technicians-list .form-row').forEach(row => {
        const hNorm = parseFloat(row.querySelector('.tech-hours-normal').value) || 0;
        const hExtra = parseFloat(row.querySelector('.tech-hours-extra').value) || 0;
        const included = row.querySelector('.tech-included').checked;
        
        if (!included) {
            // Ici on compte tout au tarif normal. Modifiez si les heures sup sont majorées.
            laborCost += (hNorm + hExtra) * HOURLY_RATE;
        }
    });

    // 4. Déplacement (Si non inclus)
    const travelCost = parseFloat(document.getElementById('travel-costs').value) || 0;
    const travelIncluded = document.getElementById('travel-incl').checked;
    
    if (!travelIncluded) total += travelCost;

    total += laborCost;

    // Affichage (Assurez-vous d'avoir un élément <span id="total-price">0.00</span> dans votre HTML, sinon console.log)
    const totalEl = document.getElementById('total-price');
    if(totalEl) totalEl.textContent = total.toFixed(2);
    else console.log("Total calculé : " + total.toFixed(2));
}

// ============================================================
// FONCTIONS D'EXTRACTION DE DONNÉES (COMPATIBLE NOUVEAU DESIGN)
// ============================================================

// 1. Récupération des Techniciens
function getTechniciansData() {
    // CORRECTION : On cible uniquement '.draggable-item' pour ignorer l'en-tête
    const rows = document.querySelectorAll('.draggable-item.grid-cols-tech'); 
    
    return Array.from(rows).map(row => {
        const sel = row.querySelector('.technician-select');
        // Sécurité supplémentaire : si pas de select trouvé, on ignore la ligne
        if (!sel) return null; 

        return {
            technician_id: sel.value,
            technician_name: sel.options[sel.selectedIndex]?.text || "",
            work_date: row.querySelector('.tech-date').value,
            hours_normal: parseFloat(row.querySelector('.tech-hours-normal').value) || 0,
            hours_extra: parseFloat(row.querySelector('.tech-hours-extra').value) || 0,
            included: row.querySelector('.tech-included').checked
        };
    })
    .filter(t => t !== null && t.technician_id); // On nettoie les résultats nuls
}

// 2. Récupération du Matériel (Pièces détachées)
function getMaterialsData() {
    // CORRECTION : On cible uniquement '.draggable-item' pour ignorer l'en-tête
    const rows = document.querySelectorAll('.draggable-item.grid-cols-material');
    
    return Array.from(rows).map(row => {
        const sel = row.querySelector('.material-select');
        const nameInput = row.querySelector('.material-name-input');
        
        if (!sel || !nameInput) return null;

        // On récupère l'ID si c'est un article du catalogue, sinon null
        const matId = sel.value || null;
        
        return {
            material_id: matId,
            material_name: nameInput.value || (sel.options[sel.selectedIndex]?.text) || "",
            product_code: row.querySelector('.material-code').value,
            quantity: parseFloat(row.querySelector('.material-qty').value) || 0,
            unit_price: parseFloat(row.querySelector('.material-price').value) || 0,
            discount: parseFloat(row.querySelector('.material-discount').value) || 0,
            total_price: parseFloat(row.querySelector('.material-total').value) || 0,
            included: row.querySelector('.material-incl').checked
        };
    })
    .filter(m => m !== null && (m.material_name || m.product_code));
}

// 3. Récupération des Travaux (Converti en texte)
function getWorkData() {
    const inputs = document.querySelectorAll('.work-line-input');
    
    const lines = Array.from(inputs).map(input => {
        const val = input.value.trim();
        // ASTUCE : Si la ligne est vide, on renvoie un espace insécable ("\u00A0")
        // Cela force le PDF à afficher une ligne de hauteur normale.
        return val === "" ? "\u00A0" : val;
    });
    
    return lines.join("\n"); 
}

// Appelle l'API de correspondance tarifaire quand on coche un équipement
  async function applyContractPriceFromCheckbox(checkbox) {
  if (!checkbox.checked) return;

  // Condition 1 : client avec contrat actif
  if (!currentClientHasContract) return;

  // Condition 2 : type de rapport = Service d'entretien
  const typeSelect  = document.getElementById('report-type');
  const selectedTypes = Array.from(typeSelect?.selectedOptions || [])
                             .map(o => o.value.toLowerCase());
  const isEntretien = selectedTypes.some(t =>
    t.includes("service d'entretien") ||
    t.includes('service-wartung')     ||
    t.includes('wartung')
  );
  if (!isEntretien) return;

  const brand = checkbox.dataset.brand || '';
  const model = checkbox.dataset.model || '';
  if (!brand) return;

  try {
    const params = new URLSearchParams({ brand, model });
    const match  = await fetch(`/api/contract-prices/match?${params}`).then(r => r.json());
    if (!match) return;

    // Évite les doublons (par code produit)
    const container = document.getElementById('materials-list');
    const existing  = Array.from(container.querySelectorAll('.material-code'))
                           .map(i => i.value.toLowerCase().trim());
    if (match.product_code && existing.includes(match.product_code.toLowerCase())) return;

    // Ajoute la ligne matériel
    addMaterialRow({
      material_id:   match.material_id,
      material_name: match.material_name,
      product_code:  match.product_code || '',
      quantity:      1,
      unit_price:    parseFloat(match.price),
      discount:      0,
      total_price:   parseFloat(match.price),
      included:      false,
    });

    if (window.toast) {
      toast.success(
        'Tarif contractuel appliqué',
        `${match.product_code ? `[${match.product_code}] ` : ''}${match.material_name} — ${parseFloat(match.price).toFixed(2)} CHF`
      );
    }

    // Scroll vers matériaux
    const secMat = document.getElementById('sec-material');
    if (secMat) {
      secMat.classList.add('open');
      setTimeout(() => secMat.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
    }
  } catch(e) { console.error('Erreur tarif contractuel:', e); }
}

window.applyContractPriceFromCheckbox = applyContractPriceFromCheckbox;