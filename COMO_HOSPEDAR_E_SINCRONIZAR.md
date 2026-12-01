# 🚀 Guia Completo: Supabase + GitHub + Vercel + Android PWA

Este projeto já está estruturado como um **App Full-Stack estilo Drivvo** pronto para rodar na **Vercel** conectado ao seu banco **Supabase (PostgreSQL + Auth + Realtime)**.

---

## 1. Configurar o Banco de Dados no Supabase (2 minutos)

1. Crie uma conta gratuita em **[supabase.com](https://supabase.com/)** e clique em **New Project**.
2. No menu lateral esquerdo, clique em **SQL Editor → New Query**.
3. Copie todo o conteúdo do arquivo [`supabase/schema.sql`](./supabase/schema.sql) (ou clique no botão **📋 Copiar SQL** dentro da tela de login do próprio app) e clique em **Run**.
   - Isso cria as tabelas `user_settings`, `assets`, `transactions` (Linha do Tempo) e `monthly_closings`, ativa o **Row Level Security (RLS)** (cada usuário só acessa seus próprios dados) e habilita o **Realtime**.
4. *(Dica recomendada)* Em **Authentication → Providers → Email**, se quiser criar sua conta e logar na hora sem precisar clicar em link de confirmação no e-mail, desmarque **Confirm email** (ou confirme o e-mail normalmente quando receber).
5. Vá em **Project Settings (ícone de engrenagem) → API** e anote:
   - **Project URL** (`https://xxxxx.supabase.co`)
   - **anon / public key** (`eyJhbGci...`)

---

## 2. Subir no GitHub e Publicar na Vercel (2 minutos)

1. *(Opcional)* Se quiser deixar a URL e a Anon Key já pré-configuradas para todos os dispositivos sem precisar digitar na primeira vez, preencha `url` e `anonKey` no arquivo `js/config.js`.
   > A chave `anon` do Supabase é segura no front-end porque todas as tabelas estão protegidas por **RLS (`auth.uid() = user_id`)** — ninguém acessa nada sem estar logado com seu e-mail e senha.
2. Crie um repositório no **GitHub** e envie todos os arquivos desta pasta.
3. Acesse **[vercel.com](https://vercel.com/)**, clique em **Add New → Project**, selecione seu repositório no GitHub e clique em **Deploy** (não precisa configurar comando de build).
4. Em segundos você terá um link HTTPS fixo (ex: `https://minha-carteira.vercel.app`).

---

## 3. Instalar no Android e Sincronizar em Tempo Real

1. Abra o link da **Vercel** no **Chrome do Android**.
2. Faça login com o mesmo **e-mail e senha** que usou no PC (se você usava antes em Modo Local no PC e depois logou, seus 11 ativos e lançamentos são enviados automaticamente no primeiro login!).
3. Toque nos **3 pontinhos (⋮)** do Chrome → **"Instalar aplicativo"** (ou **"Adicionar à tela inicial"**).
4. Pronto! Qualquer **Odômetro**, **Aporte**, **Resgate**, **Rendimento** ou **Fechamento** feito no celular atualiza instantaneamente na tela do PC via **Supabase Realtime** (e vice-versa).
