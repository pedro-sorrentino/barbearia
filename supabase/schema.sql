-- Barbearia: banco completo. Rode UMA vez no SQL Editor do Supabase (projeto novo).
-- Cada barbearia usa o seu próprio projeto Supabase (isolamento total dos dados).
create extension if not exists btree_gist;

create table settings (
  id int primary key default 1 check (id = 1),
  name text not null default 'Minha Barbearia',
  logo_url text,
  primary_color text not null default '#c8102e',
  secondary_color text not null default '#0b3d91',
  theme text not null default 'claro' check (theme in ('claro','escuro'))
);
insert into settings (id) values (1);

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  email text not null,
  is_admin boolean not null default false,
  active boolean not null default true,
  must_change_password boolean not null default true,
  permissions text[] not null default '{}'
);

create table barbers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (trim(name) <> ''),
  phone text, photo_url text,
  active boolean not null default true
);
create table clients (
  id uuid primary key default gen_random_uuid(),
  name text not null check (trim(name) <> ''),
  phone text not null,
  phone_digits text generated always as (regexp_replace(phone, '\D', '', 'g')) stored unique
    check (length(phone_digits) >= 8),
  preferred_barber_id uuid references barbers(id),
  active boolean not null default true
);
create table services (
  id uuid primary key default gen_random_uuid(),
  name text not null check (trim(name) <> ''),
  description text,
  price numeric(10,2) not null check (price >= 0),
  duration_min int not null check (duration_min > 0),
  active boolean not null default true
);
create table products (
  id uuid primary key default gen_random_uuid(),
  description text not null check (trim(description) <> ''),
  code text not null unique,
  price numeric(10,2) not null check (price >= 0),
  stock int not null default 0,
  min_stock int not null default 0 check (min_stock >= 0),
  active boolean not null default true
);

create table appointments (
  id uuid primary key,
  client_id uuid not null references clients(id),
  barber_id uuid not null references barbers(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  status text not null default 'agendado' check (status in
    ('agendado','confirmado','em_atendimento','concluido','cancelado','nao_compareceu')),
  walk_in boolean not null default false,
  total numeric(10,2) not null,
  created_by uuid not null references profiles(id),
  created_at timestamptz not null default now(),
  constraint sem_conflito exclude using gist
    (barber_id with =, tstzrange(starts_at, ends_at) with &&)
    where (status in ('agendado','confirmado','em_atendimento'))
);
create table appointment_items (
  id bigint generated always as identity primary key,
  appointment_id uuid not null references appointments(id) on delete cascade,
  service_id uuid not null references services(id),
  price numeric(10,2) not null check (price >= 0),
  duration_min int not null
);

-- Livro financeiro: só recebe inclusões. Correção = estorno (lançamento negativo).
create table operations (
  id uuid primary key default gen_random_uuid(),
  idem_key uuid not null unique,
  kind text not null check (kind in ('servico','produto')),
  appointment_id uuid references appointments(id),
  reverses_id uuid unique references operations(id),
  reason text,
  barber_id uuid references barbers(id),
  client_id uuid references clients(id),
  total numeric(10,2) not null,
  discount numeric(10,2) not null default 0,
  at timestamptz not null default clock_timestamp(),
  created_by uuid not null references profiles(id)
);
create index on operations (at);
create table operation_items (
  id bigint generated always as identity primary key,
  operation_id uuid not null references operations(id),
  service_id uuid references services(id),
  product_id uuid references products(id),
  name text not null,
  qty int not null,
  amount numeric(10,2) not null,
  check ((service_id is null) <> (product_id is null))
);
create index on operation_items (operation_id);
create table payments (
  id bigint generated always as identity primary key,
  operation_id uuid not null references operations(id),
  method text not null check (method in ('pix','dinheiro','debito','credito','outro')),
  amount numeric(10,2) not null check (amount <> 0)
);
create index on payments (operation_id);
create table stock_movements (
  id bigint generated always as identity primary key,
  product_id uuid not null references products(id),
  delta int not null,
  reason text not null,
  at timestamptz not null default now(),
  user_id uuid
);
create table cash_closings (
  id uuid primary key default gen_random_uuid(),
  idem_key uuid not null unique,
  period_start timestamptz not null,
  period_end timestamptz not null,
  totals jsonb not null,
  closed_by uuid not null references profiles(id),
  closed_by_name text not null,
  closed_at timestamptz not null default now()
);
create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid, action text not null, entity text not null, data jsonb
);

