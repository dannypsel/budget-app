begin;
do $test$
declare
  u uuid;
  feed uuid := gen_random_uuid();
  token text := feed::text;
begin
  select user_id into strict u from public.accounts limit 1;
  insert into public.accounts(id,user_id,name,type,mask,plaid_account_id)
    values(feed,u,'Import fixture','credit','1007',token);
  insert into public.churn_cards(user_id,card_name,opened_date,account_id)
    values(u,'Second',date '2026-01-07',feed);
  insert into public.transactions(user_id,account_id,plaid_transaction_id,date,amount,pending)
    values(u,feed,token,date '2026-01-14',1,false);
  begin
    insert into public.transactions(user_id,account_id,plaid_transaction_id,date,amount)
      values(u,feed,'simplifi-'||token,date '2025-12-01',1);
    raise exception 'Accepted pre-opening import';
  exception when raise_exception then
    if sqlerrm not like 'Import dated%' then raise; end if;
  end;
  begin
    insert into public.transactions(user_id,account_id,plaid_transaction_id,date,amount)
      values(u,feed,'csv:'||token,date '2026-01-14',1);
    raise exception 'Accepted possible duplicate';
  exception when raise_exception then
    if sqlerrm not like 'Possible bank duplicate%' then raise; end if;
  end;
  insert into public.transactions(user_id,account_id,plaid_transaction_id,date,amount)
    values(u,feed,'csv:'||token,date '2026-01-14',-1);
end $test$;
select 'passed' as import_checks;
rollback;
