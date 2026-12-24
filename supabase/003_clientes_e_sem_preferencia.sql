-- Login do cliente, cancelamento e "Sem preferência". Rode UMA vez, depois do 002.
begin;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table client_accounts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id),
  name text not null, phone text not null,
  email text not null unique,
  password_hash text not null,
  failed int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now()
);
create table client_sessions (
  token_hash text primary key,
  account_id uuid not null references client_accounts(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '90 days'
);
-- ninguém lê estas tabelas pela API: só as funções abaixo
alter table client_accounts enable row level security;
alter table client_sessions enable row level security;
revoke all on client_accounts, client_sessions from anon, authenticated;
alter table appointments add column account_id uuid references client_accounts(id);
alter table appointments add column canceled_by_client boolean not null default false;

create function account_of(p_token text) returns uuid language sql stable security definer set search_path = public, extensions as $$
  select account_id from client_sessions where token_hash = encode(digest(p_token, 'sha256'), 'hex') and expires_at > now()
$$;

create function new_session(v_account uuid) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_token text := encode(gen_random_bytes(32), 'hex');
begin
  delete from client_sessions where expires_at < now();
  insert into client_sessions(token_hash, account_id) values (encode(digest(v_token, 'sha256'), 'hex'), v_account);
  return (select jsonb_build_object('token', v_token, 'name', name, 'phone', phone, 'email', email) from client_accounts where id = v_account);
end $$;

create function client_signup(p jsonb) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_name text := trim(p->>'name'); v_email text := lower(trim(p->>'email')); v_pass text := p->>'password';
  v_digits text := regexp_replace(coalesce(p->>'phone', ''), '\D', '', 'g'); v_client uuid; v_id uuid;
begin
  if length(coalesce(v_name, '')) < 2 or length(v_name) > 60 then raise exception 'Informe o seu nome'; end if;
  if length(v_digits) not in (10, 11) then raise exception 'Informe o celular com DDD'; end if;
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 100 then raise exception 'Informe um e-mail válido'; end if;
  if length(coalesce(v_pass, '')) < 4 or length(v_pass) > 40 then raise exception 'A senha precisa ter de 4 a 40 caracteres'; end if;
  perform pg_advisory_xact_lock(hashtext('client_signup'));
  if (select count(*) from client_accounts where created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Muitos cadastros agora. Tente mais tarde.';
  end if;
  if exists(select 1 from client_accounts where email = v_email) then raise exception 'Este e-mail já tem conta. Use "Entrar".'; end if;
  insert into clients(name, phone) values (v_name, v_digits) on conflict (phone_digits) do nothing;
  select id into v_client from clients where phone_digits = v_digits;
  insert into client_accounts(client_id, name, phone, email, password_hash)
    values (v_client, v_name, v_digits, v_email, crypt(v_pass, gen_salt('bf', 10))) returning id into v_id;
  -- horários marcados sem conta neste aparelho passam para a conta
  update appointments set account_id = v_id where online and account_id is null
    and id in (select jsonb_array_elements_text(coalesce(p->'ids', '[]'))::uuid);
  return new_session(v_id);
end $$;

-- erros voltam como resposta (e não exceção) para a contagem de tentativas ficar gravada
create function client_login(p jsonb) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare a client_accounts;
begin
  select * into a from client_accounts where email = lower(trim(p->>'email')) for update;
  if not found then return jsonb_build_object('error', 'E-mail ou senha incorretos'); end if;
  if a.locked_until > now() then return jsonb_build_object('error', 'Muitas tentativas. Aguarde ou fale com a barbearia.'); end if;
  if a.password_hash <> crypt(coalesce(p->>'password', ''), a.password_hash) then
    update client_accounts set failed = failed + 1, locked_until = case
      when failed + 1 >= 15 then now() + interval '24 hours'
      when (failed + 1) % 5 = 0 then now() + interval '15 minutes' end where id = a.id;
    return jsonb_build_object('error', 'E-mail ou senha incorretos');
  end if;
  update client_accounts set failed = 0, locked_until = null where id = a.id;
  return new_session(a.id);
end $$;

create function client_logout(p jsonb) returns void language sql security definer set search_path = public, extensions as $$
  delete from client_sessions where token_hash = encode(digest(p->>'token', 'sha256'), 'hex')
$$;

-- A equipe redefine a senha de quem esqueceu.
create function reset_client_password(p jsonb) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_emails jsonb;
begin
  perform require_perm('clientes');
  if length(coalesce(p->>'password', '')) < 4 then raise exception 'A senha precisa ter pelo menos 4 caracteres'; end if;
  with u as (update client_accounts set password_hash = crypt(p->>'password', gen_salt('bf', 10)), failed = 0, locked_until = null
    where client_id = (p->>'client_id')::uuid returning id, email),
  d as (delete from client_sessions where account_id in (select id from u))
  select jsonb_agg(email) into v_emails from u;
  if v_emails is null then raise exception 'Este cliente não criou conta'; end if;
  return v_emails;
end $$;

-- Com conta: os horários da conta. Sem conta: os códigos guardados no aparelho.
create function my_bookings(p jsonb) returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare v_acc uuid := account_of(p->>'token'); v_tz text;
begin
  select timezone into v_tz from settings where id = 1;
  return jsonb_build_object('logged', v_acc is not null, 'list', coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'date', to_char(a.starts_at at time zone v_tz, 'YYYY-MM-DD'),
      'time', to_char(a.starts_at at time zone v_tz, 'HH24:MI'), 'barber', b.name, 'total', a.total,
      'services', (select string_agg(s.name, ', ') from appointment_items i join services s on s.id = i.service_id where i.appointment_id = a.id))
      order by a.starts_at)
    from appointments a join barbers b on b.id = a.barber_id
    where a.online and a.status in ('agendado','confirmado') and a.starts_at > now()
      and (a.account_id = v_acc or a.id in (select jsonb_array_elements_text(coalesce(p->'ids', '[]'))::uuid))), '[]'));
