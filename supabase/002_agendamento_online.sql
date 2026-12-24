-- Agendamento online pelo cliente. Rode UMA vez no SQL Editor, depois do schema.sql.
begin;
alter table settings
  add column booking_enabled boolean not null default true,
  add column open_time time not null default '09:00',
  add column close_time time not null default '19:00',
  add column break_start time default '12:00',
  add column break_end time default '13:00',
  add column open_days int[] not null default '{1,2,3,4,5,6}', -- 0 = domingo
  add column slot_minutes int not null default 30 check (slot_minutes between 5 and 120),
  add column timezone text not null default 'America/Sao_Paulo';
alter table appointments alter column created_by drop not null; -- online não tem usuário
alter table appointments add column online boolean not null default false;
alter table appointments add column created_name text; -- nome digitado pelo cliente

-- Somente o que o cliente precisa ver.
create function booking_info(p jsonb default '{}') returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('enabled', s.booking_enabled, 'open_days', s.open_days,
    'today', (now() at time zone s.timezone)::date,
    'barbers', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'photo_url', photo_url) order by name) from barbers where active), '[]'),
    'services', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'price', price, 'duration_min', duration_min) order by name) from services where active), '[]'))
  from settings s where s.id = 1
$$;

create function free_slots(p jsonb) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s settings; v_day date := (p->>'date')::date; v_barber uuid := (p->>'barber_id')::uuid; v_dur int; v_n int; v_today date;
begin
  select * into s from settings where id = 1;
  v_today := (now() at time zone s.timezone)::date;
  select sum(duration_min), count(*) into v_dur, v_n from services
    where active and id in (select jsonb_array_elements_text(p->'service_ids')::uuid);
  if not s.booking_enabled or v_n = 0 or v_n <> jsonb_array_length(p->'service_ids')
     or v_day is null or v_day < v_today or v_day > v_today + 30
     or not extract(dow from v_day)::int = any(s.open_days)
     or not exists(select 1 from barbers where id = v_barber and active) then
    return '[]';
  end if;
  return coalesce((
    select jsonb_agg(to_char(t, 'HH24:MI') order by t)
    from generate_series(v_day + s.open_time, v_day + s.close_time - make_interval(mins => v_dur), make_interval(mins => s.slot_minutes)) t
    where t at time zone s.timezone > now() + interval '15 minutes'
      and not coalesce(s.break_start < s.break_end and t < v_day + s.break_end and t + make_interval(mins => v_dur) > v_day + s.break_start, false)
      and not exists(select 1 from appointments a where a.barber_id = v_barber
        and a.status not in ('cancelado','nao_compareceu')
        and tstzrange(a.starts_at, a.ends_at) && tstzrange(t at time zone s.timezone, (t + make_interval(mins => v_dur)) at time zone s.timezone))
  ), '[]');
end $$;

create function book_online(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare s settings; v_id uuid := (p->>'id')::uuid; v_name text := trim(p->>'name');
  v_digits text := regexp_replace(coalesce(p->>'phone', ''), '\D', '', 'g'); v_client uuid; v_start timestamptz; v_dur int; v_total numeric;
begin
  if exists(select 1 from appointments where id = v_id and online) then return jsonb_build_object('ok', true); end if;
  if length(coalesce(v_name, '')) < 2 or length(v_name) > 60 then raise exception 'Informe o seu nome'; end if;
  if length(v_digits) not in (10, 11) then raise exception 'Informe o celular com DDD'; end if;
  -- uma reserva por vez: impede furar os limites com pedidos simultâneos
  perform pg_advisory_xact_lock(hashtext('book_online'));
  if not (free_slots(p) ? (p->>'time')) then raise exception 'Esse horário não está mais livre. Escolha outro.'; end if;
  if (select count(*) from appointments where online and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Muitos agendamentos agora. Ligue para a barbearia.';
  end if;
  -- cliente já cadastrado é reaproveitado, sem alterar nem revelar os dados dele
  insert into clients(name, phone, preferred_barber_id) values (v_name, v_digits, (p->>'barber_id')::uuid)
    on conflict (phone_digits) do nothing;
  select id into v_client from clients where phone_digits = v_digits;
  if (select count(*) from appointments where client_id = v_client and online and starts_at > now()
      and status in ('agendado','confirmado')) >= 2 then
    raise exception 'Este celular já tem 2 horários marcados. Para mudar, fale com a barbearia.';
  end if;
  select * into s from settings where id = 1;
  select sum(duration_min), sum(price) into v_dur, v_total from services
    where id in (select jsonb_array_elements_text(p->'service_ids')::uuid);
  v_start := ((p->>'date')::date + (p->>'time')::time) at time zone s.timezone;
  insert into appointments(id, client_id, barber_id, starts_at, ends_at, total, online, created_name)
  values (v_id, v_client, (p->>'barber_id')::uuid, v_start, v_start + make_interval(mins => v_dur), v_total, true, v_name);
  insert into appointment_items(appointment_id, service_id, price, duration_min)
    select v_id, id, price, duration_min from services where id in (select jsonb_array_elements_text(p->'service_ids')::uuid);
  return jsonb_build_object('ok', true);
exception when exclusion_violation then
  raise exception 'Esse horário não está mais livre. Escolha outro.';
end $$;

grant execute on function booking_info(jsonb), free_slots(jsonb), book_online(jsonb) to anon, authenticated;
commit;
