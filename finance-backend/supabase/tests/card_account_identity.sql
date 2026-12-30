-- Run in a migrated test database with a seeded household.
begin;
do $test$
declare
  owner_id uuid;
  feed uuid := gen_random_uuid();
  tracker uuid := gen_random_uuid();
begin
  select user_id into strict owner_id from public.accounts limit 1;
  insert into public.accounts(id,user_id,name,type,mask,plaid_account_id,is_active)
    values(feed,owner_id,'Duplicate product','credit','1007',feed::text,false);
  insert into public.transactions(user_id,account_id,plaid_transaction_id,date,amount,pending)
    select owner_id,feed,prefix || feed::text,date '2025-10-19',1,prefix='hold'
      from unnest(array['simplifi-','manual:','csv:','hold']) prefix;
  insert into public.churn_cards(id,user_id,card_name,opened_date,account_id)
    values(tracker,owner_id,'Second',date '2026-01-07',feed);
  update public.churn_cards set account_id=null where id=tracker;
  insert into public.transactions(user_id,account_id,plaid_transaction_id,date,amount,pending)
    values(owner_id,feed,feed::text,date '2025-10-19',1,false);
  begin
    update public.churn_cards set account_id=feed where id=tracker;
    raise exception 'Accepted pre-opening bank activity';
  exception when raise_exception then
    if sqlerrm not like 'Bank activity%' then raise; end if;
  end;
  update public.churn_cards set opened_date='2025-10-04',account_id=feed where id=tracker;
  begin
    update public.churn_cards set last5='11000' where id=tracker;
    raise exception 'Accepted conflicting digits';
  exception when raise_exception then
    if sqlerrm not like 'Card digits%' then raise; end if;
  end;
  begin
    insert into public.churn_cards(user_id,card_name,account_id)
      values(owner_id,'Duplicate product',feed);
    raise exception 'Accepted duplicate link';
  exception when unique_violation then null;
  end;
end $test$;
select 'passed' as card_link_checks;
rollback;
