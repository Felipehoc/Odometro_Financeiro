# 💼 Minha Carteira · Finanças & Bancos Estilo Drivvo

Aplicativo web **Full-Stack Serverless & PWA** para gestão de investimentos e saldos multi-bancos, inspirado na experiência do **Drivvo**:
- **Botão `+` Central (FAB)** para lançamentos rápidos: **Odômetro de Saldo**, **Aporte**, **Resgate**, **Rendimento/Dividendo** e **Transferência entre Bancos**.
- **Linha do Tempo (Timeline)** dia a dia com histórico de cada movimentação e saldo resultante.
- **Fechamento Mensal Guiado (Odômetro Geral)** integrado automaticamente aos aportes e resgates lançados na Linha do Tempo.
- **Sincronização em Tempo Real (PC ↔ Android)** via **Supabase (Auth + PostgreSQL + RLS + Realtime)**.

## Stack
- **Front-end:** HTML5, CSS3, JavaScript (PWA instalável no Android e Desktop), Chart.js, QRCode Generator.
- **Backend & Banco:** Supabase (`Auth` por e-mail/senha, `PostgreSQL` com `Row Level Security` e `Realtime`).
- **Hospedagem & CI/CD:** GitHub + Vercel.

## Setup Rápido

1. **Supabase:**
   - Crie um projeto gratuito em [supabase.com](https://supabase.com/).
   - Abra **SQL Editor**, cole o conteúdo de [`supabase/schema.sql`](./supabase/schema.sql) e execute (**Run**).
   - Em **Project Settings → API**, copie a **Project URL** e a **anon public key**.
   - *(Opcional)* Para entrar direto sem precisar confirmar e-mail no cadastro durante testes, desative **Confirm email** em *Authentication → Providers → Email*.
2. **Configurar no Código (Opcional):**
   - Você pode colar sua URL e Anon Key em `js/config.js` (`SUPABASE_DEFAULT_CONFIG`) antes de subir ao GitHub, **ou** informar direto pela tela de login do próprio app.
3. **GitHub + Vercel:**
   - Envie esta pasta para um repositório no GitHub.
   - Importe o repositório na [Vercel](https://vercel.com/) (Framework Preset: **Other** / estático) e clique em **Deploy**.
4. **Instalar no Android:**
   - Abra o link da Vercel no Chrome do celular → toque no menu **⋮** → **Instalar aplicativo** / **Adicionar à tela inicial**.
