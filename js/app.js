/* ============================================================================
   CONTROLADOR PRINCIPAL · CARTEIRA ESTILO DRIVVO (PWA + SUPABASE REALTIME)
============================================================================ */
(function (global) {
  "use strict";

  const FE = global.FinanceEngine;
  const SB = global.SupabaseSync;

  const K_V3 = "carteira.v3";
  const K_V2 = "carteira.v2";
  const K_V1 = "carteira.v1";
  const K_LOCAL_BYPASS = "carteira.local_bypass";
  const DB_NAME = "CarteiraDB";
  const DB_STORE = "snapshots";

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  let S = loadLocalState();
  let currentTab = "dash";
  let closeSubTab = "closing"; // 'closing' | 'account'
  let closeMode = "guided"; // 'guided' | 'quick'
  let allocChartMode = "cat";
  let privacyMode = false;
  let charts = {};
  let editAssetId = null;
  let closeDraft = null;
  let snapshotTimer = null;
  let authMode = "signin"; // 'signin' | 'signup'
  let currentTxType = "ODOMETRO";
  let lastSyncError = null;

  const R = (n) => privacyMode ? "R$ •••••" : Number(n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const Rraw = (n) => Number(n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const P = (n, d = 2) => Number(n || 0).toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d }) + "%";

  function showToast(msg) {
    const box = $("#toastBox");
    if (!box) return;
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  /* ==========================================================================
     1. PERSISTÊNCIA LOCAL (localStorage + IndexedDB)
  ========================================================================== */
  function loadLocalState() {
    for (const key of [K_V3, K_V2, K_V1]) {
      try {
        const raw = JSON.parse(localStorage.getItem(key));
        if (raw && Array.isArray(raw.assets)) return FE.normalizeState(raw);
      } catch (e) {}
    }
    return FE.seedInitialState();
  }

  function openIDB() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) return reject(new Error("Sem IndexedDB"));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE, { keyPath: "id", autoIncrement: true });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveIDBSnapshot(reason = "Alteração") {
    try {
      const db = await openIDB();
      const tx = db.transaction(DB_STORE, "readwrite");
      const store = tx.objectStore(DB_STORE);
      const total = S.assets.reduce((acc, a) => acc + a.balance, 0);
      store.add({
        ts: new Date().toISOString(),
        reason,
        total: FE.round2(total),
        assetsCount: S.assets.length,
        historyCount: S.history.length,
        data: JSON.parse(JSON.stringify(S))
      });
      const keysReq = store.getAllKeys();
      keysReq.onsuccess = () => {
        const keys = keysReq.result;
        if (keys.length > 25) keys.slice(0, keys.length - 25).forEach((k) => store.delete(k));
      };
    } catch (e) {}
  }

  async function listIDBSnapshots() {
    try {
      const db = await openIDB();
      return await new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, "readonly");
        const req = tx.objectStore(DB_STORE).getAll();
        req.onsuccess = () => resolve((req.result || []).reverse());
        req.onerror = () => resolve([]);
      });
    } catch (e) {
      return [];
    }
  }

  function persistLocal(reason = "Atualização", immediateSnap = false) {
    S.rev = FE.num(S.rev, 0) + 1;
    S.updatedAt = new Date().toISOString();
    try {
      localStorage.setItem(K_V3, JSON.stringify(S));
      localStorage.setItem(K_V1, JSON.stringify({ cdi: S.macro.cdi, assets: S.assets, history: S.history }));
    } catch (e) {}

    if (immediateSnap) saveIDBSnapshot(reason);
    else {
      clearTimeout(snapshotTimer);
      snapshotTimer = setTimeout(() => saveIDBSnapshot(reason), 2500);
    }
  }

  function dbSyncNotice(promise) {
    if (!SB.getUser()) return;
    promise.then(() => {
      lastSyncError = null;
    }).catch((err) => {
      console.warn("Supabase sync erro:", err);
      lastSyncError = err;
      SB.emitStatus("error", err.message);
      showToast("⚠️ Salvo localmente. Erro ao sincronizar: " + (err.message || "sem conexão"));
    });
  }

  /* ==========================================================================
     2. AUTENTICAÇÃO & REALTIME SUPABASE
  ========================================================================== */
  function checkPairingHash() {
    try {
      if (!location.hash.startsWith("#sb=")) return;
      const b64 = location.hash.slice(4);
      const parsed = JSON.parse(decodeURIComponent(escape(atob(b64))));
      if (parsed && parsed.url && parsed.anonKey) {
        global.saveSupabaseConfig(parsed.url, parsed.anonKey);
        history.replaceState(null, "", location.pathname + location.search);
        showToast("🔗 Projeto Supabase configurado no aparelho!");
      }
    } catch (e) {}
  }

  function toggleAuthOverlay(show) {
    const ov = $("#authOverlay");
    if (!ov) return;
    ov.classList.toggle("hidden", !show);
    if (show) renderAuthScreen();
  }

  function setAuthMode(mode) {
    authMode = mode;
    renderAuthScreen();
  }

  function renderAuthScreen() {
    const cfg = global.getSupabaseConfig();
    const hasCfg = Boolean(cfg.url && cfg.anonKey);
    $("#authSignInTab").classList.toggle("active", authMode === "signin");
    $("#authSignUpTab").classList.toggle("active", authMode === "signup");
    $("#authSubmitBtn").textContent = authMode === "signin" ? "Entrar na Conta" : "Criar Conta Grátis";
    $("#authSbUrl").value = cfg.url || "";
    $("#authSbKey").value = cfg.anonKey || "";
    $("#authConfigBox").open = !hasCfg;
    $("#authConfigStatus").textContent = hasCfg ? "✅ Projeto Supabase conectado" : "⚠️ Informe URL e Anon Key do Supabase";
    $("#authErr").textContent = "";
  }

  function saveAuthSupabaseConfig() {
    const url = $("#authSbUrl").value.trim();
    const key = $("#authSbKey").value.trim();
    if (!url || !key) {
      $("#authErr").textContent = "Preencha a Project URL e a Anon Key do Supabase.";
      return;
    }
    global.saveSupabaseConfig(url, key);
    SB.initClient();
    renderAuthScreen();
    showToast("Supabase configurado! Agora entre ou crie sua conta.");
  }

  async function submitAuthForm(ev) {
    if (ev) ev.preventDefault();
    $("#authErr").textContent = "";

    if (!SB.isConfigured()) {
      const url = $("#authSbUrl").value.trim();
      const key = $("#authSbKey").value.trim();
      if (url && key) {
        global.saveSupabaseConfig(url, key);
        SB.initClient();
      } else {
        $("#authConfigBox").open = true;
        $("#authErr").textContent = "Configure a Project URL e Anon Key do Supabase acima (ou clique em 'Usar em Modo Local').";
        return;
      }
    }

    const email = ($("#authEmail").value || "").trim();
    const pass = $("#authPass").value || "";
    if (!email || pass.length < 6) {
      $("#authErr").textContent = "Informe um e-mail válido e senha com pelo menos 6 caracteres.";
      return;
    }

    const btn = $("#authSubmitBtn");
    btn.disabled = true;
    try {
      if (authMode === "signin") {
        await SB.signIn(email, pass);
        await onAuthenticatedUser();
        showToast("👋 Bem-vindo de volta!");
      } else {
        const res = await SB.signUp(email, pass);
        if (res.session) {
          await onAuthenticatedUser();
          showToast("🎉 Conta criada e sincronizada!");
        } else {
          $("#authErr").style.color = "var(--ac)";
          $("#authErr").textContent = "Conta criada! Confira seu e-mail para confirmar o cadastro (ou desative 'Confirm email' no Supabase Auth).";
        }
      }
    } catch (err) {
      $("#authErr").style.color = "var(--dg)";
      $("#authErr").textContent = err.message || "Falha na autenticação.";
    } finally {
      btn.disabled = false;
    }
  }

  function continueLocalMode() {
    localStorage.setItem(K_LOCAL_BYPASS, "1");
    toggleAuthOverlay(false);
    SB.emitStatus("local");
    renderAll();
    showToast("Modo Local ativo. Conecte ao Supabase quando quiser na aba Conta.");
  }

  async function onAuthenticatedUser() {
    localStorage.removeItem(K_LOCAL_BYPASS);
    toggleAuthOverlay(false);
    try {
      const remote = await SB.fetchOrMigrateState(S);
      if (remote) {
        S = remote;
        persistLocal("Sincronização inicial Supabase", true);
      }
      lastSyncError = null;
      SB.subscribeRealtime(handleRealtimeEvent);
      renderAll();
    } catch (err) {
      console.error(err);
      lastSyncError = err;
      SB.emitStatus("error", err.message);
      renderAll();
      showToast("⚠️ Erro ao carregar dados do Supabase: " + (err.message || "verifique as permissões SQL"));
    }
  }

  function handleRealtimeEvent(table, eventType, newRow, oldRow) {
    let changed = false;
    if (table === "assets") {
      if (eventType === "DELETE" && oldRow?.id) {
        S.assets = S.assets.filter((a) => a.id !== oldRow.id);
        changed = true;
      } else if (newRow) {
        const idx = S.assets.findIndex((a) => a.id === newRow.id);
        if (idx >= 0) S.assets[idx] = newRow;
        else S.assets.push(newRow);
        changed = true;
      }
    } else if (table === "transactions") {
      if (eventType === "DELETE" && oldRow?.id) {
        S.transactions = S.transactions.filter((t) => t.id !== oldRow.id);
        changed = true;
      } else if (newRow) {
        const idx = S.transactions.findIndex((t) => t.id === newRow.id);
        if (idx >= 0) S.transactions[idx] = newRow;
        else S.transactions.unshift(newRow);
        changed = true;
      }
    } else if (table === "monthly_closings") {
      if (eventType === "DELETE" && oldRow?.id) {
        S.history = S.history.filter((h) => h.id !== oldRow.id);
        changed = true;
      } else if (newRow) {
        const idx = S.history.findIndex((h) => h.id === newRow.id || h.key === newRow.key);
        if (idx >= 0) S.history[idx] = newRow;
        else S.history.push(newRow);
        changed = true;
      }
    } else if (table === "user_settings" && newRow) {
      S.macro = { cdi: FE.num(newRow.cdi, 14.47), ipca: FE.num(newRow.ipca, 4.5), selic: FE.num(newRow.selic, 14.75) };
      S.goals = {
        patrimonio: FE.num(newRow.goal_patrimonio, 100000),
        rendaMensal: FE.num(newRow.goal_renda_mensal, 1000),
        aporteMensalEstimado: FE.num(newRow.aporte_mensal_est, 1500)
      };
      S.settings.theme = newRow.theme || "auto";
      S.settings.groupMode = newRow.group_mode || "broker";
      S.settings.autoBackupOnClose = Boolean(newRow.auto_backup);
      changed = true;
    }

    if (changed) {
      persistLocal("Sync Tempo Real");
      renderAll();
    }
  }

  async function logoutAccount() {
    if (!confirm("Sair da conta Supabase neste aparelho?")) return;
    await SB.signOut();
    toggleAuthOverlay(true);
    showToast("Sessão encerrada.");
  }

  /* ==========================================================================
     3. NAVEGAÇÃO, TEMA E HEADER
  ========================================================================== */
  function setTab(tab) {
    currentTab = tab;
    ["dash", "banks", "timeline", "close"].forEach((t) => {
      $("#tab-" + t).classList.toggle("hidden", t !== tab);
    });
    $$("[data-tab]").forEach((btn) => btn.classList.toggle("active", btn.dataset.tab === tab));

    if (tab === "dash") renderDashboard();
    if (tab === "banks") renderWallet();
    if (tab === "timeline") renderTimeline();
    if (tab === "close") renderCloseAndAccountTab();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function setCloseSubTab(sub) {
    closeSubTab = sub;
    renderCloseAndAccountTab();
  }

  function togglePrivacy() {
    privacyMode = !privacyMode;
    $("#btnPrivacy").textContent = privacyMode ? "🙈" : "👁️";
    renderAll();
  }

  function applyTheme() {
    const t = S.settings.theme || "auto";
    if (t === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", t);
  }

  function cycleTheme() {
    const order = ["auto", "dark", "light"];
    S.settings.theme = order[(order.indexOf(S.settings.theme || "auto") + 1) % order.length];
    applyTheme();
    persistLocal("Tema");
    dbSyncNotice(SB.saveSettingsDB(S));
    renderDashboard();
    showToast("Tema: " + ({ auto: "Automático", dark: "Escuro", light: "Claro" }[S.settings.theme]));
  }

  function renderHeader() {
    const cdiM = FE.toMonthly(S.macro.cdi) * 100;
    $("#macroSummary").textContent = `CDI ${P(S.macro.cdi)} (${P(cdiM)}/m) · IPCA ${P(S.macro.ipca)} · Selic ${P(S.macro.selic)}`;
  }

  function setupStatusBadge() {
    SB.onStatusChange((status, _detail, user) => {
      const badge = $("#cloudBadge");
      if (!badge) return;
      if (status === "realtime" && user) {
        badge.textContent = "🟢 Tempo Real";
        badge.title = `Logado como ${user.email}`;
      } else if (status === "connecting") {
        badge.textContent = "🔄 Conectando...";
      } else if (status === "offline") {
        badge.textContent = "🟡 Offline";
      } else if (status === "error") {
        badge.textContent = "🔴 Erro Sync";
      } else {
        badge.textContent = "🔑 Modo Local";
      }
    });
  }

  /* ==========================================================================
     4. DASHBOARD & GRÁFICOS
  ========================================================================== */
  const sortedHistory = () => [...S.history].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const getPrevHistory = (monthKey) => sortedHistory().filter((h) => h.key < monthKey).pop() || null;

  function getLastAssetBalance(asset, beforeMonthKey = "9999-99") {
    const prev = getPrevHistory(beforeMonthKey);
    if (!prev) return null;
    if (prev.snapV2 && prev.snapV2[asset.id]) return FE.num(prev.snapV2[asset.id].balance, null);
    if (prev.snap && prev.snap[asset.name] !== undefined) return FE.num(prev.snap[asset.name], null);
    return null;
  }

  function makeChart(id, config) {
    if (charts[id]) charts[id].destroy();
    config.options = Object.assign({ responsive: true, maintainAspectRatio: false }, config.options || {});
    const ctx = $("#" + id);
    if (ctx) charts[id] = new Chart(ctx, config);
  }

  function setAllocChart(mode) {
    allocChartMode = mode;
    $("#allocCatBtn").classList.toggle("active", mode === "cat");
    $("#allocLiqBtn").classList.toggle("active", mode === "liquidity");
    $("#c2Title").textContent = mode === "cat" ? "🍰 Alocação por Categoria" : "💧 Alocação por Liquidez";
    renderDashboardCharts();
  }

  function renderDashboard() {
    const total = S.assets.reduce((s, a) => s + a.balance, 0);
    const netMonth = S.assets.reduce((s, a) => s + FE.calcAsset(a, S.macro).n, 0);
    const w = total > 0 ? netMonth / total : 0;
    const proj12 = total * (Math.pow(1 + w, 12) - 1);
    const cdiM = FE.toMonthly(S.macro.cdi);
    const pctCdi = cdiM > 0 ? (w / cdiM) * 100 : 0;

    const H = sortedHistory();
    const lastH = H.length ? H[H.length - 1] : null;
    const deltaTotal = lastH ? total - lastH.total : 0;
    const deltaPct = lastH && lastH.total > 0 ? (deltaTotal / lastH.total) * 100 : 0;

    const totalAportes = H.reduce((s, h) => s + h.aporte, 0);
    const totalGanhos = H.reduce((s, h) => s + h.rend + (h.val || 0), 0);

    // Resumo do mês corrente vindo da Linha do Tempo
    const curMonth = FE.currentMonthKey();
    const monthTxs = S.transactions.filter((t) => (t.txDate || "").startsWith(curMonth));
    const monthAportes = monthTxs.reduce((s, t) => {
      if (t.txType === "APORTE") return s + t.amount;
      if (t.txType === "RESGATE") return s - t.amount;
      if (t.txType === "ODOMETRO") return s + t.amount;
      return s;
    }, 0);

    const alerts = [];
    if (!SB.getUser()) {
      alerts.push(`
        <div class="banner info">
          <span>🔑 <b>Modo Local:</b> conecte sua conta Supabase para sincronizar em tempo real com o celular.</span>
          <button type="button" class="sm s" onclick="toggleAuthOverlay(true)">Entrar / Conectar</button>
        </div>
      `);
    } else if (lastSyncError) {
      const isPerm = lastSyncError.code === "42501" || String(lastSyncError.message || "").includes("permission denied");
      alerts.push(`
        <div class="banner warn">
          <span>⚠️ <b>Erro de sincronização (${esc(lastSyncError.code || "Supabase")}):</b> ${isPerm ? "Falta liberar as permissões (GRANT) nas tabelas do Supabase. Copie o schema.sql atualizado e rode no SQL Editor." : esc(lastSyncError.message || "Falha ao sincronizar")}</span>
          <div style="display:flex; gap:6px; flex-wrap:wrap">
            <button type="button" class="sm" onclick="copySqlSchema()">📋 Copiar schema.sql</button>
            <button type="button" class="sm p" onclick="forceFullResync()">🔄 Sincronizar Agora</button>
          </div>
        </div>
      `);
    }
    const today = new Date();
    const maturingSoon = S.assets.filter((a) => {
      if (!a.maturityDate) return false;
      const diff = Math.ceil((new Date(a.maturityDate + "T00:00:00") - today) / 86400000);
      return diff <= 30;
    });
    if (maturingSoon.length) {
      alerts.push(`<div class="banner warn"><span>⏰ <b>Vencimento próximo:</b> ${maturingSoon.map((a) => `${esc(a.name)} (${a.maturityDate.split("-").reverse().join("/")})`).join(", ")}</span><button type="button" class="sm" onclick="setTab('banks')">Ver</button></div>`);
    }
    $("#dashAlerts").innerHTML = alerts.join("");

    const kpis = [
      {
        label: "Patrimônio Total",
        val: R(total),
        sub: lastH
          ? `<span class="${deltaTotal >= 0 ? "pos" : "neg"}">${deltaTotal >= 0 ? "+" : ""}${R(deltaTotal)} (${P(deltaPct)})</span> vs. ${FE.formatMonthKey(lastH.key)}`
          : `${S.assets.length} ativos em ${new Set(S.assets.map((a) => a.broker)).size} bancos`
      },
      {
        label: "Renda Passiva Líquida / mês",
        val: R(netMonth),
        sub: `Equivale a ${P(pctCdi, 1)} do CDI`
      },
      {
        label: "Taxa Líquida Média",
        val: P(w * 100) + " a.m.",
        sub: P((Math.pow(1 + w, 12) - 1) * 100) + " a.a. composta"
      },
      {
        label: "Projeção 12 Meses",
        val: R(proj12),
        sub: `Saldo est.: ${R(total + proj12)}`
      },
      {
        label: `Movimentado em ${FE.formatMonthKey(curMonth)}`,
        val: R(monthAportes),
        sub: `${monthTxs.length} ${monthTxs.length === 1 ? "registro" : "registros"} na Timeline`
      },
      {
        label: H.length ? "Ganhos Acumulados (Hist.)" : "Fechamentos Salvos",
        val: H.length ? R(totalGanhos) : "0 meses",
        sub: H.length ? `Aportes líquidos: ${R(totalAportes)}` : `<a href="#" onclick="setTab('close');return false" style="color:var(--ac)">Fechar ${FE.formatMonthKey(curMonth)} →</a>`
      }
    ];

    $("#kpis").innerHTML = kpis.map((k) => `
      <div class="kpi"><small>${k.label}</small><b>${k.val}</b><span class="sub">${k.sub}</span></div>
    `).join("");

    // Metas
    const gPat = Math.max(1, FE.num(S.goals.patrimonio, 100000));
    const gRen = Math.max(1, FE.num(S.goals.rendaMensal, 1000));
    const aporteEst = FE.num(S.goals.aporteMensalEstimado, 0);
    const pctPat = Math.min(100, (total / gPat) * 100);
    const pctRen = Math.min(100, (netMonth / gRen) * 100);
    const monthsPat = FE.estimateMonthsToGoal(total, w, aporteEst, gPat);
    const monthsRen = w > 0 ? FE.estimateMonthsToGoal(total, w, aporteEst, gRen / w) : null;

    $("#goalsGrid").innerHTML = `
      <div style="background:var(--bg); border:1px solid var(--bd); border-radius:12px; padding:12px">
        <div style="display:flex; justify-content:space-between; margin-bottom:6px">
          <span>Meta de Patrimônio: <b>${R(gPat)}</b></span><b class="pos">${P(pctPat, 1)}</b>
        </div>
        <div class="pbar"><i style="width:${pctPat}%"></i></div>
        <div class="mu" style="font-size:12px; margin-top:6px">Faltam ${R(Math.max(0, gPat - total))} · Prazo est.: <b>${FE.formatMonthsDuration(monthsPat)}</b></div>
      </div>
      <div style="background:var(--bg); border:1px solid var(--bd); border-radius:12px; padding:12px">
        <div style="display:flex; justify-content:space-between; margin-bottom:6px">
          <span>Meta Renda Passiva: <b>${R(gRen)}/mês</b></span><b class="pos">${P(pctRen, 1)}</b>
        </div>
        <div class="pbar"><i style="width:${pctRen}%"></i></div>
        <div class="mu" style="font-size:12px; margin-top:6px">Faltam ${R(Math.max(0, gRen - netMonth))}/mês · Prazo est.: <b>${FE.formatMonthsDuration(monthsRen)}</b></div>
      </div>
    `;

    renderDashboardCharts();
  }

  function renderDashboardCharts() {
    const cs = getComputedStyle(document.documentElement);
    Chart.defaults.color = cs.getPropertyValue("--mu").trim() || "#8c98ba";
    Chart.defaults.borderColor = cs.getPropertyValue("--bd").trim() || "#242f52";

    const pal = ["#22c993", "#6c8cff", "#ffb85c", "#ff6b81", "#b58cff", "#4dd0e1", "#c0ca33"];
    const H = sortedHistory();
    const totalNow = S.assets.reduce((s, a) => s + a.balance, 0);
    const netNow = S.assets.reduce((s, a) => s + FE.calcAsset(a, S.macro).n, 0);

    let evoLabels = H.map((h) => FE.formatMonthKey(h.key));
    let evoTotals = H.map((h) => h.total);
    let evoAportes = [];
    if (H.length) {
      const baseCap = H[0].initTotal !== null ? H[0].initTotal : Math.max(0, H[0].total - H[0].rend - (H[0].val || 0) - H[0].aporte);
      let acc = baseCap;
      H.forEach((h) => { acc += h.aporte; evoAportes.push(FE.round2(acc)); });
    } else {
      evoLabels = ["Hoje"];
      evoTotals = [totalNow];
      evoAportes = [totalNow];
    }

    makeChart("c1", {
      type: "line",
      data: {
        labels: evoLabels,
        datasets: [
          { label: "Patrimônio Total", data: evoTotals, borderColor: pal[0], backgroundColor: "rgba(34,201,147,0.16)", fill: true, tension: 0.3 },
          { label: "Capital Aportado", data: evoAportes, borderColor: pal[1], borderDash: [5, 5], fill: false, tension: 0.2 }
        ]
      },
      options: {
        scales: { y: { ticks: { callback: (v) => privacyMode ? "•••" : Rraw(v) } } },
        plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${R(c.raw)}` } } }
      }
    });

    makeChart("c4", {
      type: "bar",
      data: {
        labels: H.length ? H.map((h) => FE.formatMonthKey(h.key)) : ["Est. Mês"],
        datasets: [
          { label: "Rendimentos / Div.", data: H.length ? H.map((h) => h.rend) : [FE.round2(netNow)], backgroundColor: pal[0], borderRadius: 5 },
          { label: "Valorização RV", data: H.length ? H.map((h) => h.val || 0) : [0], backgroundColor: pal[2], borderRadius: 5 },
          { label: "Aportes", data: H.length ? H.map((h) => h.aporte) : [0], backgroundColor: pal[1], borderRadius: 5 }
        ]
      },
      options: {
        scales: { y: { ticks: { callback: (v) => privacyMode ? "•••" : Rraw(v) } } },
        plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${R(c.raw)}` } } }
      }
    });

    const gf = allocChartMode === "liquidity" ? "liquidity" : "cat";
    const grpAlloc = {};
    S.assets.forEach((a) => { const k = a[gf] || "Outros"; grpAlloc[k] = (grpAlloc[k] || 0) + a.balance; });
    makeChart("c2", {
      type: "doughnut",
      data: { labels: Object.keys(grpAlloc), datasets: [{ data: Object.values(grpAlloc), backgroundColor: pal, borderWidth: 0 }] },
      options: {
        cutout: "60%",
        plugins: { tooltip: { callbacks: { label: (c) => `${c.label}: ${R(c.raw)} (${P(totalNow ? (c.raw / totalNow) * 100 : 0, 1)})` } } }
      }
    });

    const grpBroker = {};
    S.assets.forEach((a) => { grpBroker[a.broker] = (grpBroker[a.broker] || 0) + a.balance; });
    const sortedBrokers = Object.entries(grpBroker).sort((a, b) => b[1] - a[1]);
    makeChart("c3", {
      type: "bar",
      data: { labels: sortedBrokers.map((x) => x[0]), datasets: [{ data: sortedBrokers.map((x) => x[1]), backgroundColor: pal[1], borderRadius: 6 }] },
      options: {
        indexAxis: "y",
        scales: { x: { ticks: { callback: (v) => privacyMode ? "•••" : Rraw(v) } } },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (c) => `${R(c.raw)} (${P(totalNow ? (c.raw / totalNow) * 100 : 0, 1)})` } }
        }
      }
    });
  }

  /* ==========================================================================
     5. ABA BANCOS / CARTEIRA
  ========================================================================== */
  function setGroupMode(mode) {
    S.settings.groupMode = mode;
    persistLocal("Modo visualização");
    dbSyncNotice(SB.saveSettingsDB(S));
    renderWallet();
  }

  const catBadgeClass = (cat) => cat === "Renda Fixa" ? "c0" : cat === "FII" ? "c1" : "c2";

  function formatRelativeCheck(iso) {
    if (!iso) return "Sem leitura de odômetro";
    const diffDays = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
    if (diffDays <= 0) return "Conferido hoje";
    if (diffDays === 1) return "Conferido ontem";
    return `Conferido há ${diffDays}d`;
  }

  function renderAssetCardHTML(a, portfolioTotal) {
    const c = FE.calcAsset(a, S.macro);
    const pctCart = portfolioTotal > 0 ? (a.balance / portfolioTotal) * 100 : 0;
    const prevBal = getLastAssetBalance(a);
    let deltaBadge = "";
    if (prevBal !== null && prevBal > 0) {
      const d = a.balance - prevBal;
      deltaBadge = `<span class="b ${d >= 0 ? "c0" : "cdg"}">${d >= 0 ? "▲" : "▼"} ${R(d)} (${P((d / prevBal) * 100, 1)})</span>`;
    }

    return `
      <div class="asset-item">
        <div class="asset-top">
          <div>
            <div class="asset-title">${esc(a.name)}</div>
            <div class="asset-badges">
              <span class="b ${catBadgeClass(a.cat)}">${esc(a.cat)}</span>
              <span class="b">💧 ${esc(a.liquidity || "Diária")}</span>
              <span class="b c1">🧭 ${formatRelativeCheck(a.lastOdometerAt)}</span>
              ${a.irMode === "auto" ? `<span class="b">IR Auto (${P(c.irRate, 1)})</span>` : ""}
              ${deltaBadge}
            </div>
            <div class="mu" style="font-size:12px; margin-top:5px">${esc(FE.formatRuleLabel(a, S.macro))} · ${P(pctCart, 1)} da carteira</div>
          </div>
          <div style="display:flex; gap:5px; flex-shrink:0">
            <button type="button" class="sm" onclick="openAssetModal('${a.id}')" title="Editar ativo">✏️</button>
            <button type="button" class="sm d" onclick="deleteAsset('${a.id}')" title="Excluir">🗑</button>
          </div>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px">
          <div>
            <small class="mu" style="display:block; font-size:11px">Saldo Atual</small>
            <b style="font-size:17px">${R(a.balance)}</b>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap">
            <button type="button" class="sm s" onclick="openTxModal('ODOMETRO', '${a.id}')">🧭 Odômetro</button>
            <button type="button" class="sm p" onclick="openTxModal('APORTE', '${a.id}')">➕ Lançar</button>
          </div>
        </div>

        <div class="asset-metrics">
          <div><small>Bruto / mês</small><b>${R(c.g)}</b></div>
          <div><small>IR (${P(c.irRate, 1)})</small><b>${R(c.irValue)}</b></div>
          <div><small>Líquido / mês</small><b class="pos">${R(c.n)}</b></div>
        </div>
      </div>
    `;
  }

  function renderWallet() {
    const mode = S.settings.groupMode || "broker";
    $$("[data-gmode]").forEach((b) => b.classList.toggle("active", b.dataset.gmode === mode));

    const q = ($("#walletSearch").value || "").trim().toLowerCase();
    const catFilter = $("#walletCatFilter").value;
    const total = S.assets.reduce((s, a) => s + a.balance, 0);

    const filtered = S.assets.filter((a) => {
      const mQ = !q || a.name.toLowerCase().includes(q) || a.broker.toLowerCase().includes(q);
      const mC = !catFilter || a.cat === catFilter;
      return mQ && mC;
    });

    if (!filtered.length) {
      $("#walletContent").innerHTML = `<div class="card mu">Nenhum ativo encontrado.</div>`;
      return;
    }

    if (mode === "all") {
      const sorted = [...filtered].sort((a, b) => b.balance - a.balance);
      $("#walletContent").innerHTML = `
        <div class="card">
          <div class="sc">
            <table>
              <thead>
                <tr><th>Ativo</th><th>Cat.</th><th>Banco</th><th class="n">Saldo</th><th class="n">%</th><th>Regra</th><th class="n">Líq./mês</th><th>Ações</th></tr>
              </thead>
              <tbody>
                ${sorted.map((a) => {
                  const c = FE.calcAsset(a, S.macro);
                  return `
                    <tr>
                      <td><b>${esc(a.name)}</b></td>
                      <td><span class="b ${catBadgeClass(a.cat)}">${esc(a.cat)}</span></td>
                      <td><span class="b">${esc(a.broker)}</span></td>
                      <td class="n"><b>${R(a.balance)}</b></td>
                      <td class="n">${P(total ? (a.balance / total) * 100 : 0, 1)}</td>
                      <td>${esc(FE.formatRuleLabel(a, S.macro))}</td>
                      <td class="n pos"><b>${R(c.n)}</b></td>
                      <td>
                        <button type="button" class="sm s" onclick="openTxModal('ODOMETRO','${a.id}')">🧭</button>
                        <button type="button" class="sm p" onclick="openTxModal('APORTE','${a.id}')">➕</button>
                        <button type="button" class="sm" onclick="openAssetModal('${a.id}')">✏️</button>
                        <button type="button" class="sm d" onclick="deleteAsset('${a.id}')">🗑</button>
                      </td>
                    </tr>
                  `;
                }).join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;
      return;
    }

    const gf = mode === "cat" ? "cat" : "broker";
    const groups = {};
    filtered.forEach((a) => {
      const key = a[gf] || "Outros";
      if (!groups[key]) groups[key] = [];
      groups[key].push(a);
    });

    const sortedGroups = Object.entries(groups).sort((a, b) => b[1].reduce((s, x) => s + x.balance, 0) - a[1].reduce((s, x) => s + x.balance, 0));

    $("#walletContent").innerHTML = sortedGroups.map(([groupName, items]) => {
      const gSum = items.reduce((s, x) => s + x.balance, 0);
      const gNet = items.reduce((s, x) => s + FE.calcAsset(x, S.macro).n, 0);
      const gPct = total > 0 ? (gSum / total) * 100 : 0;

      return `
        <details class="bank-card" open>
          <summary class="bank-hd">
            <div class="bank-hd-left">
              <div class="bank-avatar">${esc(groupName.slice(0, 2).toUpperCase())}</div>
              <div>
                <b style="font-size:15px">${esc(groupName)}</b>
                <div class="mu" style="font-size:12px">${items.length} ${items.length === 1 ? "ativo" : "ativos"} · ${P(gPct, 1)} da carteira</div>
              </div>
            </div>
            <div class="bank-hd-right">
              <b style="font-size:16px">${R(gSum)}</b>
              <div class="pos" style="font-size:12px">+${R(gNet)}/mês</div>
            </div>
          </summary>
          <div class="bank-body">
            ${mode === "broker" ? `<div style="display:flex; justify-content:flex-end"><button type="button" class="sm" data-broker="${esc(groupName)}" onclick="openAssetModal(null, this.dataset.broker)">+ Ativo em ${esc(groupName)}</button></div>` : ""}
            ${items.sort((a, b) => b.balance - a.balance).map((a) => renderAssetCardHTML(a, total)).join("")}
          </div>
        </details>
      `;
    }).join("");
  }

  /* ==========================================================================
     6. DRIVVO FAB · MODAL DE LANÇAMENTO RÁPIDO (ODÔMETRO, APORTE, RESGATE...)
  ========================================================================== */
  const dTx = $("#dTx");

  function openTxModal(type = "ODOMETRO", assetId = null) {
    if (!S.assets.length) {
      showToast("Cadastre um ativo primeiro na aba Bancos.");
      openAssetModal();
      return;
    }
    currentTxType = type;

    const opts = S.assets
      .slice()
      .sort((a, b) => a.broker.localeCompare(b.broker) || a.name.localeCompare(b.name))
      .map((a) => `<option value="${a.id}">${esc(a.broker)} · ${esc(a.name)} (${Rraw(a.balance)})</option>`)
      .join("");

    $("#tx_asset").innerHTML = opts;
    $("#tx_target").innerHTML = opts;
    if (assetId && S.assets.some((a) => a.id === assetId)) {
      $("#tx_asset").value = assetId;
    }
    if (S.assets.length > 1) {
      const other = S.assets.find((a) => a.id !== $("#tx_asset").value);
      if (other) $("#tx_target").value = other.id;
    }

    $("#tx_date").value = FE.todayISO();
    $("#tx_amount").value = "";
    $("#tx_odo_extra").value = "0";
    $("#tx_notes").value = "";
    $("#tx_rend_dest").value = "same";
    $("#txErr").textContent = "";

    selectTxType(type);
    dTx.showModal();
  }

  function selectTxType(type) {
    currentTxType = type;
    $$("[data-txtype]").forEach((b) => b.classList.toggle("active", b.dataset.txtype === type));

    const isOdo = type === "ODOMETRO";
    const isTrans = type === "TRANSFER";
    const isRend = type === "RENDIMENTO";

    $("#txTargetWrap").classList.toggle("hidden", !(isTrans || (isRend && $("#tx_rend_dest").value === "other")));
    $("#txOdoExtraWrap").classList.toggle("hidden", !isOdo);
    $("#txRendDestWrap").classList.toggle("hidden", !isRend);
    $("#txOdoPreview").classList.toggle("hidden", !isOdo);

    const lblMap = {
      ODOMETRO: "Saldo Atual no App do Banco (R$) *",
      APORTE: "Valor do Aporte (R$) *",
      RESGATE: "Valor do Resgate / Saque (R$) *",
      RENDIMENTO: "Valor do Dividendo / Rendimento (R$) *",
      TRANSFER: "Valor da Transferência (R$) *"
    };
    $("#txAmountLabel").textContent = lblMap[type] || "Valor (R$)";
    $("#txAssetLabel").textContent = isTrans ? "Banco / Ativo de Origem" : "Banco / Ativo";
    if (isTrans) $("#txTargetLabel").textContent = "Banco / Ativo de Destino";
    else $("#txTargetLabel").textContent = "Ativo que recebeu o valor";

    if (isOdo) {
      const a = S.assets.find((x) => x.id === $("#tx_asset").value);
      if (a && !$("#tx_amount").value) $("#tx_amount").value = a.balance.toFixed(2);
    }
    updateTxPreview();
  }

  function updateTxPreview() {
    const a = S.assets.find((x) => x.id === $("#tx_asset").value);
    if (!a) return;

    if (currentTxType === "RENDIMENTO") {
      $("#txTargetWrap").classList.toggle("hidden", $("#tx_rend_dest").value !== "other");
    }

    if (currentTxType !== "ODOMETRO") {
      $("#txOdoPreview").classList.add("hidden");
      return;
    }

    $("#txOdoPreview").classList.remove("hidden");
    const newBal = FE.num($("#tx_amount").value, a.balance);
    const extraAporte = FE.num($("#tx_odo_extra").value, 0);
    const diffTotal = FE.round2(newBal - a.balance);
    const rendApurado = FE.round2(newBal - a.balance - extraAporte);
    const pct = a.balance > 0 ? (rendApurado / a.balance) * 100 : 0;

    $("#odoPrevBal").textContent = R(a.balance);
    $("#odoDiffTotal").innerHTML = `<b class="${diffTotal >= 0 ? "pos" : "neg"}">${diffTotal >= 0 ? "+" : ""}${R(diffTotal)}</b>`;
    $("#odoRendApurado").innerHTML = `<b class="${rendApurado >= 0 ? "pos" : "neg"}">${rendApurado >= 0 ? "+" : ""}${R(rendApurado)} (${P(pct)})</b>`;
  }

  function saveTx() {
    const asset = S.assets.find((x) => x.id === $("#tx_asset").value);
    const txDate = $("#tx_date").value || FE.todayISO();
    const val = parseFloat($("#tx_amount").value);
    const notes = ($("#tx_notes").value || "").trim();

    if (!asset) { $("#txErr").textContent = "Selecione um ativo."; return; }
    if (!(val >= 0)) { $("#txErr").textContent = "Informe um valor válido."; return; }

    const prevBal = FE.round2(asset.balance);
    let txRecord = null;
    let targetAsset = null;

    if (currentTxType === "ODOMETRO") {
      const extraAporte = FE.num($("#tx_odo_extra").value, 0);
      const newBal = FE.round2(val);
      const rendApurado = FE.round2(newBal - prevBal - extraAporte);

      asset.balance = newBal;
      asset.lastOdometerAt = new Date().toISOString();

      txRecord = {
        id: FE.uid(),
        assetId: asset.id,
        assetName: asset.name,
        broker: asset.broker,
        targetAssetId: null,
        targetAssetName: "",
        targetBroker: "",
        txType: "ODOMETRO",
        txDate,
        amount: FE.round2(extraAporte),
        rendAmount: rendApurado,
        prevBalance: prevBal,
        newBalance: newBal,
        notes: notes || "Conferência de odômetro",
        closingKey: null,
        createdAt: new Date().toISOString()
      };
    } else if (currentTxType === "APORTE") {
      if (val <= 0) { $("#txErr").textContent = "O aporte deve ser maior que zero."; return; }
      const newBal = FE.round2(prevBal + val);
      asset.balance = newBal;
      txRecord = {
        id: FE.uid(),
        assetId: asset.id,
        assetName: asset.name,
        broker: asset.broker,
        targetAssetId: null, targetAssetName: "", targetBroker: "",
        txType: "APORTE", txDate, amount: FE.round2(val), rendAmount: 0,
        prevBalance: prevBal, newBalance: newBal,
        notes: notes || "Aporte",
        closingKey: null, createdAt: new Date().toISOString()
      };
    } else if (currentTxType === "RESGATE") {
      if (val <= 0) { $("#txErr").textContent = "O resgate deve ser maior que zero."; return; }
      const newBal = Math.max(0, FE.round2(prevBal - val));
      asset.balance = newBal;
      txRecord = {
        id: FE.uid(),
        assetId: asset.id,
        assetName: asset.name,
        broker: asset.broker,
        targetAssetId: null, targetAssetName: "", targetBroker: "",
        txType: "RESGATE", txDate, amount: FE.round2(val), rendAmount: 0,
        prevBalance: prevBal, newBalance: newBal,
        notes: notes || "Resgate",
        closingKey: null, createdAt: new Date().toISOString()
      };
    } else if (currentTxType === "RENDIMENTO") {
      if (val <= 0) { $("#txErr").textContent = "Informe o valor recebido."; return; }
      const dest = $("#tx_rend_dest").value;
      let newBal = prevBal;
      if (dest === "same") {
        newBal = FE.round2(prevBal + val);
        asset.balance = newBal;
      } else if (dest === "other") {
        targetAsset = S.assets.find((x) => x.id === $("#tx_target").value);
        if (targetAsset) targetAsset.balance = FE.round2(targetAsset.balance + val);
      }
      txRecord = {
        id: FE.uid(),
        assetId: asset.id,
        assetName: asset.name,
        broker: asset.broker,
        targetAssetId: targetAsset?.id || null,
        targetAssetName: targetAsset?.name || "",
        targetBroker: targetAsset?.broker || "",
        txType: "RENDIMENTO", txDate, amount: FE.round2(val), rendAmount: FE.round2(val),
        prevBalance: prevBal, newBalance: newBal,
        notes: notes || (dest === "same" ? "Rendimento reinvestido" : dest === "other" ? `Provento enviado p/ ${targetAsset?.name || ""}` : "Provento registrado"),
        closingKey: null, createdAt: new Date().toISOString()
      };
    } else if (currentTxType === "TRANSFER") {
      targetAsset = S.assets.find((x) => x.id === $("#tx_target").value);
      if (!targetAsset || targetAsset.id === asset.id) { $("#txErr").textContent = "Selecione um destino diferente da origem."; return; }
      if (val <= 0) { $("#txErr").textContent = "Informe um valor maior que zero."; return; }

      const newBalOrigin = Math.max(0, FE.round2(prevBal - val));
      asset.balance = newBalOrigin;
      targetAsset.balance = FE.round2(targetAsset.balance + val);

      txRecord = {
        id: FE.uid(),
        assetId: asset.id,
        assetName: asset.name,
        broker: asset.broker,
        targetAssetId: targetAsset.id,
        targetAssetName: targetAsset.name,
        targetBroker: targetAsset.broker,
        txType: "TRANSFER", txDate, amount: FE.round2(val), rendAmount: 0,
        prevBalance: prevBal, newBalance: newBalOrigin,
        notes: notes || `Transferência ${asset.broker} → ${targetAsset.broker}`,
        closingKey: null, createdAt: new Date().toISOString()
      };
    }

    S.transactions.unshift(txRecord);
    persistLocal(`${txRecord.txType}: ${asset.name}`, true);

    dbSyncNotice(Promise.all([
      SB.upsertAssetDB(asset),
      targetAsset ? SB.upsertAssetDB(targetAsset) : Promise.resolve(),
      SB.upsertTransactionDB(txRecord)
    ]));

    dTx.close();
    renderAll();
    showToast("✅ Lançamento salvo na Linha do Tempo!");
  }

  /* ==========================================================================
     7. ABA LINHA DO TEMPO (TIMELINE ESTILO DRIVVO)
  ========================================================================== */
  const TX_META = {
    ODOMETRO: { ico: "🧭", label: "Odômetro", badge: "c1" },
    APORTE: { ico: "📥", label: "Aporte", badge: "c0" },
    RESGATE: { ico: "📤", label: "Resgate", badge: "cdg" },
    RENDIMENTO: { ico: "💰", label: "Rendimento", badge: "c2" },
    TRANSFER: { ico: "🔄", label: "Transferência", badge: "cpu" }
  };

  function formatDayTitle(dateStr) {
    const today = FE.todayISO();
    if (dateStr === today) return `Hoje · ${dateStr.split("-").reverse().join("/")}`;
    const d = new Date(); d.setDate(d.getDate() - 1);
    const yest = d.toISOString().slice(0, 10);
    if (dateStr === yest) return `Ontem · ${dateStr.split("-").reverse().join("/")}`;
    return dateStr.split("-").reverse().join("/");
  }

  function renderTimeline() {
    const brokers = [...new Set(S.assets.map((a) => a.broker).concat(S.transactions.map((t) => t.broker)))].filter(Boolean).sort();
    const selBroker = $("#tlBroker").value;
    $("#tlBroker").innerHTML = `<option value="">Todos bancos</option>` + brokers.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("");
    $("#tlBroker").value = selBroker;

    const fMonth = $("#tlMonth").value;
    const fBroker = $("#tlBroker").value;
    const fType = $("#tlType").value;
    const fSearch = ($("#tlSearch").value || "").trim().toLowerCase();

    const filtered = S.transactions.filter((t) => {
      if (fMonth && !(t.txDate || "").startsWith(fMonth)) return false;
      if (fBroker && t.broker !== fBroker && t.targetBroker !== fBroker) return false;
      if (fType && t.txType !== fType) return false;
      if (fSearch) {
        const hay = `${t.assetName} ${t.broker} ${t.targetAssetName || ""} ${t.notes || ""}`.toLowerCase();
        if (!hay.includes(fSearch)) return false;
      }
      return true;
    }).sort((a, b) => (b.txDate + b.createdAt).localeCompare(a.txDate + a.createdAt));

    let sumApo = 0, sumRes = 0, sumRend = 0;
    filtered.forEach((t) => {
      if (t.txType === "APORTE") sumApo += t.amount;
      if (t.txType === "RESGATE") sumRes += t.amount;
      if (t.txType === "RENDIMENTO") sumRend += t.amount;
      if (t.txType === "ODOMETRO") {
        sumApo += t.amount;
        sumRend += t.rendAmount;
      }
    });

    $("#tlSummary").innerHTML = `
      <div class="kpi"><small>Aportes no filtro</small><b class="pos">${R(sumApo)}</b></div>
      <div class="kpi"><small>Resgates no filtro</small><b class="neg">${R(sumRes)}</b></div>
      <div class="kpi"><small>Rendimentos / Odômetro</small><b class="pos">${R(sumRend)}</b></div>
      <div class="kpi"><small>Registros</small><b>${filtered.length}</b></div>
    `;

    if (!filtered.length) {
      $("#tlFeed").innerHTML = `
        <div class="card" style="text-align:center; padding:26px">
          <div style="font-size:32px; margin-bottom:6px">🕒</div>
          <b>Nenhum lançamento na Linha do Tempo ainda</b>
          <p class="mu" style="margin:6px 0 12px">Toque no botão <b>➕</b> para lançar um aporte, resgate, rendimento, transferência ou fazer uma leitura de Odômetro do banco.</p>
          <button type="button" class="p" onclick="openTxModal('ODOMETRO')">🧭 Fazer Primeira Leitura</button>
        </div>
      `;
      return;
    }

    const byDay = {};
    filtered.forEach((t) => {
      const d = t.txDate || FE.todayISO();
      if (!byDay[d]) byDay[d] = [];
      byDay[d].push(t);
    });

    $("#tlFeed").innerHTML = Object.entries(byDay).map(([day, list]) => `
      <div class="tl-day-group">
        <div class="tl-day-header">${formatDayTitle(day)}</div>
        <div class="tl-list">
          ${list.map((t) => {
            const meta = TX_META[t.txType] || TX_META.APORTE;
            let valText = R(t.amount);
            let valClass = "";
            if (t.txType === "APORTE") { valText = "+" + R(t.amount); valClass = "pos"; }
            else if (t.txType === "RESGATE") { valText = "-" + R(t.amount); valClass = "neg"; }
            else if (t.txType === "RENDIMENTO") { valText = "+" + R(t.amount); valClass = "pos"; }
            else if (t.txType === "ODOMETRO") {
              valText = (t.rendAmount >= 0 ? "+" : "") + R(t.rendAmount) + " rend.";
              valClass = t.rendAmount >= 0 ? "pos" : "neg";
            }

            return `
              <div class="tl-item">
                <div class="tl-dot ${esc(t.txType)}"></div>
                <div class="tl-top">
                  <div>
                    <span class="b ${meta.badge}">${meta.ico} ${meta.label}</span>
                    <b style="margin-left:4px">${esc(t.assetName)}</b>
                    <span class="mu" style="font-size:12px">(${esc(t.broker)})</span>
                    ${t.txType === "TRANSFER" && t.targetAssetName ? `<div style="font-size:12px; margin-top:3px">↳ Para: <b>${esc(t.targetAssetName)}</b> (${esc(t.targetBroker)})</div>` : ""}
                  </div>
                  <div style="text-align:right">
                    <b class="${valClass}" style="font-size:15px">${valText}</b>
                    <div><button type="button" class="sm ghost" style="padding:2px 6px; min-height:24px; color:var(--dg)" onclick="deleteTx('${t.id}')" title="Excluir lançamento">🗑</button></div>
                  </div>
                </div>
                <div class="tl-meta">
                  ${t.txType === "ODOMETRO" && t.amount !== 0 ? `<span>Aporte incl.: ${R(t.amount)}</span>` : ""}
                  ${t.txType !== "RENDIMENTO" || t.newBalance !== t.prevBalance ? `<span>Saldo: ${R(t.prevBalance)} → <b style="color:var(--tx)">${R(t.newBalance)}</b></span>` : ""}
                  ${t.notes ? `<span>· 📝 ${esc(t.notes)}</span>` : ""}
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `).join("");
  }

  function deleteTx(txId) {
    const t = S.transactions.find((x) => x.id === txId);
    if (!t) return;
    if (!confirm(`Excluir este lançamento (${t.txType} · ${t.assetName})?`)) return;

    const revert = confirm("Deseja também reverter o impacto deste lançamento no saldo atual do(s) ativo(s)?");
    const updatedAssets = [];
    if (revert) {
      const a = S.assets.find((x) => x.id === t.assetId);
      if (a) {
        if (t.txType === "APORTE") a.balance = Math.max(0, FE.round2(a.balance - t.amount));
        else if (t.txType === "RESGATE") a.balance = FE.round2(a.balance + t.amount);
        else if (t.txType === "TRANSFER") a.balance = FE.round2(a.balance + t.amount);
        else if (t.txType === "ODOMETRO") a.balance = FE.round2(t.prevBalance);
        else if (t.txType === "RENDIMENTO" && t.newBalance !== t.prevBalance) a.balance = Math.max(0, FE.round2(a.balance - t.amount));
        updatedAssets.push(a);
      }
      if (t.targetAssetId) {
        const dest = S.assets.find((x) => x.id === t.targetAssetId);
        if (dest) {
          dest.balance = Math.max(0, FE.round2(dest.balance - t.amount));
          updatedAssets.push(dest);
        }
      }
    }

    S.transactions = S.transactions.filter((x) => x.id !== txId);
    persistLocal(`Exclusão lançamento ${t.txType}`, true);
    dbSyncNotice(Promise.all([
      SB.deleteTransactionDB(txId),
      ...updatedAssets.map((u) => SB.upsertAssetDB(u))
    ]));
    renderAll();
    showToast("Lançamento removido.");
  }

  /* ==========================================================================
     8. MODAL ATIVO & METAS
  ========================================================================== */
  const dAsset = $("#dAsset");
  const dGoals = $("#dGoals");
  const dSnap = $("#dSnap");

  function toggleAssetFields() {
    const idx = $("#a_idx").value;
    const irMode = $("#a_irMode").value;
    $("#rW").style.display = idx === "POUPANCA" ? "none" : "";
    const labels = {
      CDI: "Taxa (% do CDI)",
      CDI_PLUS: "Spread sobre CDI (% a.a.)",
      IPCA: "Taxa real sobre IPCA (% a.a.)",
      SELIC: "Taxa (% da Selic)",
      PRE: "Taxa Prefixada (% a.a.)",
      FIXA: "Taxa / Dividendo (% a.m.)",
      NA: "Dividend Yield estimado (% a.m., opc.)"
    };
    $("#rL").textContent = labels[idx] || "Taxa";
    if (idx === "POUPANCA") $("#a_rate").value = 0;

    const isCdi = idx === "CDI";
    $("#cW").style.display = isCdi ? "" : "none";
    const capOn = isCdi && $("#a_on").checked;
    $("#tW").style.display = capOn ? "" : "none";
    $("#eW").style.display = capOn ? "" : "none";
    $("#irManualW").style.display = irMode === "manual" && idx !== "POUPANCA" ? "" : "none";
    updateIrPreview();
  }

  function updateIrPreview() {
    const mode = $("#a_irMode").value;
    const start = $("#a_start").value;
    const el = $("#irAutoPreview");
    if (mode !== "auto") { el.textContent = ""; return; }
    if (!start) { el.textContent = "Informe a data de aplicação para calcular a faixa regressiva automaticamente."; return; }
    const days = Math.floor((Date.now() - new Date(start + "T00:00:00").getTime()) / 86400000);
    const rate = days <= 180 ? 22.5 : days <= 360 ? 20 : days <= 720 ? 17.5 : 15;
    el.textContent = `Prazo decorrido: ${Math.max(0, days)} dias → IR automático atual: ${P(rate, 1)}`;
  }

  function openAssetModal(id = null, defaultBroker = "") {
    editAssetId = id;
    const brokers = [...new Set(S.assets.map((a) => a.broker))].sort();
    $("#brokerSuggestions").innerHTML = brokers.map((b) => `<option value="${esc(b)}">`).join("");

    const a = S.assets.find((x) => x.id === id) || {
      name: "", cat: "Renda Fixa", broker: defaultBroker, balance: "",
      idx: "CDI", rate: "", cap: 0, exc: "", ir: 22.5, irMode: "manual",
      startDate: "", maturityDate: "", liquidity: "Diária", notes: "", lastOdometerAt: null
    };

    $("#aT").textContent = id ? "Editar Ativo" : "Novo Ativo";
    $("#a_name").value = a.name;
    $("#a_cat").value = a.cat;
    $("#a_broker").value = a.broker;
    $("#a_bal").value = a.balance;
    $("#a_idx").value = a.idx;
    $("#a_rate").value = a.rate;
    $("#a_irMode").value = a.irMode || "manual";
    $("#a_ir").value = a.ir;
    $("#a_start").value = a.startDate || "";
    $("#a_mat").value = a.maturityDate || "";
    $("#a_liq").value = a.liquidity || "Diária";
    $("#a_on").checked = a.cap > 0;
    $("#a_cap").value = a.cap || "";
    $("#a_exc").value = a.exc || "";
    $("#a_notes").value = a.notes || "";
    $("#aE").textContent = "";
    toggleAssetFields();
    dAsset.showModal();
  }

  function saveAsset() {
    const name = $("#a_name").value.trim();
    const broker = $("#a_broker").value.trim();
    const bal = parseFloat($("#a_bal").value);
    const idx = $("#a_idx").value;
    const rate = $("#a_rate").value === "" ? 0 : parseFloat($("#a_rate").value);
    const irMode = idx === "POUPANCA" ? "exempt" : $("#a_irMode").value;
    const ir = irMode === "exempt" ? 0 : irMode === "manual" ? parseFloat($("#a_ir").value || 0) : 0;
    const capOn = idx === "CDI" && $("#a_on").checked;
    const cap = capOn ? parseFloat($("#a_cap").value) : 0;
    const exc = capOn ? parseFloat($("#a_exc").value) : 0;

    const errs = [];
    if (!name) errs.push("Informe o nome.");
    if (!broker) errs.push("Informe o banco.");
    if (!(bal >= 0)) errs.push("Saldo inválido.");
    if (idx !== "NA" && idx !== "POUPANCA" && !(rate >= 0)) errs.push("Informe a taxa.");
    if (irMode === "manual" && !(ir >= 0 && ir <= 100)) errs.push("IR deve estar entre 0 e 100%.");
    if (capOn && !(cap > 0)) errs.push("Informe o teto.");
    if (capOn && !(exc >= 0)) errs.push("Informe a taxa excedente.");
    if (errs.length) { $("#aE").textContent = errs.join(" "); return; }

    const prev = S.assets.find((x) => x.id === editAssetId);
    const payload = {
      id: editAssetId || FE.uid(),
      name,
      cat: $("#a_cat").value,
      broker,
      balance: FE.round2(bal),
      idx,
      rate: idx === "POUPANCA" ? 0 : rate,
      cap,
      exc,
      ir,
      irMode,
      startDate: $("#a_start").value,
      maturityDate: $("#a_mat").value,
      liquidity: $("#a_liq").value,
      notes: $("#a_notes").value.trim(),
      lastOdometerAt: prev?.lastOdometerAt || null
    };

    const i = S.assets.findIndex((x) => x.id === editAssetId);
    if (i >= 0) S.assets[i] = payload;
    else S.assets.push(payload);

    persistLocal(i >= 0 ? `Edição ativo: ${name}` : `Novo ativo: ${name}`, true);
    dbSyncNotice(SB.upsertAssetDB(payload));
    dAsset.close();
    renderAll();
    showToast(i >= 0 ? "Ativo atualizado!" : "Ativo criado!");
  }

  function deleteAsset(id) {
    const a = S.assets.find((x) => x.id === id);
    if (!a || !confirm(`Excluir "${a.name}" (${a.broker})?`)) return;
    S.assets = S.assets.filter((x) => x.id !== id);
    persistLocal(`Exclusão: ${a.name}`, true);
    dbSyncNotice(SB.deleteAssetDB(id));
    renderAll();
    showToast(`${a.name} removido.`);
  }

  function openGoalsModal() {
    $("#g_pat").value = S.goals.patrimonio;
    $("#g_ren").value = S.goals.rendaMensal;
    $("#g_apo").value = S.goals.aporteMensalEstimado;
    dGoals.showModal();
  }

  function saveGoals() {
    S.goals.patrimonio = Math.max(1, FE.num($("#g_pat").value, 100000));
    S.goals.rendaMensal = Math.max(1, FE.num($("#g_ren").value, 1000));
    S.goals.aporteMensalEstimado = Math.max(0, FE.num($("#g_apo").value, 0));
    persistLocal("Metas atualizadas");
    dbSyncNotice(SB.saveSettingsDB(S));
    dGoals.close();
    renderDashboard();
    showToast("Metas salvas!");
  }

  /* ==========================================================================
     9. FECHAMENTO DO MÊS (INTEGRADO À LINHA DO TEMPO) & CONTA SUPABASE
  ========================================================================== */
  function getMonthFlowForAsset(assetId, monthKey) {
    let netAporte = 0;
    let dividends = 0;
    let hasOdoInMonth = false;
    S.transactions.forEach((t) => {
      if (!(t.txDate || "").startsWith(monthKey)) return;
      if (t.assetId === assetId) {
        if (t.txType === "APORTE") netAporte += t.amount;
        else if (t.txType === "RESGATE") netAporte -= t.amount;
        else if (t.txType === "TRANSFER") netAporte -= t.amount;
        else if (t.txType === "RENDIMENTO") dividends += t.amount;
        else if (t.txType === "ODOMETRO") {
          netAporte += t.amount;
          hasOdoInMonth = true;
        }
      }
      if (t.targetAssetId === assetId) {
        if (t.txType === "TRANSFER") netAporte += t.amount;
      }
    });
    return {
      netAporte: FE.round2(netAporte),
      dividends: FE.round2(dividends),
      hasOdoInMonth
    };
  }

  function initCloseDraft(monthKey) {
    const existing = S.history.find((h) => h.key === monthKey);

    const items = S.assets.map((a) => {
      const savedItem = existing?.snapV2?.[a.id] || null;
      const flow = getMonthFlowForAsset(a.id, monthKey);

      let prevBal = savedItem?.prevBalance !== undefined
        ? FE.num(savedItem.prevBalance)
        : getLastAssetBalance(a, monthKey);

      if (prevBal === null) {
        // Se é o primeiro mês sem fechamento anterior, infere saldo base descontando aportes já lançados na timeline
        prevBal = Math.max(0, FE.round2(a.balance - flow.netAporte));
      }

      const expectedRend = FE.round2(FE.calcAsset(a, S.macro, prevBal).n);
      const isRV = a.cat === "FII" || a.cat === "Ações";

      if (savedItem) {
        return {
          id: a.id, name: a.name, broker: a.broker, cat: a.cat, isRV,
          prevBalance: FE.round2(prevBal),
          expectedRend,
          aporte: FE.round2(FE.num(savedItem.aporte, 0)),
          dividends: FE.round2(FE.num(savedItem.rend, 0)),
          newBalance: FE.round2(FE.num(savedItem.balance, prevBal)),
          checked: true,
          fromTimeline: false
        };
      }

      return {
        id: a.id, name: a.name, broker: a.broker, cat: a.cat, isRV,
        prevBalance: FE.round2(prevBal),
        expectedRend,
        aporte: flow.netAporte,
        dividends: isRV ? flow.dividends : 0,
        newBalance: FE.round2(a.balance),
        checked: flow.hasOdoInMonth,
        fromTimeline: flow.netAporte !== 0 || flow.dividends !== 0
      };
    });

    closeDraft = {
      monthKey,
      isEditing: Boolean(existing),
      existingId: existing?.id || null,
      obs: existing?.obs || "",
      updateCurrentBalances: !existing || monthKey >= (sortedHistory().pop()?.key || ""),
      items
    };
  }

  function computeDraftItemStats(it) {
    if (it.isRV) {
      return { rend: FE.round2(it.dividends), val: FE.round2(it.newBalance - it.prevBalance - it.aporte) };
    }
    return { rend: FE.round2(it.newBalance - it.prevBalance - it.aporte), val: 0 };
  }

  function computeDraftTotals() {
    let initTotal = 0, aportes = 0, rend = 0, val = 0, finalTotal = 0, checkedCount = 0;
    closeDraft.items.forEach((it) => {
      const st = computeDraftItemStats(it);
      initTotal += it.prevBalance;
      aportes += it.aporte;
      rend += st.rend;
      val += st.val;
      finalTotal += it.newBalance;
      if (it.checked) checkedCount++;
    });
    const base = initTotal > 0 ? initTotal : Math.max(0, finalTotal - rend - val);
    const rentPct = base > 0 ? ((rend + val) / base) * 100 : 0;
    return {
      initTotal: FE.round2(initTotal),
      aportes: FE.round2(aportes),
      rend: FE.round2(rend),
      val: FE.round2(val),
      finalTotal: FE.round2(finalTotal),
      rentPct,
      checkedCount
    };
  }

  function updateCloseSummaryBar() {
    const t = computeDraftTotals();
    const cdiM = FE.toMonthly(S.macro.cdi) * 100;
    const pctCdi = cdiM > 0 ? (t.rentPct / cdiM) * 100 : 0;

    $("#cs_init").textContent = R(t.initTotal);
    $("#cs_apo").textContent = R(t.aportes);
    $("#cs_rend").textContent = R(t.rend);
    $("#cs_val").textContent = R(t.val);
    $("#cs_fin").textContent = R(t.finalTotal);
    $("#cs_rent").innerHTML = `${P(t.rentPct)} <small style="display:inline;font-weight:400">(${P(pctCdi, 0)} CDI)</small>`;
    $("#cs_prog_text").textContent = `Conferidos: ${t.checkedCount} de ${closeDraft.items.length} ativos`;
    $("#cs_prog_bar").style.width = `${closeDraft.items.length ? (t.checkedCount / closeDraft.items.length) * 100 : 0}%`;
  }

  const renderItemStatsHtml = (it, st) => it.isRV
    ? `<span class="mu">Proventos: <b class="pos">${R(st.rend)}</b></span><span class="mu">Valoriz.: <b class="${st.val >= 0 ? "pos" : "neg"}">${R(st.val)}</b></span>`
    : `<span class="mu">Rendimento real:</span><b class="${st.rend >= 0 ? "pos" : "neg"}">${R(st.rend)}</b>`;

  function setCloseMode(mode) {
    closeMode = mode;
    renderCloseAndAccountTab();
  }

  function renderGuidedClose() {
    if (!closeDraft) initCloseDraft(FE.currentMonthKey());
    const d = closeDraft;
    const byBroker = {};
    d.items.forEach((it, idx) => {
      if (!byBroker[it.broker]) byBroker[it.broker] = [];
      byBroker[it.broker].push({ it, idx });
    });

    const brokerHtml = Object.entries(byBroker).map(([broker, list], bIdx) => {
      const allChecked = list.every((x) => x.it.checked);
      const bTotal = list.reduce((s, x) => s + x.it.newBalance, 0);
      return `
        <div class="bank-card ${allChecked ? "checked" : ""}" id="cbank_${bIdx}">
          <div class="bank-hd" onclick="this.nextElementSibling.classList.toggle('hidden')">
            <div class="bank-hd-left">
              <div class="bank-avatar">${esc(broker.slice(0, 2).toUpperCase())}</div>
              <div>
                <b>${esc(broker)}</b>
                <div class="mu" style="font-size:12px" id="cbank_sub_${bIdx}">${list.filter((x) => x.it.checked).length}/${list.length} conferidos · Total: ${R(bTotal)}</div>
              </div>
            </div>
            <div style="display:flex; gap:6px; align-items:center" onclick="event.stopPropagation()">
              <button type="button" class="sm" data-broker="${esc(broker)}" onclick="applyProjectedToBroker(this.dataset.broker)">⚡ Projetado</button>
              <button type="button" class="sm ${allChecked ? "p" : ""}" data-broker="${esc(broker)}" onclick="toggleBrokerChecked(this.dataset.broker)">${allChecked ? "✅ Conferido" : "Marcar banco"}</button>
            </div>
          </div>
          <div class="bank-body">
            ${list.map(({ it, idx }) => {
              const st = computeDraftItemStats(it);
              return `
                <div class="asset-item ${it.checked ? "done" : ""}" id="citem_${idx}">
                  <div class="asset-top">
                    <div>
                      <div class="asset-title">${esc(it.name)}</div>
                      <div class="asset-badges">
                        <span class="b ${catBadgeClass(it.cat)}">${esc(it.cat)}</span>
                        <span class="b">Base: ${R(it.prevBalance)}</span>
                        <span class="b c1">Est.: ${R(it.expectedRend)}</span>
                        ${it.fromTimeline ? `<span class="b c0">🕒 Puxado da Timeline</span>` : ""}
                      </div>
                    </div>
                    <div style="display:flex; gap:6px; align-items:center">
                      <button type="button" class="sm" onclick="applyProjectedToItem(${idx})" title="Preencher com saldo projetado">⚡</button>
                      <button type="button" class="sm ${it.checked ? "p" : ""}" id="cchk_${idx}" onclick="toggleItemChecked(${idx})">${it.checked ? "✓" : "OK"}</button>
                    </div>
                  </div>
                  <div class="close-inputs">
                    <div>
                      <label>Aporte / Retirada (R$)</label>
                      <input type="number" step="0.01" inputmode="decimal" value="${it.aporte}" oninput="onDraftInput(${idx}, ${bIdx}, 'aporte', this.value)">
                    </div>
                    ${it.isRV ? `
                      <div>
                        <label>Dividendos (R$)</label>
                        <input type="number" step="0.01" min="0" inputmode="decimal" value="${it.dividends}" oninput="onDraftInput(${idx}, ${bIdx}, 'dividends', this.value)">
                      </div>
                    ` : ""}
                    <div>
                      <label>Saldo Final no Banco (R$)</label>
                      <input type="number" step="0.01" min="0" inputmode="decimal" value="${it.newBalance}" oninput="onDraftInput(${idx}, ${bIdx}, 'newBalance', this.value)" style="font-weight:700">
                    </div>
                    <div style="display:flex; flex-direction:column; justify-content:center; font-size:12px; padding:4px 6px; background:var(--card2); border-radius:8px" id="cstats_${idx}">
                      ${renderItemStatsHtml(it, st)}
                    </div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </div>
      `;
    }).join("");

    $("#closeGuidedView").innerHTML = `
      <div class="card">
        <div class="fg" style="align-items:end">
          <div><label>Mês de Referência</label><input type="month" id="cg_month" value="${d.monthKey}" onchange="changeCloseMonth(this.value)"></div>
          <div style="display:flex; gap:8px; flex-wrap:wrap">
            <button type="button" class="sm" onclick="applyProjectedToAll()">⚡ Aplicar projetado em não editados</button>
            <button type="button" class="sm" onclick="initCloseDraft($('#cg_month').value); renderGuidedClose()">🔄 Reiniciar rascunho</button>
          </div>
        </div>
        ${d.isEditing ? `<div class="banner info" style="margin-top:10px; margin-bottom:0"><span>📝 <b>Editando fechamento salvo (${FE.formatMonthKey(d.monthKey)}).</b></span></div>` : ""}
      </div>

      <div class="close-summary">
        <div class="close-grid">
          <div><small>Saldo Inicial</small><b id="cs_init"></b></div>
          <div><small>Aportes</small><b id="cs_apo"></b></div>
          <div><small>Rend. / Div.</small><b class="pos" id="cs_rend"></b></div>
          <div><small>Valoriz. RV</small><b id="cs_val"></b></div>
          <div><small>Saldo Final</small><b id="cs_fin"></b></div>
          <div><small>Rentab.</small><b class="pos" id="cs_rent"></b></div>
        </div>
        <div style="margin-top:8px">
          <div style="display:flex; justify-content:space-between; font-size:11.5px; margin-bottom:4px"><span class="mu" id="cs_prog_text"></span></div>
          <div class="pbar"><i id="cs_prog_bar" style="width:0%"></i></div>
        </div>
      </div>

      ${brokerHtml}

      <div class="card">
        <div class="fg">
          <div class="w"><label>Observações do mês</label><input id="cg_obs" value="${esc(d.obs)}" oninput="closeDraft.obs = this.value" placeholder="Ex: Recebi 13º, rebalanceamento..."></div>
          <div class="w">
            <label style="display:flex; align-items:center; gap:8px; color:var(--tx)">
              <input type="checkbox" id="cg_updateBal" ${d.updateCurrentBalances ? "checked" : ""} onchange="closeDraft.updateCurrentBalances = this.checked" style="width:auto; min-height:auto">
              Atualizar os saldos atuais da carteira com estes valores finais
            </label>
          </div>
        </div>
        <div class="ac">
          <button type="button" class="p" style="width:100%; min-height:46px; font-size:14px" onclick="saveGuidedClose()">📌 ${d.isEditing ? "Atualizar Fechamento de " : "Salvar Fechamento de "}${FE.formatMonthKey(d.monthKey)}</button>
        </div>
      </div>
    `;
    updateCloseSummaryBar();
  }

  function onDraftInput(idx, bIdx, field, value) {
    const it = closeDraft.items[idx];
    it[field] = FE.num(value, 0);
    it.checked = true;
    const st = computeDraftItemStats(it);
    $("#cstats_" + idx).innerHTML = renderItemStatsHtml(it, st);
    $("#citem_" + idx).classList.add("done");
    const chk = $("#cchk_" + idx);
    if (chk) { chk.classList.add("p"); chk.textContent = "✓"; }
    const bankItems = closeDraft.items.filter((x) => x.broker === it.broker);
    const bTotal = bankItems.reduce((s, x) => s + x.newBalance, 0);
    const sub = $("#cbank_sub_" + bIdx);
    if (sub) sub.textContent = `${bankItems.filter((x) => x.checked).length}/${bankItems.length} conferidos · Total: ${R(bTotal)}`;
    updateCloseSummaryBar();
  }

  function toggleItemChecked(idx) {
    closeDraft.items[idx].checked = !closeDraft.items[idx].checked;
    renderGuidedClose();
  }

  function toggleBrokerChecked(broker) {
    const list = closeDraft.items.filter((x) => x.broker === broker);
    const all = list.every((x) => x.checked);
    list.forEach((x) => { x.checked = !all; });
    renderGuidedClose();
  }

  function applyProjectedToItem(idx) {
    const it = closeDraft.items[idx];
    if (it.isRV) {
      it.dividends = it.expectedRend;
      it.newBalance = FE.round2(it.prevBalance + it.aporte);
    } else {
      it.newBalance = FE.round2(it.prevBalance + it.aporte + it.expectedRend);
    }
    it.checked = true;
    renderGuidedClose();
  }

  function applyProjectedToBroker(broker) {
    closeDraft.items.forEach((it) => {
      if (it.broker === broker) {
        if (it.isRV) { it.dividends = it.expectedRend; it.newBalance = FE.round2(it.prevBalance + it.aporte); }
        else { it.newBalance = FE.round2(it.prevBalance + it.aporte + it.expectedRend); }
        it.checked = true;
      }
    });
    renderGuidedClose();
  }

  function applyProjectedToAll() {
    closeDraft.items.forEach((it) => {
      if (!it.checked) {
        if (it.isRV) { it.dividends = it.expectedRend; it.newBalance = FE.round2(it.prevBalance + it.aporte); }
        else { it.newBalance = FE.round2(it.prevBalance + it.aporte + it.expectedRend); }
        it.checked = true;
      }
    });
    renderGuidedClose();
    showToast("Projeção aplicada!");
  }

  function changeCloseMonth(monthKey) {
    if (!monthKey) return;
    initCloseDraft(monthKey);
    renderGuidedClose();
  }

  function saveGuidedClose() {
    const d = closeDraft;
    const t = computeDraftTotals();
    const snap = {};
    const snapV2 = {};
    const updatedAssets = [];

    d.items.forEach((it) => {
      const st = computeDraftItemStats(it);
      snap[it.name] = it.newBalance;
      snapV2[it.id] = {
        id: it.id, name: it.name, broker: it.broker, cat: it.cat,
        prevBalance: it.prevBalance, aporte: it.aporte, rend: st.rend, val: st.val, balance: it.newBalance
      };
      if (d.updateCurrentBalances) {
        const a = S.assets.find((x) => x.id === it.id);
        if (a) {
          a.balance = FE.round2(it.newBalance);
          a.lastOdometerAt = new Date().toISOString();
          updatedAssets.push(a);
        }
      }
    });

    const record = {
      id: d.existingId || FE.uid(),
      key: d.monthKey,
      initTotal: t.initTotal,
      total: t.finalTotal,
      aporte: t.aportes,
      rend: t.rend,
      val: t.val,
      cdiAtClose: S.macro.cdi,
      obs: d.obs,
      snap,
      snapV2
    };

    const idx = S.history.findIndex((h) => h.key === d.monthKey);
    if (idx >= 0) S.history[idx] = record;
    else S.history.push(record);

    persistLocal(`Fechamento ${FE.formatMonthKey(d.monthKey)}`, true);
    dbSyncNotice(Promise.all([
      SB.upsertClosingDB(record),
      ...updatedAssets.map((a) => SB.upsertAssetDB(a))
    ]));

    if (S.settings.autoBackupOnClose) exportJSON(true);
    closeDraft = null;
    renderAll();
    showToast(`📌 Fechamento de ${FE.formatMonthKey(d.monthKey)} salvo!`);
  }

  /* MODO RÁPIDO / RETROATIVO */
  function renderQuickCloseForm(monthKey = null) {
    const key = monthKey || FE.currentMonthKey();
    const existing = S.history.find((h) => h.key === key);
    const prev = getPrevHistory(key);
    const currentTotal = S.assets.reduce((s, a) => s + a.balance, 0);
    const currentEstRend = S.assets.reduce((s, a) => s + FE.calcAsset(a, S.macro).n, 0);

    const initVal = existing?.initTotal ?? (prev ? prev.total : currentTotal);
    const finVal = existing ? existing.total : currentTotal;
    const rendVal = existing ? existing.rend : FE.round2(currentEstRend);
    const valVal = existing ? (existing.val || 0) : 0;
    const apoVal = existing ? existing.aporte : FE.round2(finVal - initVal - rendVal - valVal);

    $("#closeQuickView").innerHTML = `
      <div class="card">
        <div class="card-hd"><h2>${existing ? `✏️ Editar Fechamento (${FE.formatMonthKey(key)})` : "⚡ Lançamento Rápido / Retroativo"}</h2></div>
        <div class="fg">
          <div><label>Mês *</label><input id="qc_m" type="month" value="${key}" onchange="renderQuickCloseForm(this.value)"></div>
          <div><label>Saldo Inicial (R$)</label><input id="qc_init" type="number" step="0.01" inputmode="decimal" value="${initVal.toFixed(2)}" oninput="recalcQuickAporte()"></div>
          <div><label>Saldo Final (R$) *</label><input id="qc_tot" type="number" step="0.01" inputmode="decimal" value="${finVal.toFixed(2)}" oninput="recalcQuickAporte()"></div>
          <div><label>Rendimentos + Div. (R$)</label><input id="qc_rend" type="number" step="0.01" inputmode="decimal" value="${rendVal.toFixed(2)}" oninput="recalcQuickAporte()"></div>
          <div><label>Valorização RV (R$)</label><input id="qc_val" type="number" step="0.01" inputmode="decimal" value="${valVal.toFixed(2)}" oninput="recalcQuickAporte()"></div>
          <div><label>Aporte Líquido (R$)</label><input id="qc_apo" type="number" step="0.01" inputmode="decimal" value="${apoVal.toFixed(2)}" oninput="this.dataset.manual='1'"></div>
          <div class="w"><label>Observações</label><input id="qc_obs" value="${esc(existing?.obs || "")}" placeholder="Ex: Mês anterior à criação do app"></div>
        </div>
        <div class="ac"><button type="button" class="p" onclick="saveQuickClose()">📌 Salvar Registro</button></div>
      </div>
    `;
  }

  function recalcQuickAporte() {
    const el = $("#qc_apo");
    if (el.dataset.manual === "1") return;
    el.value = FE.round2(FE.num($("#qc_tot").value) - FE.num($("#qc_init").value) - FE.num($("#qc_rend").value) - FE.num($("#qc_val").value)).toFixed(2);
  }

  function saveQuickClose() {
    const key = $("#qc_m").value;
    if (!key) { showToast("Informe o mês."); return; }
    const existing = S.history.find((h) => h.key === key);
    const rec = {
      id: existing?.id || FE.uid(),
      key,
      initTotal: FE.round2(FE.num($("#qc_init").value)),
      total: FE.round2(FE.num($("#qc_tot").value)),
      rend: FE.round2(FE.num($("#qc_rend").value)),
      val: FE.round2(FE.num($("#qc_val").value)),
      aporte: FE.round2(FE.num($("#qc_apo").value)),
      cdiAtClose: existing?.cdiAtClose || S.macro.cdi,
      obs: $("#qc_obs").value.trim(),
      snap: existing?.snap || null,
      snapV2: existing?.snapV2 || null
    };
    const idx = S.history.findIndex((h) => h.key === key);
    if (idx >= 0) S.history[idx] = rec;
    else S.history.push(rec);

    persistLocal(`Fechamento rápido ${FE.formatMonthKey(key)}`, true);
    dbSyncNotice(SB.upsertClosingDB(rec));
    renderAll();
    showToast(`Registro de ${FE.formatMonthKey(key)} salvo!`);
  }

  function renderHistory() {
    const H = sortedHistory();
    $("#histCount").textContent = `${H.length} ${H.length === 1 ? "mês registrado" : "meses registrados"}`;
    if (!H.length) {
      $("#historyView").innerHTML = `<div class="mu">Nenhum fechamento registrado ainda.</div>`;
      return;
    }

    const rows = [...H].reverse().map((h) => {
      const prev = getPrevHistory(h.key);
      const init = h.initTotal !== null ? h.initTotal : (prev ? prev.total : Math.max(0, h.total - h.rend - (h.val || 0) - h.aporte));
      const ganhos = h.rend + (h.val || 0);
      const base = init > 0 ? init : Math.max(0, h.total - ganhos);
      return { h, init, rent: base > 0 ? (ganhos / base) * 100 : 0 };
    });

    $("#historyView").innerHTML = `
      <div class="mobile-only">
        ${rows.map(({ h, init, rent }) => `
          <div class="asset-item" style="margin-bottom:10px">
            <div class="asset-top">
              <div>
                <div class="asset-title">📅 ${FE.formatMonthKey(h.key)}</div>
                <div class="mu" style="font-size:12px">Final: <b style="color:var(--tx)">${R(h.total)}</b> · Rentab.: <b class="pos">${P(rent)}</b></div>
              </div>
              <div style="display:flex; gap:5px">
                ${(h.snapV2 || h.snap) ? `<button type="button" class="sm" onclick="viewHistorySnapshot('${h.id}')">🔍</button>` : ""}
                <button type="button" class="sm" onclick="editHistoryEntry('${h.key}')">✏️</button>
                <button type="button" class="sm d" onclick="deleteHistoryEntry('${h.id}')">🗑</button>
              </div>
            </div>
            <div class="asset-metrics" style="grid-template-columns:repeat(4,1fr)">
              <div><small>Inicial</small><b>${R(init)}</b></div>
              <div><small>Aportes</small><b>${R(h.aporte)}</b></div>
              <div><small>Rend.</small><b class="pos">${R(h.rend)}</b></div>
              <div><small>Valoriz.</small><b>${R(h.val || 0)}</b></div>
            </div>
          </div>
        `).join("")}
      </div>
      <div class="sc desktop-only">
        <table>
          <thead><tr><th>Mês</th><th class="n">Inicial</th><th class="n">Aportes</th><th class="n">Rend./Div.</th><th class="n">Valoriz.</th><th class="n">Final</th><th class="n">Rentab.</th><th>Obs</th><th>Ações</th></tr></thead>
          <tbody>
            ${rows.map(({ h, init, rent }) => `
              <tr>
                <td><b>${FE.formatMonthKey(h.key)}</b></td>
                <td class="n">${R(init)}</td>
                <td class="n">${R(h.aporte)}</td>
                <td class="n pos">${R(h.rend)}</td>
                <td class="n">${R(h.val || 0)}</td>
                <td class="n"><b>${R(h.total)}</b></td>
                <td class="n">${P(rent)}</td>
                <td style="max-width:160px; overflow:hidden; text-overflow:ellipsis">${esc(h.obs || "—")}</td>
                <td>
                  ${(h.snapV2 || h.snap) ? `<button type="button" class="sm" onclick="viewHistorySnapshot('${h.id}')">🔍</button>` : ""}
                  <button type="button" class="sm" onclick="editHistoryEntry('${h.key}')">✏️</button>
                  <button type="button" class="sm d" onclick="deleteHistoryEntry('${h.id}')">🗑</button>
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function editHistoryEntry(monthKey) {
    const h = S.history.find((x) => x.key === monthKey);
    if (!h) return;
    closeSubTab = "closing";
    closeMode = h.snapV2 ? "guided" : "quick";
    renderCloseAndAccountTab();
    if (h.snapV2) { initCloseDraft(monthKey); renderGuidedClose(); }
    else renderQuickCloseForm(monthKey);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function deleteHistoryEntry(id) {
    const h = S.history.find((x) => x.id === id);
    if (!h || !confirm(`Excluir fechamento de ${FE.formatMonthKey(h.key)}?`)) return;
    S.history = S.history.filter((x) => x.id !== id);
    if (closeDraft && closeDraft.monthKey === h.key) closeDraft = null;
    persistLocal(`Exclusão fechamento ${FE.formatMonthKey(h.key)}`, true);
    dbSyncNotice(SB.deleteClosingDB(id));
    renderAll();
    showToast("Fechamento excluído.");
  }

  function viewHistorySnapshot(id) {
    const h = S.history.find((x) => x.id === id);
    if (!h) return;
    $("#snapTitle").textContent = `Detalhes · ${FE.formatMonthKey(h.key)} (${R(h.total)})`;
    if (h.snapV2) {
      const byB = {};
      Object.values(h.snapV2).forEach((it) => { if (!byB[it.broker]) byB[it.broker] = []; byB[it.broker].push(it); });
      $("#snapBody").innerHTML = Object.entries(byB).map(([b, list]) => `
        <div style="margin-bottom:10px; padding:10px; border:1px solid var(--bd); border-radius:10px">
          <b>🏦 ${esc(b)}</b>
          ${list.map((it) => `
            <div style="display:flex; justify-content:space-between; font-size:12.5px; margin-top:5px; padding-top:5px; border-top:1px dashed var(--bd)">
              <span>${esc(it.name)} <small class="mu">(Aporte: ${R(it.aporte)} · Ganho: ${R(it.rend + (it.val || 0))})</small></span>
              <b>${R(it.balance)}</b>
            </div>
          `).join("")}
        </div>
      `).join("");
    } else if (h.snap) {
      $("#snapBody").innerHTML = Object.entries(h.snap).map(([name, val]) => `<div style="display:flex; justify-content:space-between; padding:6px 0; border-bottom:1px solid var(--bd)"><span>${esc(name)}</span><b>${R(val)}</b></div>`).join("");
    }
    dSnap.showModal();
  }

  /* ==========================================================================
     10. ABA CONTA SUPABASE, QR CODE & BACKUP
  ========================================================================== */
  function renderCloseAndAccountTab() {
    $("#subCloseBtn").classList.toggle("active", closeSubTab === "closing");
    $("#subAccountBtn").classList.toggle("active", closeSubTab === "account");
    $("#closingSection").classList.toggle("hidden", closeSubTab !== "closing");
    $("#accountSection").classList.toggle("hidden", closeSubTab !== "account");

    if (closeSubTab === "closing") {
      $("#cmGuidedBtn").classList.toggle("active", closeMode === "guided");
      $("#cmQuickBtn").classList.toggle("active", closeMode === "quick");
      $("#closeGuidedView").classList.toggle("hidden", closeMode !== "guided");
      $("#closeQuickView").classList.toggle("hidden", closeMode !== "quick");
      if (closeMode === "guided") renderGuidedClose();
      else renderQuickCloseForm();
      renderHistory();
    } else {
      renderAccountPanel();
    }
  }

  function renderAccountPanel() {
    const user = SB.getUser();
    const cfg = global.getSupabaseConfig();
    if (user) {
      const errBanner = lastSyncError ? `
        <div class="banner warn" style="margin-bottom:10px">
          <span>⚠️ <b>Erro (${esc(lastSyncError.code || "Sync")}):</b> ${esc(lastSyncError.message || "")}. Copie e rode o schema.sql atualizado no SQL Editor do Supabase.</span>
          <button type="button" class="sm" onclick="copySqlSchema()">📋 Copiar schema.sql</button>
        </div>
      ` : "";
      $("#accUserBox").innerHTML = `
        <div class="banner ${lastSyncError ? "warn" : "ok"}" style="margin-bottom:10px">
          <span>${lastSyncError ? "🔴" : "🟢"} Logado como <b>${esc(user.email)}</b> · ${lastSyncError ? "Aguardando permissão no banco" : "Realtime ativo"}</span>
          <div style="display:flex; gap:6px">
            <button type="button" class="sm" onclick="forceFullResync()">🔄 Sincronizar Tudo</button>
            <button type="button" class="sm d" onclick="logoutAccount()">Sair</button>
          </div>
        </div>
        ${errBanner}
      `;
    } else {
      $("#accUserBox").innerHTML = `
        <div class="banner warn" style="margin-bottom:10px">
          <span>🔑 Você está no <b>Modo Local</b>. Conecte sua conta Supabase para sincronizar em tempo real com o celular.</span>
          <button type="button" class="sm p" onclick="toggleAuthOverlay(true)">Entrar / Criar Conta</button>
        </div>
      `;
    }

    $("#acc_sb_url").value = cfg.url || "";
    $("#acc_sb_key").value = cfg.anonKey || "";
    $("#acc_app_url").value = location.protocol.startsWith("http") ? location.origin + location.pathname : "";

    $("#cfg_cdi").value = S.macro.cdi;
    $("#cfg_ipca").value = S.macro.ipca;
    $("#cfg_selic").value = S.macro.selic;
    $("#cfg_theme").value = S.settings.theme || "auto";
    $("#cfg_autoBackup").checked = Boolean(S.settings.autoBackupOnClose);
    renderLocalSnapshots();
  }

  async function forceFullResync() {
    if (!SB.getUser()) { toggleAuthOverlay(true); return; }
    try {
      const remote = await SB.fetchOrMigrateState(S);
      if (remote) { S = remote; persistLocal("Ressincronização Supabase"); }
      lastSyncError = null;
      SB.subscribeRealtime(handleRealtimeEvent);
      renderAll();
      showToast("🟢 Sincronizado com o Supabase!");
    } catch (e) {
      lastSyncError = e;
      SB.emitStatus("error", e.message);
      renderAll();
      showToast("❌ Erro ao sincronizar: " + e.message);
    }
  }

  function saveAccountSupabaseConfig() {
    const url = $("#acc_sb_url").value.trim();
    const key = $("#acc_sb_key").value.trim();
    if (!url || !key) { showToast("Informe Project URL e Anon Key."); return; }
    global.saveSupabaseConfig(url, key);
    SB.initClient();
    showToast("Credenciais salvas! Faça login para sincronizar.");
    toggleAuthOverlay(true);
  }

  let lastPairingLink = "";
  function generateSupabasePairingLink() {
    const cfg = global.getSupabaseConfig();
    if (!cfg.url || !cfg.anonKey) { showToast("Configure o Supabase primeiro."); return; }
    const baseUrl = ($("#acc_app_url").value || "").trim();
    if (!baseUrl) { showToast("Informe a URL onde o app está hospedado (ex: seu link da Vercel)."); return; }

    const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(cfg))));
    lastPairingLink = `${baseUrl.split("#")[0]}#sb=${b64}`;
    const box = $("#qrCanvasBox");
    box.innerHTML = "";
    if (typeof qrcode !== "undefined") {
      const qr = qrcode(0, "M");
      qr.addData(lastPairingLink);
      qr.make();
      box.innerHTML = qr.createSvgTag(4, 0);
    }
    $("#qrOutput").classList.remove("hidden");
    showToast("Link e QR Code gerados!");
  }

  function copyPairingLink() {
    if (!lastPairingLink) return;
    navigator.clipboard.writeText(lastPairingLink).then(() => showToast("Link copiado!"));
  }

  function copySqlSchema() {
    const sqlEl = $("#schemaSqlPreview");
    if (!sqlEl) return;
    navigator.clipboard.writeText(sqlEl.textContent).then(() => showToast("SQL copiado! Cole no SQL Editor do Supabase."));
  }

  function saveSettings() {
    const cdi = parseFloat($("#cfg_cdi").value);
    const ipca = parseFloat($("#cfg_ipca").value);
    const selic = parseFloat($("#cfg_selic").value);
    if (cdi > 0) S.macro.cdi = cdi;
    if (ipca >= 0) S.macro.ipca = ipca;
    if (selic >= 0) S.macro.selic = selic;
    S.settings.theme = $("#cfg_theme").value;
    S.settings.autoBackupOnClose = $("#cfg_autoBackup").checked;

    applyTheme();
    persistLocal("Configurações atualizadas");
    dbSyncNotice(SB.saveSettingsDB(S));
    renderAll();
    showToast("Configurações salvas!");
  }

  function exportJSON(silent = false) {
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `carteira-backup-${FE.todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    if (!silent) showToast("Backup .json baixado!");
  }

  function triggerImportJSON() { $("#importFileInput").click(); }

  function handleImportJSON(event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!parsed || !Array.isArray(parsed.assets)) throw new Error();
        if (confirm(`Importar ${parsed.assets.length} ativos e ${(parsed.history || []).length} fechamentos?`)) {
          S = FE.normalizeState(parsed);
          persistLocal("Importação JSON", true);
          if (SB.getUser()) dbSyncNotice(SB.pushFullState(S));
          renderAll();
          showToast("Backup restaurado!");
        }
      } catch (e) { showToast("❌ Arquivo JSON inválido."); }
      event.target.value = "";
    };
    reader.readAsText(file);
  }

  function exportCSV(type) {
    let csv = "\uFEFF";
    if (type === "assets") {
      csv += "Ativo;Categoria;Banco;Saldo;Indexador;Taxa;IR%;Liquido_Mes;Liquidez\n";
      S.assets.forEach((a) => {
        const c = FE.calcAsset(a, S.macro);
        csv += [a.name, a.cat, a.broker, a.balance.toFixed(2), a.idx, a.rate, c.irRate, c.n.toFixed(2), a.liquidity].join(";") + "\n";
      });
    } else if (type === "timeline") {
      csv += "Data;Tipo;Ativo;Banco;Valor;Rend_Apurado;Saldo_Anterior;Saldo_Final;Observacoes\n";
      S.transactions.forEach((t) => {
        csv += [t.txDate, t.txType, t.assetName, t.broker, t.amount.toFixed(2), (t.rendAmount || 0).toFixed(2), t.prevBalance.toFixed(2), t.newBalance.toFixed(2), `"${(t.notes || "").replace(/"/g, '""')}"`].join(";") + "\n";
      });
    } else {
      csv += "Mes;Saldo_Inicial;Aportes;Rendimentos;Valorizacao;Saldo_Final;Obs\n";
      sortedHistory().forEach((h) => {
        csv += [h.key, h.initTotal ?? "", h.aporte.toFixed(2), h.rend.toFixed(2), (h.val || 0).toFixed(2), h.total.toFixed(2), `"${(h.obs || "").replace(/"/g, '""')}"`].join(";") + "\n";
      });
    }
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `carteira-${type}-${FE.todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("CSV exportado!");
  }

  async function renderLocalSnapshots() {
    const list = await listIDBSnapshots();
    const el = $("#localSnapshotsList");
    if (!el) return;
    if (!list.length) {
      el.innerHTML = `<div class="mu" style="font-size:12.5px">Nenhuma versão local salva ainda.</div>`;
      return;
    }
    el.innerHTML = list.slice(0, 10).map((snap) => `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:8px 0; border-bottom:1px solid var(--bd); flex-wrap:wrap">
        <div>
          <b style="font-size:13px">${esc(snap.reason)}</b>
          <div class="mu" style="font-size:11.5px">${new Date(snap.ts).toLocaleString("pt-BR")} · ${R(snap.total)} · ${snap.assetsCount} ativos</div>
        </div>
        <button type="button" class="sm" onclick="restoreIDBSnapshot(${snap.id})">⏪ Restaurar</button>
      </div>
    `).join("");
  }

  async function restoreIDBSnapshot(id) {
    const list = await listIDBSnapshots();
    const snap = list.find((s) => s.id === id);
    if (!snap || !confirm(`Restaurar versão "${snap.reason}"?`)) return;
    S = FE.normalizeState(snap.data);
    persistLocal("Restauração snapshot local", true);
    if (SB.getUser()) dbSyncNotice(SB.pushFullState(S));
    renderAll();
    showToast("Versão restaurada!");
  }

  /* ==========================================================================
     11. INICIALIZAÇÃO GLOBAL
  ========================================================================== */
  function renderAll() {
    applyTheme();
    renderHeader();
    if (currentTab === "dash") renderDashboard();
    if (currentTab === "banks") renderWallet();
    if (currentTab === "timeline") renderTimeline();
    if (currentTab === "close") renderCloseAndAccountTab();
  }

  async function bootstrap() {
    checkPairingHash();
    setupStatusBadge();
    renderAll();

    if (SB.isConfigured()) {
      SB.initClient();
      const session = await SB.getSession();
      if (session?.user) {
        await onAuthenticatedUser();
        return;
      }
    }

    const bypassed = localStorage.getItem(K_LOCAL_BYPASS) === "1";
    if (!bypassed) {
      toggleAuthOverlay(true);
    }
  }

  // Expor handlers para UI
  Object.assign(global, {
    setTab, setCloseSubTab, setCloseMode, setGroupMode, setAllocChart,
    togglePrivacy, cycleTheme, toggleAuthOverlay, setAuthMode,
    saveAuthSupabaseConfig, submitAuthForm, continueLocalMode,
    logoutAccount, forceFullResync, saveAccountSupabaseConfig,
    generateSupabasePairingLink, copyPairingLink, copySqlSchema,
    openTxModal, selectTxType, updateTxPreview, saveTx, deleteTx,
    renderWallet, renderTimeline,
    openAssetModal, toggleAssetFields, updateIrPreview, saveAsset, deleteAsset,
    openGoalsModal, saveGoals,
    initCloseDraft, renderGuidedClose, onDraftInput, toggleItemChecked, toggleBrokerChecked,
    applyProjectedToItem, applyProjectedToBroker, applyProjectedToAll, changeCloseMonth, saveGuidedClose,
    renderQuickCloseForm, recalcQuickAporte, saveQuickClose,
    editHistoryEntry, deleteHistoryEntry, viewHistorySnapshot,
    saveSettings, exportJSON, triggerImportJSON, handleImportJSON, exportCSV,
    renderLocalSnapshots, restoreIDBSnapshot
  });

  if ("serviceWorker" in navigator && (location.protocol === "http:" || location.protocol === "https:")) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
  }

  bootstrap();
})(window);