-- ===== Permissões =====
-- Sem perfil ativo, ou com senha inicial não trocada, nada é liberado.
create function has_perm(p text) returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from profiles where id = auth.uid() and active and not must_change_password
    and (is_admin or p = any(permissions)))
$$;
create function is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from profiles where id = auth.uid() and active and not must_change_password and is_admin)
$$;
create function is_member() returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from profiles where id = auth.uid() and active and not must_change_password)
$$;
create function require_perm(p text) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not has_perm(p) then raise exception 'Sem permissão para esta operação'; end if;
end $$;

-- ===== Auditoria e movimentação de estoque =====
create function audit_row() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into audit_log(user_id, action, entity, data) values (auth.uid(), tg_op, tg_table_name,
    case when tg_op = 'UPDATE' then jsonb_build_object('antes', to_jsonb(old), 'depois', to_jsonb(new))
         else to_jsonb(new) end);
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['settings','profiles','barbers','clients','services','products','appointments','operations','cash_closings'] loop
    execute format('create trigger audit after insert or update on %I for each row execute function audit_row()', t);
  end loop;
end $$;

create function track_stock() returns trigger language plpgsql security definer set search_path = public as $$
declare d int := new.stock - case when tg_op = 'UPDATE' then old.stock else 0 end;
begin
  if d <> 0 then
    insert into stock_movements(product_id, delta, reason, user_id)
    values (new.id, d, coalesce(nullif(current_setting('app.stock_reason', true), ''), 'ajuste de cadastro'), auth.uid());
  end if;
  return new;
end $$;
create trigger track_stock after insert or update of stock on products for each row execute function track_stock();

