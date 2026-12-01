/* ============================================================================
   MOTOR DE CÁLCULO FINANCEIRO & SEED INICIAL
============================================================================ */
(function (global) {
  "use strict";

  const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

  const num = (v, fb = 0) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : fb;
  };
  const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36);

  const toMonthly = (annualPct) => Math.pow(1 + Math.max(-99, num(annualPct)) / 100, 1 / 12) - 1;

  const formatMonthKey = (k) => {
    if (!k || !k.includes("-")) return k || "";
    const [y, m] = k.split("-");
    return (MONTHS[+m - 1] || m) + "/" + y;
  };

  const todayISO = () => {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  };

  const currentMonthKey = () => todayISO().slice(0, 7);

  function getEffectiveIR(a) {
    if (a.idx === "POUPANCA" || a.irMode === "exempt") return 0;
    if (a.irMode === "auto" && a.startDate) {
      const start = new Date(a.startDate + "T00:00:00");
      const days = Math.floor((Date.now() - start.getTime()) / 86400000);
      if (days <= 180) return 22.5;
      if (days <= 360) return 20;
      if (days <= 720) return 17.5;
      return 15;
    }
    return num(a.ir, 0);
  }

  function calcAsset(a, macro, customBalance = null) {
    const m = macro || { cdi: 14.47, ipca: 4.5, selic: 14.75 };
    const b = customBalance !== null ? num(customBalance, 0) : num(a.balance, 0);
    const cdiM = toMonthly(m.cdi);
    const selicM = toMonthly(m.selic);
    let g = 0;

    switch (a.idx) {
      case "CDI":
        g = a.cap > 0
          ? Math.min(b, a.cap) * (a.rate / 100) * cdiM + Math.max(0, b - a.cap) * (a.exc / 100) * cdiM
          : b * (a.rate / 100) * cdiM;
        break;
      case "CDI_PLUS": {
        const annual = ((1 + m.cdi / 100) * (1 + a.rate / 100) - 1) * 100;
        g = b * toMonthly(annual);
        break;
      }
      case "IPCA": {
        const annual = ((1 + m.ipca / 100) * (1 + a.rate / 100) - 1) * 100;
        g = b * toMonthly(annual);
        break;
      }
      case "SELIC":
        g = b * (a.rate / 100) * selicM;
        break;
      case "PRE":
        g = b * toMonthly(a.rate);
        break;
      case "POUPANCA": {
        const poupM = m.selic > 8.5 ? 0.005 : 0.70 * selicM;
        g = b * poupM;
        break;
      }
      case "FIXA":
        g = b * (a.rate / 100);
        break;
      case "NA":
      default:
        g = a.rate > 0 ? b * (a.rate / 100) : 0;
        break;
    }

    const irRate = getEffectiveIR(a);
    const irValue = g * (irRate / 100);
    const n = g - irValue;
    const netRateM = b > 0 ? (n / b) * 100 : 0;
    const netRateY = b > 0 ? (Math.pow(1 + n / b, 12) - 1) * 100 : 0;

    return { g, irRate, irValue, n, netRateM, netRateY };
  }

  function formatRuleLabel(a, macro) {
    const selic = macro ? macro.selic : 14.75;
    const fmtBRL = (val) => Number(val || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    const fmtPct = (val) => Number(val || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%";
    switch (a.idx) {
      case "CDI":
        return `${a.rate}% CDI` + (a.cap > 0 ? ` até ${fmtBRL(a.cap)}, ${a.exc}% acima` : "");
      case "CDI_PLUS":
        return `CDI + ${fmtPct(a.rate)} a.a.`;
      case "IPCA":
        return `IPCA + ${fmtPct(a.rate)} a.a.`;
      case "SELIC":
        return `${a.rate}% Selic`;
      case "PRE":
        return `${fmtPct(a.rate)} a.a. (Pré)`;
      case "POUPANCA":
        return `Poupança (${selic > 8.5 ? "0,50% a.m." : "70% Selic"})`;
      case "FIXA":
        return `${fmtPct(a.rate)} a.m.`;
      default:
        return a.rate > 0 ? `DY ${fmtPct(a.rate)} a.m.` : "Renda Variável";
    }
  }

  function estimateMonthsToGoal(currentBalance, monthlyRateDecimal, monthlyContribution, targetBalance) {
    if (currentBalance >= targetBalance) return 0;
    if (monthlyRateDecimal <= 0 && monthlyContribution <= 0) return null;
    let bal = currentBalance;
    for (let m = 1; m <= 600; m++) {
      bal = bal * (1 + monthlyRateDecimal) + monthlyContribution;
      if (bal >= targetBalance) return m;
    }
    return null;
  }

  function formatMonthsDuration(months) {
    if (months === 0) return "Meta atingida! 🎉";
    if (months === null) return "Ajuste aportes/taxa";
    const y = Math.floor(months / 12);
    const m = months % 12;
    if (y === 0) return `${m} ${m === 1 ? "mês" : "meses"}`;
    if (m === 0) return `${y} ${y === 1 ? "ano" : "anos"}`;
    return `${y}a ${m}m`;
  }

  const mkAsset = (name, cat, broker, balance, idx, rate, cap, exc, ir, extra = {}) => ({
    id: uid(),
    name,
    cat,
    broker,
    balance: round2(balance),
    idx,
    rate: rate || 0,
    cap: cap || 0,
    exc: exc || 0,
    ir: ir || 0,
    irMode: extra.irMode || (ir === 0 ? "exempt" : "manual"),
    startDate: extra.startDate || "",
    maturityDate: extra.maturityDate || "",
    liquidity: extra.liquidity || (cat === "Renda Fixa" ? "Diária" : "D+2 (Bolsa)"),
    notes: extra.notes || "",
    lastOdometerAt: extra.lastOdometerAt || null
  });

  function seedInitialState() {
    const assets = [
      mkAsset("CDB BV 130%", "Renda Fixa", "BV", 10266.81, "CDI", 130, 0, 0, 22.5),
      mkAsset("CDB BV 110%", "Renda Fixa", "BV", 3016.80, "CDI", 110, 0, 0, 22.5),
      mkAsset("CAIXINHA NUBANK", "Renda Fixa", "Nubank", 5075.08, "CDI", 115, 0, 0, 22.5),
      mkAsset("COFRINHO MERCADO PAGO", "Renda Fixa", "Mercado Pago", 11491.24, "CDI", 120, 10000, 100, 22.5),
      mkAsset("99 PAY", "Renda Fixa", "99", 7026.28, "CDI", 137, 5000, 80, 0, { irMode: "exempt" }),
      mkAsset("ADEMI", "Renda Fixa", "ADEMI", 3500.00, "FIXA", 2, 0, 0, 0, { irMode: "exempt" }),
      mkAsset("FII MXRF11", "FII", "Clear", 877.92, "FIXA", 1.09, 0, 0, 0, { irMode: "exempt" }),
      mkAsset("FII BRCO11", "FII", "Clear", 456.00, "FIXA", 0.81, 0, 0, 0, { irMode: "exempt" }),
      mkAsset("ITSA4", "Ações", "Clear", 890.88, "NA", 0, 0, 0, 0, { irMode: "exempt" }),
      mkAsset("FLRY3", "Ações", "Clear", 331.08, "NA", 0, 0, 0, 0, { irMode: "exempt" }),
      mkAsset("TAE11", "Ações", "Clear", 134.91, "NA", 0, 0, 0, 0, { irMode: "exempt" })
    ];

    return {
      version: 3,
      rev: 0,
      updatedAt: "1970-01-01T00:00:00.000Z",
      macro: { cdi: 14.47, ipca: 4.50, selic: 14.75 },
      goals: { patrimonio: 100000, rendaMensal: 1000, aporteMensalEstimado: 1500 },
      settings: { groupMode: "broker", autoBackupOnClose: false, theme: "auto" },
      assets,
      transactions: [],
      history: []
    };
  }

  function normalizeState(raw) {
    const def = seedInitialState();
    if (!raw || !Array.isArray(raw.assets)) return def;

    const macro = raw.macro || {
      cdi: num(raw.cdi, 14.47),
      ipca: 4.50,
      selic: 14.75
    };

    const assets = raw.assets.map((a) => ({
      id: a.id || uid(),
      name: String(a.name || "Ativo"),
      cat: a.cat || "Renda Fixa",
      broker: String(a.broker || "Outros"),
      balance: round2(num(a.balance, 0)),
      idx: a.idx || "CDI",
      rate: num(a.rate, 0),
      cap: num(a.cap, 0),
      exc: num(a.exc, 0),
      ir: num(a.ir, 0),
      irMode: a.irMode || (num(a.ir, 0) === 0 ? "exempt" : "manual"),
      startDate: a.startDate || "",
      maturityDate: a.maturityDate || "",
      liquidity: a.liquidity || (a.cat === "Renda Fixa" ? "Diária" : "D+2 (Bolsa)"),
      notes: a.notes || "",
      lastOdometerAt: a.lastOdometerAt || null
    }));

    const transactions = Array.isArray(raw.transactions) ? raw.transactions.map((t) => ({
      id: t.id || uid(),
      assetId: t.assetId || null,
      assetName: t.assetName || "",
      broker: t.broker || "",
      targetAssetId: t.targetAssetId || null,
      targetAssetName: t.targetAssetName || "",
      targetBroker: t.targetBroker || "",
      txType: t.txType || "APORTE",
      txDate: t.txDate || todayISO(),
      amount: round2(num(t.amount, 0)),
      rendAmount: round2(num(t.rendAmount, 0)),
      prevBalance: round2(num(t.prevBalance, 0)),
      newBalance: round2(num(t.newBalance, 0)),
      notes: t.notes || "",
      closingKey: t.closingKey || null,
      createdAt: t.createdAt || new Date().toISOString()
    })) : [];

    const history = Array.isArray(raw.history) ? raw.history.map((h) => ({
      id: h.id || uid(),
      key: h.key,
      initTotal: h.initTotal !== undefined && h.initTotal !== null ? round2(num(h.initTotal)) : null,
      total: round2(num(h.total)),
      aporte: round2(num(h.aporte)),
      rend: round2(num(h.rend)),
      val: round2(num(h.val, 0)),
      cdiAtClose: num(h.cdiAtClose, macro.cdi),
      obs: h.obs || "",
      snap: h.snap || null,
      snapV2: h.snapV2 || null
    })) : [];

    return {
      version: 3,
      rev: num(raw.rev, 1),
      updatedAt: raw.updatedAt || new Date().toISOString(),
      macro: {
        cdi: num(macro.cdi, 14.47),
        ipca: num(macro.ipca, 4.50),
        selic: num(macro.selic, 14.75)
      },
      goals: {
        patrimonio: num(raw.goals?.patrimonio, 100000),
        rendaMensal: num(raw.goals?.rendaMensal, 1000),
        aporteMensalEstimado: num(raw.goals?.aporteMensalEstimado, 1500)
      },
      settings: {
        groupMode: raw.settings?.groupMode || "broker",
        autoBackupOnClose: Boolean(raw.settings?.autoBackupOnClose),
        theme: raw.settings?.theme || "auto"
      },
      assets,
      transactions,
      history
    };
  }

  global.FinanceEngine = {
    MONTHS,
    num,
    round2,
    uid,
    toMonthly,
    formatMonthKey,
    todayISO,
    currentMonthKey,
    getEffectiveIR,
    calcAsset,
    formatRuleLabel,
    estimateMonthsToGoal,
    formatMonthsDuration,
    seedInitialState,
    normalizeState
  };
})(window);
