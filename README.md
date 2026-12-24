# Barbearia (PWA)

React + TypeScript + Tailwind + Supabase. Publicação gratuita no GitHub Pages.
Faça num computador. Tempo estimado: 30 a 40 minutos.

## Parte 1: Supabase (banco e login)
1. Entre em https://supabase.com, crie a conta e clique em **New project**. Dê um nome, crie e **guarde** a senha do banco, escolha a região **South America (São Paulo)**.
2. Menu lateral **SQL Editor** > nova consulta. Abra `supabase/schema.sql`, copie TUDO, cole e clique em **Run**. Deve aparecer "Success". Rode só uma vez.
3. **Authentication** > **Sign In / Providers**: desligue **Allow new users to sign up** e salve.
4. **Authentication** > **Users** > **Add user** > **Create new user**: seu e-mail, uma senha inicial (8+ caracteres) e marque **Auto Confirm User**.
5. Volte ao **SQL Editor**, rode (com o seu e-mail):
   `select bootstrap_admin('seu@email.com');`
   O resultado deve ser "Administrador criado".
6. **Edge Functions** > **Deploy a new function** > **Via Editor**. Nome exatamente `users`. Apague o exemplo, cole todo o conteúdo de `supabase/functions/users/index.ts` e clique em **Deploy**.
7. Abra a função `users` e, nos detalhes/configurações, **desligue a verificação de JWT (Verify JWT)** e salve. A própria função confere quem está logado.
8. Anote dois valores (botão **Connect** no topo, ou **Project Settings > API Keys**):
   - **Project URL** (`https://xxxx.supabase.co`)
   - **Publishable key** (`sb_publishable_...`) ou a chave **anon**.
   Nunca use a chave **secret** / **service_role**.

**Agendamento pelo cliente:** depois do `schema.sql`, rode também `supabase/002_agendamento_online.sql` no SQL Editor (uma vez). O link é o endereço do app terminado em `#agendar`. Em seguida rode `supabase/003_clientes_e_sem_preferencia.sql` (login do cliente, cancelamento e "Sem preferência").

## Parte 2: GitHub (código e publicação)
1. Crie a conta em https://github.com. Clique em **+** > **New repository**, nome `barbearia`, **Public** (o GitHub Pages grátis exige), **Create repository**.
2. Descompacte o zip. No repositório: **uploading an existing file**, arraste tudo de dentro da pasta `barbearia` e clique em **Commit changes**.
3. A pasta `.github` é oculta e pode não ir junto. Confira: se não existir, **Add file > Create new file**, digite o nome `.github/workflows/deploy.yml`, cole o conteúdo do arquivo e salve.
4. **Settings > Secrets and variables > Actions > aba Variables > New repository variable**. Crie `SUPABASE_URL` e `SUPABASE_ANON_KEY` com os valores da Parte 1.
5. **Settings > Pages > Build and deployment > Source: GitHub Actions**.
6. **Actions > Publicar > Run workflow**. Quando ficar verde, o endereço aparece ali e em Settings > Pages: `https://SEU-USUARIO.github.io/barbearia/`

## Parte 3: instalar no iPhone
1. Abra o endereço no **Safari**.
2. Toque em **Compartilhar** > **Adicionar à Tela de Início** > **Adicionar**.
3. Abra pelo ícone, entre com o e-mail e a senha inicial e crie a nova senha.

## Atenção
- O plano gratuito do Supabase pausa projetos sem uso por alguns dias (reative no painel) e não substitui uma rotina de backup.
- O GitHub Pages tem termos que limitam uso comercial de sistemas; se isso for um problema, o mesmo projeto pode ser publicado no Cloudflare Pages.
- Cada barbearia deve ter seu próprio projeto Supabase.
- O ícone da tela inicial são os arquivos `public/icon-*.png`. O logotipo enviado no app aparece dentro do app.

## Desenvolvimento
`npm install` e `npm run build` geram `dist/`. Os testes em `tests/` exigem Linux com PostgreSQL 16, além de `tsx` e `playwright` instalados.
`tests/server.ts` é um Supabase **simulado** (apenas para teste) sobre um PostgreSQL real.
