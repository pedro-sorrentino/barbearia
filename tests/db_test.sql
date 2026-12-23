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
