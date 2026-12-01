/* ============================================================================
   CONFIGURAÇÃO DO SUPABASE
   Você pode preencher os valores abaixo antes do deploy na Vercel/GitHub
   OU configurá-los pela própria tela de login do aplicativo.
============================================================================ */
window.SUPABASE_DEFAULT_CONFIG = {
  url: "https://ontaxuqrxmivooaerdqn.supabase.co",
  anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9udGF4dXFyeG1pdm9vYWVyZHFuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxNjE0MDAsImV4cCI6MjExMTczNzQwMH0.JpabneoA1Nxge-mrVE7ktJznruOrAPS7bUPJx8ztsiY"
};

window.K_SB_CONFIG = "carteira.sb.config";

window.getSupabaseConfig = function () {
  const def = window.SUPABASE_DEFAULT_CONFIG || { url: "", anonKey: "" };
  try {
    const saved = JSON.parse(localStorage.getItem(window.K_SB_CONFIG) || "null");
    if (saved && saved.url && saved.anonKey) {
      return {
        url: String(saved.url).trim().replace(/\/+$/, ""),
        anonKey: String(saved.anonKey).trim()
      };
    }
  } catch (e) {}

  return {
    url: String(def.url || "").trim().replace(/\/+$/, ""),
    anonKey: String(def.anonKey || "").trim()
  };
};

window.saveSupabaseConfig = function (url, anonKey) {
  const clean = {
    url: String(url || "").trim().replace(/\/+$/, ""),
    anonKey: String(anonKey || "").trim()
  };
  localStorage.setItem(window.K_SB_CONFIG, JSON.stringify(clean));
  return clean;
};

window.clearSupabaseConfig = function () {
  localStorage.removeItem(window.K_SB_CONFIG);
};
