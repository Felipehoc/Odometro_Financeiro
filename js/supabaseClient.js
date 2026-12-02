/* ============================================================================
   CLIENTE SUPABASE: AUTH + POSTGRESQL + REALTIME SYNC
============================================================================ */
(function (global) {
  "use strict";

  const FE = global.FinanceEngine;

  let sb = null;
  let currentUser = null;
  let realtimeChannel = null;
  let statusListeners = [];
  let currentStatus = "local"; // 'local' | 'connecting' | 'realtime' | 'offline' | 'error'

  function emitStatus(status, detail = "") {
    currentStatus = status;
    statusListeners.forEach((fn) => {
      try { fn(status, detail, currentUser); } catch (e) {}
    });
  }

  function onStatusChange(fn) {
    statusListeners.push(fn);
    fn(currentStatus, "", currentUser);
  }

  function isSdkAvailable() {
    return Boolean(global.supabase && typeof global.supabase.createClient === "function");
  }

  function isConfigured() {
    const cfg = global.getSupabaseConfig();
    return Boolean(cfg.url && cfg.anonKey && isSdkAvailable());
  }

  function initClient() {
    const cfg = global.getSupabaseConfig();
    if (!cfg.url || !cfg.anonKey || !isSdkAvailable()) {
      sb = null;
      return null;
    }
    sb = global.supabase.createClient(cfg.url, cfg.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });
    return sb;
  }

  /* --------------------------------------------------------------------------
     Mapeamento JS <-> PostgreSQL
  -------------------------------------------------------------------------- */
  function assetToRow(a, userId) {
    return {
      id: a.id,
      user_id: userId,
      name: a.name,
      cat: a.cat,
      broker: a.broker,
      balance: FE.round2(a.balance),
      idx: a.idx,
      rate: FE.num(a.rate, 0),
      cap: FE.num(a.cap, 0),
      exc: FE.num(a.exc, 0),
      ir: FE.num(a.ir, 0),
      ir_mode: a.irMode || "manual",
      start_date: a.startDate || "",
      maturity_date: a.maturityDate || "",
      liquidity: a.liquidity || "Diária",
      notes: a.notes || "",
      last_odometer_at: a.lastOdometerAt || null,
      updated_at: new Date().toISOString()
    };
  }

  function rowToAsset(r) {
    return {
      id: r.id,
      name: r.name,
      cat: r.cat,
      broker: r.broker,
      balance: FE.round2(FE.num(r.balance, 0)),
      idx: r.idx,
      rate: FE.num(r.rate, 0),
      cap: FE.num(r.cap, 0),
      exc: FE.num(r.exc, 0),
      ir: FE.num(r.ir, 0),
      irMode: r.ir_mode || "manual",
      startDate: r.start_date || "",
      maturityDate: r.maturity_date || "",
      liquidity: r.liquidity || "Diária",
      notes: r.notes || "",
      lastOdometerAt: r.last_odometer_at || null
    };
  }

  function txToRow(t, userId) {
    return {
      id: t.id,
      user_id: userId,
      asset_id: t.assetId || null,
      asset_name: t.assetName || "",
      broker: t.broker || "",
      target_asset_id: t.targetAssetId || null,
      target_asset_name: t.targetAssetName || null,
      target_broker: t.targetBroker || null,
      tx_type: t.txType,
      tx_date: t.txDate,
      amount: FE.round2(t.amount),
      rend_amount: FE.round2(t.rendAmount || 0),
      prev_balance: FE.round2(t.prevBalance || 0),
      new_balance: FE.round2(t.newBalance || 0),
      notes: t.notes || "",
      closing_key: t.closingKey || null,
      created_at: t.createdAt || new Date().toISOString()
    };
  }

  function rowToTx(r) {
    return {
      id: r.id,
      assetId: r.asset_id,
      assetName: r.asset_name || "",
      broker: r.broker || "",
      targetAssetId: r.target_asset_id || null,
      targetAssetName: r.target_asset_name || "",
      targetBroker: r.target_broker || "",
      txType: r.tx_type,
      txDate: r.tx_date,
      amount: FE.round2(FE.num(r.amount, 0)),
      rendAmount: FE.round2(FE.num(r.rend_amount, 0)),
      prevBalance: FE.round2(FE.num(r.prev_balance, 0)),
      newBalance: FE.round2(FE.num(r.new_balance, 0)),
      notes: r.notes || "",
      closingKey: r.closing_key || null,
      createdAt: r.created_at || new Date().toISOString()
    };
  }

  function closingToRow(h, userId) {
    return {
      id: h.id,
      user_id: userId,
      month_key: h.key,
      init_total: FE.round2(h.initTotal ?? 0),
      aporte: FE.round2(h.aporte ?? 0),
      rend: FE.round2(h.rend ?? 0),
      val: FE.round2(h.val ?? 0),
      total: FE.round2(h.total ?? 0),
      cdi_at_close: FE.num(h.cdiAtClose, 14.47),
      obs: h.obs || "",
      snap_v2: h.snapV2 || null,
      updated_at: new Date().toISOString()
    };
  }

  function rowToClosing(r) {
    const snapV2 = r.snap_v2 || null;
    let snap = null;
    if (snapV2) {
      snap = {};
      Object.values(snapV2).forEach((it) => { snap[it.name] = it.balance; });
    }
    return {
      id: r.id,
      key: r.month_key,
      initTotal: r.init_total !== null && r.init_total !== undefined ? FE.round2(FE.num(r.init_total)) : null,
      aporte: FE.round2(FE.num(r.aporte)),
      rend: FE.round2(FE.num(r.rend)),
      val: FE.round2(FE.num(r.val)),
      total: FE.round2(FE.num(r.total)),
      cdiAtClose: FE.num(r.cdi_at_close, 14.47),
      obs: r.obs || "",
      snap,
      snapV2
    };
  }

  function settingsToRow(S, userId) {
    return {
      user_id: userId,
      cdi: FE.num(S.macro.cdi, 14.47),
      ipca: FE.num(S.macro.ipca, 4.50),
      selic: FE.num(S.macro.selic, 14.75),
      goal_patrimonio: FE.num(S.goals.patrimonio, 100000),
      goal_renda_mensal: FE.num(S.goals.rendaMensal, 1000),
      aporte_mensal_est: FE.num(S.goals.aporteMensalEstimado, 1500),
      theme: S.settings.theme || "auto",
      group_mode: S.settings.groupMode || "broker",
      auto_backup: Boolean(S.settings.autoBackupOnClose),
      updated_at: new Date().toISOString()
    };
  }

  /* --------------------------------------------------------------------------
     Autenticação
  -------------------------------------------------------------------------- */
  async function getSession() {
    if (!sb) initClient();
    if (!sb) return null;
    const { data, error } = await sb.auth.getSession();
    if (error) return null;
    currentUser = data?.session?.user || null;
    return data?.session || null;
  }

  async function signIn(email, password) {
    if (!sb) initClient();
    if (!sb) throw new Error("Configure a URL e Anon Key do Supabase primeiro.");
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    currentUser = data.user;
    return data;
  }

  async function signUp(email, password) {
    if (!sb) initClient();
    if (!sb) throw new Error("Configure a URL e Anon Key do Supabase primeiro.");
    const redirectTo = (global.location.protocol.startsWith("http") ? global.location.origin + global.location.pathname : undefined);
    const { data, error } = await sb.auth.signUp({
      email,
      password,
      options: redirectTo ? { emailRedirectTo: redirectTo } : undefined
    });
    if (error) throw error;
    currentUser = data.user || null;
    return data;
  }

  async function signOut() {
    unsubscribeRealtime();
    currentUser = null;
    if (sb) {
      try { await sb.auth.signOut(); } catch (e) {}
    }
    emitStatus("local");
  }

  /* --------------------------------------------------------------------------
     Carregamento & Migração Inicial
  -------------------------------------------------------------------------- */
  async function fetchOrMigrateState(localState) {
    if (!sb || !currentUser) return null;
    emitStatus("connecting");
    const uid = currentUser.id;

    const [stRes, asRes, txRes, clRes] = await Promise.all([
      sb.from("user_settings").select("*").eq("user_id", uid).maybeSingle(),
      sb.from("assets").select("*").eq("user_id", uid),
      sb.from("transactions").select("*").eq("user_id", uid).order("tx_date", { ascending: false }).order("created_at", { ascending: false }).limit(1000),
      sb.from("monthly_closings").select("*").eq("user_id", uid).order("month_key", { ascending: true })
    ]);

    if (stRes.error) throw stRes.error;
    if (asRes.error) throw asRes.error;
    if (txRes.error) throw txRes.error;
    if (clRes.error) throw clRes.error;

    const hasRemoteData = Boolean(stRes.data || (asRes.data && asRes.data.length) || (clRes.data && clRes.data.length));

    if (!hasRemoteData && localState && Array.isArray(localState.assets)) {
      // Primeiro login: migra automaticamente dados locais para o Supabase
      await pushFullState(localState);
      return localState;
    }

    const sRow = stRes.data;
    const remoteState = FE.normalizeState({
      version: 3,
      rev: (localState?.rev || 1) + 1,
      updatedAt: new Date().toISOString(),
      macro: sRow ? { cdi: sRow.cdi, ipca: sRow.ipca, selic: sRow.selic } : localState.macro,
      goals: sRow ? {
        patrimonio: sRow.goal_patrimonio,
        rendaMensal: sRow.goal_renda_mensal,
        aporteMensalEstimado: sRow.aporte_mensal_est
      } : localState.goals,
      settings: sRow ? {
        theme: sRow.theme,
        groupMode: sRow.group_mode,
        autoBackupOnClose: sRow.auto_backup
      } : localState.settings,
      assets: (asRes.data || []).map(rowToAsset),
      transactions: (txRes.data || []).map(rowToTx),
      history: (clRes.data || []).map(rowToClosing)
    });

    return remoteState;
  }

  async function pushFullState(S) {
    if (!sb || !currentUser) return false;
    const uid = currentUser.id;

    const { error: errSet } = await sb.from("user_settings").upsert(settingsToRow(S, uid), { onConflict: "user_id" });
    if (errSet) throw errSet;

    if (S.assets && S.assets.length) {
      const { error: errAs } = await sb.from("assets").upsert(S.assets.map((a) => assetToRow(a, uid)), { onConflict: "id" });
      if (errAs) throw errAs;
    }

    if (S.transactions && S.transactions.length) {
      const { error: errTx } = await sb.from("transactions").upsert(S.transactions.map((t) => txToRow(t, uid)), { onConflict: "id" });
      if (errTx) throw errTx;
    }

    if (S.history && S.history.length) {
      const { error: errCl } = await sb.from("monthly_closings").upsert(
        S.history.map((h) => closingToRow(h, uid)),
        { onConflict: "user_id,month_key" }
      );
      if (errCl) throw errCl;
    }
    return true;
  }

  /* --------------------------------------------------------------------------
     Operações Granulares no Banco
  -------------------------------------------------------------------------- */
  async function saveSettingsDB(S) {
    if (!sb || !currentUser) return;
    const { error } = await sb.from("user_settings").upsert(settingsToRow(S, currentUser.id), { onConflict: "user_id" });
    if (error) throw error;
  }

  async function upsertAssetDB(asset) {
    if (!sb || !currentUser) return;
    const { error } = await sb.from("assets").upsert(assetToRow(asset, currentUser.id), { onConflict: "id" });
    if (error) throw error;
  }

  async function deleteAssetDB(assetId) {
    if (!sb || !currentUser) return;
    const { error } = await sb.from("assets").delete().eq("id", assetId).eq("user_id", currentUser.id);
    if (error) throw error;
  }

  async function upsertTransactionDB(tx) {
    if (!sb || !currentUser) return;
    const { error } = await sb.from("transactions").upsert(txToRow(tx, currentUser.id), { onConflict: "id" });
    if (error) throw error;
  }

  async function deleteTransactionDB(txId) {
    if (!sb || !currentUser) return;
    const { error } = await sb.from("transactions").delete().eq("id", txId).eq("user_id", currentUser.id);
    if (error) throw error;
  }

  async function upsertClosingDB(closing) {
    if (!sb || !currentUser) return;
    const { error } = await sb.from("monthly_closings").upsert(
      closingToRow(closing, currentUser.id),
      { onConflict: "user_id,month_key" }
    );
    if (error) throw error;
  }

  async function deleteClosingDB(closingId) {
    if (!sb || !currentUser) return;
    const { error } = await sb.from("monthly_closings").delete().eq("id", closingId).eq("user_id", currentUser.id);
    if (error) throw error;
  }

  /* --------------------------------------------------------------------------
     Realtime (WebSocket Supabase Postgres Changes)
  -------------------------------------------------------------------------- */
  function unsubscribeRealtime() {
    if (realtimeChannel && sb) {
      try { sb.removeChannel(realtimeChannel); } catch (e) {}
      realtimeChannel = null;
    }
  }

  function subscribeRealtime(onEvent) {
    if (!sb || !currentUser) return;
    unsubscribeRealtime();
    const uid = currentUser.id;

    realtimeChannel = sb
      .channel("carteira-realtime-" + uid)
      .on("postgres_changes", { event: "*", schema: "public", table: "assets", filter: `user_id=eq.${uid}` }, (payload) => {
        onEvent("assets", payload.eventType, payload.new ? rowToAsset(payload.new) : null, payload.old);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "transactions", filter: `user_id=eq.${uid}` }, (payload) => {
        onEvent("transactions", payload.eventType, payload.new ? rowToTx(payload.new) : null, payload.old);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "monthly_closings", filter: `user_id=eq.${uid}` }, (payload) => {
        onEvent("monthly_closings", payload.eventType, payload.new ? rowToClosing(payload.new) : null, payload.old);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "user_settings", filter: `user_id=eq.${uid}` }, (payload) => {
        onEvent("user_settings", payload.eventType, payload.new || null, payload.old);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") emitStatus("realtime");
        else if (status === "CLOSED" || status === "CHANNEL_ERROR") emitStatus("offline");
      });
  }

  global.SupabaseSync = {
    isSdkAvailable,
    isConfigured,
    initClient,
    getSession,
    getUser: () => currentUser,
    signIn,
    signUp,
    signOut,
    fetchOrMigrateState,
    pushFullState,
    saveSettingsDB,
    upsertAssetDB,
    deleteAssetDB,
    upsertTransactionDB,
    deleteTransactionDB,
    upsertClosingDB,
    deleteClosingDB,
    subscribeRealtime,
    unsubscribeRealtime,
    onStatusChange,
    emitStatus
  };
})(window);