-- ===== Agenda =====
create function save_appointment(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := (p->>'id')::uuid; v_start timestamptz := (p->>'starts_at')::timestamptz;
  v_dur int := 0; v_total numeric := 0; v_old appointments; it jsonb; s services; v_price numeric;
  v_items jsonb := '[]';
begin
  perform require_perm('agenda');
  if coalesce(jsonb_array_length(p->'items'), 0) = 0 then raise exception 'Selecione ao menos um serviço'; end if;
  select * into v_old from appointments where id = v_id for update;
  if v_old.status in ('concluido','cancelado','nao_compareceu') then
    raise exception 'Este agendamento está encerrado e não pode ser alterado';
  end if;
  if not exists(select 1 from barbers where id = (p->>'barber_id')::uuid and active) then raise exception 'Barbeiro inativo'; end if;
  for it in select * from jsonb_array_elements(p->'items') loop
    select * into s from services where id = (it->>'service_id')::uuid;
    if not found then raise exception 'Serviço não encontrado'; end if;
    v_price := coalesce((it->>'price')::numeric, s.price);
    if v_price <> s.price and not has_perm('alterar_valores')
       and not exists(select 1 from appointment_items where appointment_id = v_id and service_id = s.id and price = v_price)
    then raise exception 'Sem permissão para alterar valores'; end if;
    v_dur := v_dur + s.duration_min; v_total := v_total + v_price;
    v_items := v_items || jsonb_build_object('s', s.id, 'p', v_price, 'd', s.duration_min);
  end loop;
  insert into appointments(id, client_id, barber_id, starts_at, ends_at, total, walk_in, status, created_by)
  values (v_id, (p->>'client_id')::uuid, (p->>'barber_id')::uuid, v_start, v_start + make_interval(mins => v_dur), v_total,
    coalesce((p->>'walk_in')::boolean, false),
    case when coalesce((p->>'walk_in')::boolean, false) then 'em_atendimento' else 'agendado' end, auth.uid())
  on conflict (id) do update set client_id = excluded.client_id, barber_id = excluded.barber_id,
    starts_at = excluded.starts_at, ends_at = excluded.ends_at, total = excluded.total;
  delete from appointment_items where appointment_id = v_id;
  insert into appointment_items(appointment_id, service_id, price, duration_min)
    select v_id, (x->>'s')::uuid, (x->>'p')::numeric, (x->>'d')::int from jsonb_array_elements(v_items) x;
  return v_id;
exception when exclusion_violation then
  raise exception 'Conflito: este barbeiro já tem atendimento nesse horário';
end $$;

create function set_status(p jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  perform require_perm('agenda');
  if p->>'status' not in ('agendado','confirmado','em_atendimento','cancelado','nao_compareceu') then
    raise exception 'Status inválido';
  end if;
  update appointments set status = p->>'status' where id = (p->>'id')::uuid and status <> 'concluido';
  if not found then raise exception 'Atendimento concluído só pode ser corrigido por estorno'; end if;
exception when exclusion_violation then
  raise exception 'Conflito: este barbeiro já tem atendimento nesse horário';
end $$;

create function agenda(p jsonb) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform require_perm('agenda');
  return coalesce((select jsonb_agg(to_jsonb(a) || jsonb_build_object('client', c.name, 'phone', c.phone, 'barber', b.name,
      'items', (select jsonb_agg(jsonb_build_object('service_id', i.service_id, 'name', s.name, 'price', i.price,
        'duration_min', i.duration_min) order by i.id) from appointment_items i join services s on s.id = i.service_id
        where i.appointment_id = a.id)) order by a.starts_at)
    from appointments a join clients c on c.id = a.client_id join barbers b on b.id = a.barber_id
    where a.starts_at >= (p->>'from')::timestamptz and a.starts_at < (p->>'to')::timestamptz), '[]');
end $$;

-- ===== Lançamentos financeiros =====
-- Grava itens (com desconto rateado) e pagamentos. Uso interno.
create function post_operation(v_op uuid, v_items jsonb, v_payments jsonb, v_total numeric) returns void
language plpgsql security definer set search_path = public as $$
declare it jsonb; v_gross numeric; v_left numeric := v_total; n int := jsonb_array_length(v_items); i int := 0;
  v_amount numeric; v_paid numeric;
begin
  if v_total < 0 then raise exception 'Total não pode ser negativo'; end if;
  select coalesce(sum((x->>'gross')::numeric), 0) into v_gross from jsonb_array_elements(v_items) x;
  for it in select * from jsonb_array_elements(v_items) loop
    i := i + 1;
    v_amount := case when i = n then v_left when v_gross = 0 then 0
      else round((it->>'gross')::numeric * v_total / v_gross, 2) end;
    v_left := v_left - v_amount;
    insert into operation_items(operation_id, service_id, product_id, name, qty, amount)
    values (v_op, (it->>'service_id')::uuid, (it->>'product_id')::uuid, it->>'name', (it->>'qty')::int, v_amount);
  end loop;
  select coalesce(sum((x->>'amount')::numeric), 0) into v_paid from jsonb_array_elements(v_payments) x;
  if exists(select 1 from jsonb_array_elements(v_payments) x where (x->>'amount')::numeric <= 0) then
    raise exception 'Pagamentos devem ser maiores que zero';
  end if;
  if v_paid <> v_total then raise exception 'A soma dos pagamentos (%) difere do total (%)', v_paid, v_total; end if;
  insert into payments(operation_id, method, amount)
    select v_op, x->>'method', (x->>'amount')::numeric from jsonb_array_elements(v_payments) x;
end $$;

create function finalize_appointment(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare a appointments; v_op uuid; it jsonb; s services; v_price numeric; v_gross numeric := 0;
  v_total numeric; v_items jsonb := '[]'; v_dur int := 0;
begin
  perform require_perm('finalizar');
  select id into v_op from operations where idem_key = (p->>'idem_key')::uuid;
  if found then return v_op; end if;
  select * into a from appointments where id = (p->>'appointment_id')::uuid for update;
  if not found then raise exception 'Agendamento não encontrado'; end if;
  if a.status in ('concluido','cancelado','nao_compareceu') then raise exception 'Este atendimento já foi encerrado'; end if;
  if coalesce(jsonb_array_length(p->'items'), 0) = 0 then raise exception 'Selecione ao menos um serviço'; end if;
  for it in select * from jsonb_array_elements(p->'items') loop
    select * into s from services where id = (it->>'service_id')::uuid;
    if not found then raise exception 'Serviço não encontrado'; end if;
    v_price := coalesce((it->>'price')::numeric, s.price);
    if v_price < 0 then raise exception 'Preço inválido'; end if;
    if v_price <> s.price and not has_perm('alterar_valores')
       and not exists(select 1 from appointment_items where appointment_id = a.id and service_id = s.id and price = v_price)
    then raise exception 'Sem permissão para alterar valores'; end if;
    v_gross := v_gross + v_price; v_dur := v_dur + s.duration_min;
    v_items := v_items || jsonb_build_object('service_id', s.id, 'name', s.name, 'qty', 1, 'gross', v_price, 'duration', s.duration_min);
  end loop;
  v_total := coalesce((p->>'total')::numeric, v_gross);
  if v_total <> v_gross then perform require_perm('alterar_valores'); end if;
  insert into operations(idem_key, kind, appointment_id, barber_id, client_id, total, discount, created_by)
  values ((p->>'idem_key')::uuid, 'servico', a.id, a.barber_id, a.client_id, v_total, v_gross - v_total, auth.uid())
  returning id into v_op;
  perform post_operation(v_op, v_items, p->'payments', v_total);
  delete from appointment_items where appointment_id = a.id;
  insert into appointment_items(appointment_id, service_id, price, duration_min)
    select a.id, (x->>'service_id')::uuid, (x->>'gross')::numeric, (x->>'duration')::int from jsonb_array_elements(v_items) x;
  update appointments set status = 'concluido', total = v_total where id = a.id;
  return v_op;
end $$;

create function sell(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare v_op uuid; it record; pr products; v_gross numeric := 0; v_total numeric; v_items jsonb := '[]';
begin
  perform require_perm('vendas');
  select id into v_op from operations where idem_key = (p->>'idem_key')::uuid;
  if found then return v_op; end if;
  if coalesce(jsonb_array_length(p->'items'), 0) = 0 then raise exception 'Adicione ao menos um produto'; end if;
  perform set_config('app.stock_reason', 'venda', true);
  -- ordem fixa evita travamento entre vendas simultâneas
  for it in select (x->>'product_id')::uuid as pid, sum((x->>'qty')::int)::int as qty
            from jsonb_array_elements(p->'items') x group by 1 order by 1 loop
    if it.qty <= 0 then raise exception 'Quantidade inválida'; end if;
    select * into pr from products where id = it.pid and active for update;
    if not found then raise exception 'Produto não encontrado ou inativo'; end if;
    if pr.stock < it.qty and not (is_admin() and coalesce((p->>'allow_negative')::boolean, false)) then
      raise exception 'Estoque insuficiente de % (disponível: %)', pr.description, pr.stock;
    end if;
    update products set stock = stock - it.qty where id = pr.id;
    v_gross := v_gross + pr.price * it.qty;
    v_items := v_items || jsonb_build_object('product_id', pr.id, 'name', pr.description, 'qty', it.qty, 'gross', pr.price * it.qty);
  end loop;
  v_total := coalesce((p->>'total')::numeric, v_gross);
  if v_total <> v_gross then perform require_perm('alterar_valores'); end if;
  insert into operations(idem_key, kind, barber_id, client_id, total, discount, created_by)
  values ((p->>'idem_key')::uuid, 'produto', (p->>'barber_id')::uuid, (p->>'client_id')::uuid, v_total, v_gross - v_total, auth.uid())
  returning id into v_op;
  perform post_operation(v_op, v_items, p->'payments', v_total);
  return v_op;
end $$;

create function reverse_operation(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare o operations; v_new uuid;
begin
  perform require_perm('estornar');
  if coalesce(trim(p->>'reason'), '') = '' then raise exception 'Informe o motivo do estorno'; end if;
  select * into o from operations where id = (p->>'id')::uuid for update;
  if not found then raise exception 'Lançamento não encontrado'; end if;
  if o.reverses_id is not null then raise exception 'Um estorno não pode ser estornado'; end if;
  if exists(select 1 from operations where reverses_id = o.id) then raise exception 'Lançamento já estornado'; end if;
  insert into operations(idem_key, kind, appointment_id, reverses_id, reason, barber_id, client_id, total, discount, created_by)
  values (gen_random_uuid(), o.kind, o.appointment_id, o.id, p->>'reason', o.barber_id, o.client_id, -o.total, -o.discount, auth.uid())
  returning id into v_new;
  insert into operation_items(operation_id, service_id, product_id, name, qty, amount)
    select v_new, service_id, product_id, name, -qty, -amount from operation_items where operation_id = o.id;
  insert into payments(operation_id, method, amount) select v_new, method, -amount from payments where operation_id = o.id;
  if o.kind = 'produto' then
    perform set_config('app.stock_reason', 'estorno', true);
    update products pr set stock = stock + i.qty
      from (select product_id, sum(qty)::int qty from operation_items where operation_id = o.id group by 1) i
      where pr.id = i.product_id;
  else
    -- reabre o atendimento para ser finalizado corretamente
    begin
      update appointments set status = 'em_atendimento' where id = o.appointment_id;
    exception when exclusion_violation then
      update appointments set status = 'cancelado' where id = o.appointment_id;
    end;
  end if;
  return v_new;
end $$;

-- Lançamentos do período (sem limite de 1000 linhas da API).
create function ledger(v_from timestamptz, v_to timestamptz) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id, 'at', o.at, 'kind', o.kind, 'total', o.total, 'discount', o.discount,
    'reverses_id', o.reverses_id, 'reason', o.reason,
    'reversed', exists(select 1 from operations r where r.reverses_id = o.id),
    'barber_id', o.barber_id, 'barber', b.name, 'client', c.name, 'user', u.name,
    'items', (select jsonb_agg(jsonb_build_object('ref', coalesce(i.service_id, i.product_id), 'name', i.name,
       'qty', i.qty, 'amount', i.amount) order by i.id) from operation_items i where i.operation_id = o.id),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('method', m.method, 'amount', m.amount) order by m.id)
       from payments m where m.operation_id = o.id), '[]')) order by o.at), '[]')
  from operations o left join barbers b on b.id = o.barber_id left join clients c on c.id = o.client_id
    join profiles u on u.id = o.created_by
  where o.at >= v_from and o.at < v_to
