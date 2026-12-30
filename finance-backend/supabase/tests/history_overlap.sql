-- Run against a seeded database. Everything, including the mock login, rolls back.
begin;
set local role service_role;
do $test$
declare
  u uuid;
  login uuid := gen_random_uuid();
  h uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  product text := 'Fixture'||replace(login::text,'-','');
begin
  select user_id into strict u from public.accounts limit 1;
  insert into public.plaid_items(id,user_id,plaid_item_id,access_token,is_active,is_syncing)
    values(login,u,login::text,'fixture',true,true);
  insert into public.accounts(id,user_id,name,type,plaid_account_id,plaid_item_id,is_active)
    values(h,u,product||' historical','credit','manual-simplifi-'||h,null,false),
          (b,u,product,'credit',b::text,login,true);
  insert into public.transactions(user_id,account_id,plaid_transaction_id,date,amount,merchant_name,pending,reviewed)
    select u,h,'simplifi-'||h||i,date '2026-01-01'+i,i,'Store '||i,false,i=1
    from generate_series(1,6) i;
  insert into public.transactions(user_id,account_id,plaid_transaction_id,date,amount,merchant_name,pending)
    select u,b,b::text||i,date '2026-01-02'+i,i,'Store '||i,false
    from generate_series(1,7) i where i<>6;
  if history_recovery.consolidate(u,login)<>0 then raise exception 'partial history'; end if;
  insert into public.transactions(user_id,account_id,plaid_transaction_id,date,amount,merchant_name,pending)
    values(u,b,b::text||6,date '2026-01-08',6,'Store 6',false);
  update public.transactions set notes='edited' where account_id=h and amount=1;
  if history_recovery.consolidate(u,login)<>0 then raise exception 'protected edit'; end if;
  update public.transactions set notes=null where account_id=h;
  for k in 1..2 loop
    update public.plaid_items set is_syncing=true where id=login;
    update public.plaid_items set is_syncing=false where id=login;
    if (select count(*) from history_recovery.archived_imports where source_account->>'id'=h::text)<>6
       or exists(select from public.accounts where id=h)
       or (select count(*) from public.transactions where account_id=b)<>7
       or not exists(select from public.transactions where account_id=b and amount=1 and reviewed)
    then raise exception 'sync or replay failed'; end if;
  end loop;
end $test$;
select 'passed' as history_checks;
rollback;
