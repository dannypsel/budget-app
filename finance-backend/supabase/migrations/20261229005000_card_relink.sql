set local lock_timeout='4s';
alter table public.plaid_items add column link_review_pending boolean not null default false;

-- The pending item cannot be synced until its account choices commit together.
create function public.finish_card_link(owner_id uuid, incoming uuid, matches jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  fresh public.plaid_items%rowtype;
  old_login uuid;
  a public.accounts%rowtype;
  choice record;
begin
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,0));
  select * into strict fresh from public.plaid_items
    where id=incoming and user_id=owner_id and not is_active and link_review_pending for update;
  if exists(select from public.accounts where plaid_item_id=incoming) then
    raise exception 'Login is already in use';
  end if;
  for choice in select * from jsonb_each_text(matches) loop
    select * into strict a from public.accounts
      where user_id=owner_id and id=choice.key::uuid and is_active and type='credit' for update;
    if old_login is not null and old_login<>a.plaid_item_id then
      raise exception 'Cannot combine logins';
    end if;
    old_login := a.plaid_item_id;
    perform 1 from public.plaid_items where id=old_login and user_id=owner_id
      and is_active and institution_id=fresh.institution_id and not is_syncing for update;
    if not found then raise exception 'Login is busy or changed'; end if;
    -- Retain all source rows. The replay below claims individual IDs one-to-one.
    update public.transactions set plaid_transaction_id='relink:'||id::text
      where user_id=owner_id and account_id=a.id
        and plaid_transaction_id !~ '^(manual:|csv:|simplifi-|relink:)';
    update public.accounts set plaid_item_id=incoming,plaid_account_id=choice.value where id=a.id;
  end loop;
  if old_login is not null then
    if exists(select from public.accounts where plaid_item_id=old_login and is_active) then
      raise exception 'Partial login replacement';
    end if;
    update public.plaid_items set is_active=false where id=old_login;
    update public.plaid_items set refresh_interval=(select refresh_interval from public.plaid_items where id=old_login)
      where id=incoming;
  end if;
  update public.plaid_items set is_active=true,link_review_pending=false where id=incoming;
end;
$$;
revoke all on function public.finish_card_link(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.finish_card_link(uuid,uuid,jsonb) to service_role;

create index transactions_relink_candidates on public.transactions(account_id,amount,date)
  where plaid_transaction_id like 'relink:%';
-- Both the normal downloader and the full-history reconciler insert via PostgREST.
-- A retry with an existing provider ID must never claim a second matching purchase.
create function public.claim_relinked_purchase() returns trigger
language plpgsql security invoker set search_path='' as $$
declare original uuid;
begin
  if current_user <> 'service_role' or new.plaid_transaction_id ~ '^(manual:|csv:|simplifi-|relink:)' then
    return new;
  end if;
  if not exists(select from public.transactions t where t.account_id=new.account_id
    and t.amount=new.amount and t.plaid_transaction_id like 'relink:%') then return new; end if;
  if exists(select from public.transactions where plaid_transaction_id=new.plaid_transaction_id) then return new; end if;
  select t.id into original from public.transactions t
  where t.user_id=new.user_id and t.account_id=new.account_id and t.amount=new.amount
    and t.plaid_transaction_id like 'relink:%' and (not new.pending or t.pending)
    and (t.iso_currency_code is null or new.iso_currency_code is null or t.iso_currency_code=new.iso_currency_code)
    and (t.date=new.date or abs(t.effective_date-coalesce(new.authorized_date,new.date))<=3)
    and ((t.description=new.description and t.date=new.date)
      or (length(t.merchant_name)>=4 and lower(t.merchant_name)=lower(new.merchant_name))
      or (length(regexp_replace(lower(t.description),'[^a-z0-9]','','g'))>=4
          and regexp_replace(lower(t.description),'[^a-z0-9]','','g')=
              regexp_replace(lower(new.description),'[^a-z0-9]','','g')))
  order by (t.date=new.date and t.description=new.description) desc nulls last,
    abs(t.effective_date-coalesce(new.authorized_date,new.date)),t.id limit 1 for update;
  if original is null then return new; end if;
  update public.transactions set plaid_transaction_id=new.plaid_transaction_id,pending=new.pending,
    date=new.date,authorized_date=new.authorized_date,
    transfer_reference=case when transfer_reference is not null then
      jsonb_set(transfer_reference,'{day}',to_jsonb(coalesce(new.authorized_date,new.date))) end
    where id=original;
  return null;
end;
$$;
revoke all on function public.claim_relinked_purchase() from public,anon,authenticated;
create trigger claim_relinked_purchase before insert on public.transactions
for each row execute function public.claim_relinked_purchase();
notify pgrst,'reload schema';