end $$;

-- O código do agendamento é secreto: só quem marcou (aparelho ou conta) o conhece.
create function cancel_booking(p jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  update appointments set status = 'cancelado', canceled_by_client = true
    where id = (p->>'id')::uuid and online and status in ('agendado','confirmado') and starts_at > now();
  if not found then raise exception 'Este horário não pode mais ser cancelado por aqui. Fale com a barbearia.'; end if;
end $$;

-- "Sem preferência": junta os horários de todos os barbeiros ativos.
alter function free_slots(jsonb) rename to barber_slots;
create function free_slots(p jsonb) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(p->>'barber_id', '') <> '' then return barber_slots(p); end if;
  return coalesce((select jsonb_agg(t order by t) from (
    select distinct jsonb_array_elements_text(barber_slots(p || jsonb_build_object('barber_id', id))) t from barbers where active) x), '[]');
end $$;

create or replace function book_online(p jsonb) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s settings; v_id uuid := (p->>'id')::uuid; v_name text := trim(p->>'name');
  v_digits text := regexp_replace(coalesce(p->>'phone', ''), '\D', '', 'g'); v_client uuid; v_start timestamptz; v_dur int; v_total numeric;
  v_barber uuid; v_acc uuid; v_barber_name text;
begin
  select b.name into v_barber_name from appointments a join barbers b on b.id = a.barber_id where a.id = v_id and a.online;
  if found then return jsonb_build_object('ok', true, 'barber', v_barber_name); end if;
  if p->>'token' is not null then
    v_acc := account_of(p->>'token');
    if v_acc is null then raise exception 'Sua sessão expirou. Entre novamente.'; end if;
    select client_id, name, phone into v_client, v_name, v_digits from client_accounts where id = v_acc;
  end if;
  if length(coalesce(v_name, '')) < 2 or length(v_name) > 60 then raise exception 'Informe o seu nome'; end if;
  if length(v_digits) not in (10, 11) then raise exception 'Informe o celular com DDD'; end if;
  perform pg_advisory_xact_lock(hashtext('book_online'));
  select * into s from settings where id = 1;
  -- sem preferência: o barbeiro livre com menos horários marcados no dia
  select b.id, b.name into v_barber, v_barber_name from barbers b
    where b.active and (coalesce(p->>'barber_id', '') = '' or b.id = (p->>'barber_id')::uuid)
      and barber_slots(p || jsonb_build_object('barber_id', b.id)) ? (p->>'time')
    order by (select count(*) from appointments a where a.barber_id = b.id and a.status <> 'cancelado'
      and (a.starts_at at time zone s.timezone)::date = (p->>'date')::date), b.name
    limit 1;
  if v_barber is null then raise exception 'Esse horário não está mais livre. Escolha outro.'; end if;
  if (select count(*) from appointments where online and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Muitos agendamentos agora. Ligue para a barbearia.';
  end if;
  if v_client is null then
    insert into clients(name, phone, preferred_barber_id) values (v_name, v_digits, nullif(p->>'barber_id', '')::uuid)
      on conflict (phone_digits) do nothing;
    select id into v_client from clients where phone_digits = v_digits;
  end if;
  if (select count(*) from appointments where client_id = v_client and online and starts_at > now()
      and status in ('agendado','confirmado')) >= 2 then
    raise exception 'Este celular já tem 2 horários marcados. Cancele um deles ou fale com a barbearia.';
  end if;
  select sum(duration_min), sum(price) into v_dur, v_total from services
    where id in (select jsonb_array_elements_text(p->'service_ids')::uuid);
  v_start := ((p->>'date')::date + (p->>'time')::time) at time zone s.timezone;
  insert into appointments(id, client_id, barber_id, starts_at, ends_at, total, online, created_name, account_id)
  values (v_id, v_client, v_barber, v_start, v_start + make_interval(mins => v_dur), v_total, true, v_name, v_acc);
  insert into appointment_items(appointment_id, service_id, price, duration_min)
    select v_id, id, price, duration_min from services where id in (select jsonb_array_elements_text(p->'service_ids')::uuid);
  return jsonb_build_object('ok', true, 'barber', v_barber_name);
exception when exclusion_violation then
  raise exception 'Esse horário não está mais livre. Escolha outro.';
end $$;

create or replace function booking_info(p jsonb default '{}') returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('enabled', s.booking_enabled, 'accounts', true, 'open_days', s.open_days,
    'today', (now() at time zone s.timezone)::date,
    'barbers', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'photo_url', photo_url) order by name) from barbers where active), '[]'),
    'services', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'price', price, 'duration_min', duration_min) order by name) from services where active), '[]'))
  from settings s where s.id = 1
$$;

revoke execute on function account_of(text), new_session(uuid), barber_slots(jsonb) from public, anon, authenticated;
grant execute on function client_signup(jsonb), client_login(jsonb), client_logout(jsonb), my_bookings(jsonb),
  cancel_booking(jsonb), free_slots(jsonb) to anon, authenticated;
revoke execute on function reset_client_password(jsonb) from public, anon;
grant execute on function reset_client_password(jsonb) to authenticated;
commit;