$$;

create function report(p jsonb) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (has_perm('relatorios') or has_perm('caixa')) then raise exception 'Sem permissão para esta operação'; end if;
  return ledger((p->>'from')::timestamptz, (p->>'to')::timestamptz);
end $$;

create function client_history(p jsonb) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform require_perm('clientes');
  return coalesce((select jsonb_agg(jsonb_build_object('at', o.at, 'total', o.total,
      'items', (select string_agg(name, ', ') from operation_items where operation_id = o.id)) order by o.at desc)
    from operations o where o.client_id = (p->>'client_id')::uuid), '[]');
end $$;

create function close_cash(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_from timestamptz := (p->>'from')::timestamptz;
  v_to timestamptz := least((p->>'to')::timestamptz, clock_timestamp()); v_totals jsonb;
begin
  perform require_perm('caixa');
  select id into v_id from cash_closings where idem_key = (p->>'idem_key')::uuid;
  if found then return v_id; end if;
  if v_to <= v_from then raise exception 'Período inválido'; end if;
  -- espera vendas em andamento terminarem antes de somar
  lock table operations in share mode;
  v_to := least((p->>'to')::timestamptz, clock_timestamp());
  select jsonb_build_object(
    'total', coalesce(sum(total), 0),
    'servico', coalesce(sum(total) filter (where kind = 'servico'), 0),
    'produto', coalesce(sum(total) filter (where kind = 'produto'), 0),
    'quantidade', count(*),
    'pagamentos', (select coalesce(jsonb_object_agg(method, s), '{}') from (
       select m.method, sum(m.amount) s from payments m join operations o2 on o2.id = m.operation_id
       where o2.at >= v_from and o2.at < v_to group by 1) x))
  into v_totals from operations where at >= v_from and at < v_to;
  insert into cash_closings(idem_key, period_start, period_end, totals, closed_by, closed_by_name)
  values ((p->>'idem_key')::uuid, v_from, v_to, v_totals, auth.uid(), (select name from profiles where id = auth.uid()))
  returning id into v_id;
  return v_id;
end $$;

-- Cria o primeiro administrador. Só pode ser executada pelo SQL Editor.
create function bootstrap_admin(v_email text) returns text language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if exists(select 1 from profiles where is_admin) then return 'Já existe um administrador'; end if;
  select id into v_id from auth.users where lower(email) = lower(v_email);
  if v_id is null then return 'Usuário não encontrado: crie-o antes em Authentication > Users'; end if;
  insert into profiles(id, name, email, is_admin) values (v_id, 'Administrador', v_email, true);
  return 'Administrador criado';
end $$;

-- ===== Privilégios e RLS =====
-- Acesso da API (o que cada um vê de fato é decidido pelas políticas abaixo).
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;
grant execute on all functions in schema public to anon, authenticated, service_role;
revoke execute on function bootstrap_admin(text), post_operation(uuid, jsonb, jsonb, numeric),
  ledger(timestamptz, timestamptz) from public, anon, authenticated;

do $$ declare t text; begin
  foreach t in array array['settings','profiles','barbers','clients','services','products','appointments','appointment_items',
    'operations','operation_items','payments','stock_movements','cash_closings','audit_log'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

create policy ler on settings for select using (true); -- nome e logo aparecem na tela de login
create policy editar on settings for update using (is_admin()) with check (is_admin());
create policy ler on profiles for select using (id = auth.uid() or is_admin());

create policy ler on barbers for select using (is_member());
create policy criar on barbers for insert with check (has_perm('barbeiros'));
create policy editar on barbers for update using (has_perm('barbeiros')) with check (has_perm('barbeiros'));
create policy ler on services for select using (is_member());
create policy criar on services for insert with check (has_perm('servicos'));
create policy editar on services for update using (has_perm('servicos')) with check (has_perm('servicos'));
create policy ler on products for select using (is_member());
create policy criar on products for insert with check (has_perm('produtos'));
create policy editar on products for update using (has_perm('produtos')) with check (has_perm('produtos'));
create policy ler on clients for select using (has_perm('clientes') or has_perm('agenda') or has_perm('vendas'));
create policy criar on clients for insert with check (has_perm('clientes') or has_perm('agenda'));
create policy editar on clients for update using (has_perm('clientes')) with check (has_perm('clientes'));

-- Agenda e financeiro: nenhuma escrita direta; somente pelas funções acima.
create policy ler on appointments for select using (has_perm('agenda'));
create policy ler on appointment_items for select using (has_perm('agenda'));
create policy ler on operations for select using (has_perm('relatorios') or has_perm('caixa'));
create policy ler on operation_items for select using (has_perm('relatorios') or has_perm('caixa'));
create policy ler on payments for select using (has_perm('relatorios') or has_perm('caixa'));
create policy ler on cash_closings for select using (has_perm('caixa'));
create policy ler on stock_movements for select using (has_perm('produtos'));
create policy ler on audit_log for select using (is_admin());

-- ===== Imagens (logotipo e fotos) =====
insert into storage.buckets (id, name, public) values ('imagens', 'imagens', true) on conflict do nothing;
create policy imagens_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'imagens' and (public.is_admin() or public.has_perm('barbeiros')));
