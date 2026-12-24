\set ON_ERROR_STOP 1
set client_min_messages = notice;
insert into auth.users(id,email) values ('00000000-0000-0000-0000-00000000000a','adm@t.com'),('00000000-0000-0000-0000-00000000000b','func@t.com');
select bootstrap_admin('adm@t.com');
insert into profiles(id,name,email,permissions,must_change_password) values ('00000000-0000-0000-0000-00000000000b','Func','func@t.com','{agenda,finalizar,vendas}',false);

create function t_fail(q text, expect text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm ilike '%'||expect||'%' then raise notice 'OK bloqueado: %', sqlerrm; return; end if;
    raise exception 'erro inesperado: %', sqlerrm;
  end;
  raise exception 'FALHOU: deveria bloquear: %', q;
end $$;
create function t_ok(c boolean, label text) returns void language plpgsql as $$
begin if c is not true then raise exception 'FALHOU: %', label; end if; raise notice 'OK %', label; end $$;

set role authenticated;
-- admin sem trocar a senha inicial não faz nada
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select t_fail($$insert into services(name,price,duration_min) values ('x',1,1)$$, 'row-level');
reset role; update profiles set must_change_password=false where is_admin; set role authenticated;

insert into barbers(id,name) values ('10000000-0000-0000-0000-000000000001','B1');
insert into clients(id,name,phone) values ('20000000-0000-0000-0000-000000000001','C1','(11) 99999-0000');
select t_fail($$insert into clients(name,phone) values ('dup','11999990000')$$, 'duplicate');
insert into services(id,name,price,duration_min) values ('30000000-0000-0000-0000-000000000001','Corte',50,30);
insert into products(id,description,code,price,stock) values ('40000000-0000-0000-0000-000000000001','Pomada','P1',30,2);

select save_appointment('{"id":"50000000-0000-0000-0000-000000000001","client_id":"20000000-0000-0000-0000-000000000001","barber_id":"10000000-0000-0000-0000-000000000001","starts_at":"2030-01-01T10:00Z","items":[{"service_id":"30000000-0000-0000-0000-000000000001"}]}');
select t_fail($$select save_appointment('{"id":"50000000-0000-0000-0000-000000000002","client_id":"20000000-0000-0000-0000-000000000001","barber_id":"10000000-0000-0000-0000-000000000001","starts_at":"2030-01-01T10:15Z","items":[{"service_id":"30000000-0000-0000-0000-000000000001"}]}')$$, 'Conflito');

-- funcionário: permissões limitadas
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000b',false);
select t_fail($$insert into services(name,price,duration_min) values ('x',1,1)$$, 'row-level');
select t_fail($$select report('{"from":"2000-01-01","to":"2100-01-01"}')$$, 'permissão');
select t_fail($$insert into operations(idem_key,kind,total,created_by) values (gen_random_uuid(),'produto',1,auth.uid())$$, 'row-level');
select t_fail($$select bootstrap_admin('func@t.com')$$, 'permission denied');
select t_fail($$select ledger(now(),now())$$, 'permission denied');
select t_fail($$select post_operation(gen_random_uuid(),'[]','[]',0)$$, 'permission denied');
select t_ok((select count(*) from payments)=0 and (select count(*) from audit_log)=0, 'não lê financeiro nem auditoria');
update profiles set is_admin=true; 
select t_ok(not is_admin(), 'não consegue se promover');
select t_fail($$select finalize_appointment('{"idem_key":"60000000-0000-0000-0000-000000000001","appointment_id":"50000000-0000-0000-0000-000000000001","items":[{"service_id":"30000000-0000-0000-0000-000000000001"}],"total":40,"payments":[{"method":"pix","amount":40}]}')$$, 'permissão');
select t_fail($$select finalize_appointment('{"idem_key":"60000000-0000-0000-0000-000000000001","appointment_id":"50000000-0000-0000-0000-000000000001","items":[{"service_id":"30000000-0000-0000-0000-000000000001"}],"payments":[{"method":"pix","amount":20}]}')$$, 'difere');
select finalize_appointment('{"idem_key":"60000000-0000-0000-0000-000000000001","appointment_id":"50000000-0000-0000-0000-000000000001","items":[{"service_id":"30000000-0000-0000-0000-000000000001"}],"payments":[{"method":"pix","amount":20},{"method":"dinheiro","amount":30}]}');
select finalize_appointment('{"idem_key":"60000000-0000-0000-0000-000000000001","appointment_id":"50000000-0000-0000-0000-000000000001"}');
select t_fail($$select finalize_appointment('{"idem_key":"60000000-0000-0000-0000-000000000009","appointment_id":"50000000-0000-0000-0000-000000000001"}')$$, 'encerrado');
select t_fail($$select sell('{"idem_key":"70000000-0000-0000-0000-000000000001","items":[{"product_id":"40000000-0000-0000-0000-000000000001","qty":3}],"allow_negative":true,"payments":[{"method":"pix","amount":90}]}')$$, 'Estoque insuficiente');
select sell('{"idem_key":"70000000-0000-0000-0000-000000000002","items":[{"product_id":"40000000-0000-0000-0000-000000000001","qty":2}],"payments":[{"method":"credito","amount":60}]}');
select sell('{"idem_key":"70000000-0000-0000-0000-000000000002"}');
select t_ok((select stock from products)=0, 'estoque baixado uma única vez');

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select t_ok(jsonb_array_length(report('{"from":"2000-01-01","to":"2100-01-01"}'))=2, 'dois lançamentos, sem duplicidade');
select close_cash(jsonb_build_object('idem_key',gen_random_uuid(),'from','2000-01-01','to','2100-01-01'));
select t_ok((select (totals->>'total')::numeric=110 and (totals->'pagamentos'->>'pix')::numeric=20 and period_end<=now()+interval '1 second' from cash_closings), 'fechamento 110');
select reverse_operation(jsonb_build_object('id',id,'reason','erro')) from operations where kind='produto';
select t_fail($$select reverse_operation(jsonb_build_object('id',id,'reason','de novo')) from operations where kind='produto' and reverses_id is null$$, 'já estornado');
select t_ok((select stock from products)=2 and (select sum(total) from operations)=50, 'estorno devolve estoque e receita');
select t_ok((select (totals->>'total')::numeric from cash_closings)=110, 'fechamento antigo não muda');
select sell('{"idem_key":"70000000-0000-0000-0000-000000000003","items":[{"product_id":"40000000-0000-0000-0000-000000000001","qty":3}],"allow_negative":true,"payments":[{"method":"pix","amount":90}]}');
select t_ok((select stock from products)=-1, 'admin autoriza estoque negativo');
delete from operations; delete from clients;
select t_ok((select count(*) from operations)=4 and (select count(*) from clients)=1, 'ninguém apaga registros');
reset role; update profiles set active=false where not is_admin; set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000b',false);
select t_ok((select count(*) from clients)=0, 'desativado perde o acesso na hora');
set role anon;
select t_ok((select count(*) from clients)=0 and (select count(*) from operations)=0, 'visitante não vê nada');
select t_fail($$select sell('{"idem_key":"70000000-0000-0000-0000-000000000004"}')$$, 'permissão');

-- ===== agendamento online =====
reset role; update services set active=true; update barbers set active=true; set role anon;
select set_config('request.jwt.claim.sub','',false);
create temp table t_req as select jsonb_build_object('id','80000000-0000-0000-0000-000000000001','name','Visitante','phone','(11) 97777-1234',
  'barber_id','10000000-0000-0000-0000-000000000001','service_ids',jsonb_build_array('30000000-0000-0000-0000-000000000001'),
  'date', (select d::date from generate_series(current_date+2, current_date+9, interval '1 day') d where extract(dow from d) between 1 and 6 limit 1), 'time','10:00') r;
select t_ok(free_slots(r) ? '10:00' and not free_slots(r) ? '12:00' and not free_slots(r) ? '18:45', 'horários livres respeitam intervalo e fechamento') from t_req;
select book_online(r) from t_req;
select book_online(r) from t_req;
select t_ok(not free_slots(r) ? '10:00' and free_slots(r) ? '10:30', 'horário reservado some da lista') from t_req;
select t_fail(format('select book_online(%L)', r || '{"id":"80000000-0000-0000-0000-000000000002","phone":"11966665555"}'), 'não está mais livre') from t_req;
select book_online(r || '{"id":"80000000-0000-0000-0000-000000000003","time":"14:00"}') from t_req;
select t_fail(format('select book_online(%L)', r || '{"id":"80000000-0000-0000-0000-000000000004","time":"15:00"}'), 'já tem 2 horários') from t_req;
select t_fail(format('select book_online(%L)', r || '{"phone":"999","id":"80000000-0000-0000-0000-000000000005"}'), 'DDD') from t_req;
select t_ok((select count(*) from appointments)=0 and (select count(*) from clients)=0, 'visitante continua sem ler nada');
reset role;
select t_ok((select count(*) from appointments where online)=2, 'duas reservas, sem duplicar');

-- ===== sem preferência, conta do cliente e cancelamento =====
insert into barbers(id,name) values ('10000000-0000-0000-0000-000000000002','B2');
set role anon;
create temp table t_any as select (r - 'barber_id') || '{"id":"80000000-0000-0000-0000-000000000010","phone":"11955550001","time":"10:00"}' r from t_req;
grant select on t_any to anon;
select t_ok(free_slots(r) ? '10:00', 'sem preferência mostra o horário livre do outro barbeiro') from t_any;
select t_ok(book_online(r)->>'barber' = 'B2', 'escolhe o barbeiro livre') from t_any;
select t_ok(not free_slots(r) ? '10:00', 'some quando todos estão ocupados') from t_any;
create temp table t_s as select client_signup('{"name":"Lia","phone":"(11) 95555-0001","email":"Lia@T.com","password":"1234"}') s;
select t_ok(s->>'token' is not null and s->>'email' = 'lia@t.com', 'cria conta') from t_s;
select t_ok(jsonb_array_length(my_bookings(jsonb_build_object('token', s->>'token'))->'list') = 0, 'saber o celular não dá acesso a horários alheios') from t_s;
select t_fail($$select client_signup('{"name":"X","phone":"11955550002","email":"a@b.co","password":"123"}')$$, 'Informe');
select t_fail($$select * from client_accounts$$, 'permission denied');
select t_fail($$select account_of('x')$$, 'permission denied');
select t_fail($$select barber_slots('{}')$$, 'permission denied');
select t_fail($$select new_session(gen_random_uuid())$$, 'permission denied');
select t_fail($$select reset_client_password('{}')$$, 'permission denied');
select cancel_booking('{"id":"80000000-0000-0000-0000-000000000010"}');
select t_ok(free_slots(r) ? '10:00', 'cancelar libera o horário') from t_any;
select t_fail($$select cancel_booking('{"id":"80000000-0000-0000-0000-000000000010"}')$$, 'não pode mais');
select client_login('{"email":"lia@t.com","password":"0000"}') from generate_series(1,5);
select t_ok(client_login('{"email":"lia@t.com","password":"1234"}')->>'error' like 'Muitas%', 'bloqueia após 5 erros');
reset role;
