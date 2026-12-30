-- Handle the reverse of check_import_destination: the bank arrives AFTER the import.
-- Both nightly reconciliation and /sync release the same Plaid item lock.
create schema if not exists history_recovery;
revoke all on schema history_recovery from public, anon, authenticated;
grant usage on schema history_recovery to service_role;

create table history_recovery.archived_imports(
  source_id uuid primary key, bank_id uuid not null unique,
  owner_id uuid not null references auth.users(id) on delete cascade, source_account jsonb not null,
  source_row jsonb not null, bank_before jsonb not null,
  archived_at timestamptz not null default now()
);
create index archived_imports_owner_idx on history_recovery.archived_imports(owner_id);
alter table history_recovery.archived_imports enable row level security;
revoke all on history_recovery.archived_imports from public, anon, authenticated;
grant select,insert on history_recovery.archived_imports to service_role;

-- The sync role must not read user documents. Return only a reference check
-- for detached imports belonging to the named owner.
create function history_recovery.has_references(p_owner uuid, source_account uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select from public.accounts a join public.user_documents d on d.user_id=a.user_id
    where a.user_id=p_owner and a.id=source_account and not a.is_active
      and a.plaid_account_id like 'manual-simplifi-%' and a.plaid_item_id is null
      and (strpos(d.payload::text,a.id::text)>0 or exists(
        select from public.transactions t where t.account_id=a.id and t.user_id=a.user_id
          and strpos(d.payload::text,t.id::text)>0))
  )
$$;
revoke all on function history_recovery.has_references(uuid,uuid) from public,anon,authenticated;
grant execute on function history_recovery.has_references(uuid,uuid) to service_role;

create function history_recovery.consolidate(p_owner uuid, item uuid)
returns integer language plpgsql security invoker set search_path='' as $$
declare
  pair record;
  saved integer;
  removed integer;
  total integer := 0;
begin
  if not exists (select from public.plaid_items where id=item and user_id=p_owner and is_active) then
    return 0;
  end if;
  -- Serialize competing bank logins for a household. A busy sync retries next time.
  if not pg_try_advisory_xact_lock(hashtextextended(p_owner::text,0)) then return 0; end if;

  for pair in
    with candidates as (
      select h.id hid,b.id bid,b.plaid_item_id login
      from public.accounts h join public.accounts b on b.user_id=h.user_id and b.type=h.type
      join public.plaid_items p on p.id=b.plaid_item_id and p.user_id=b.user_id and p.is_active
      where h.user_id=p_owner and not h.is_active and h.plaid_item_id is null
        and h.plaid_account_id like 'manual-simplifi-%' and h.type='credit' and b.is_active
        and (h.mask is null or h.mask=b.mask)
        and (h.subtype is null or b.subtype=h.subtype)
        -- Require an independently shared product word. Ignore household names,
        -- generic descriptors and network names.
        and exists (
          select from regexp_split_to_table(lower(h.name),'[^a-z0-9]+') w
          where length(w)>=4 and w not in ('sara','sarah','daniel','card','business','visa',
            'mastercard','rewards','credit','historical','american','express','bank','cash')
            and w=any(regexp_split_to_array(lower(coalesce(b.official_name,b.name)),'[^a-z0-9]+'))
        )
    ), history as (
      select t.*,count(*) over(partition by t.account_id) n
      from public.transactions t where t.user_id=p_owner and t.account_id in(select hid from candidates where login=item)
        and t.plaid_transaction_id like 'simplifi-%' and not t.hidden and not t.pending
        and t.import_duplicate_of is null and t.import_previous_account_id is null
    ), edges as (
      select c.*,h.n,h.id source,b.id bank,h.amount,h.date,
        regexp_replace(lower(coalesce(h.merchant_name,h.description,'')),'[^a-z0-9]','','g') hm,
        regexp_replace(lower(coalesce(b.merchant_name,b.description,'')),'[^a-z0-9]','','g') bm,
        regexp_replace(lower(coalesce(b.description,'')),'[^a-z0-9]','','g') bd,
        count(*) over(partition by h.id,b.account_id) hc,
        count(*) over(partition by b.id,h.account_id) bc
      from candidates c join history h on h.account_id=c.hid
      join public.transactions b on b.account_id=c.bid and b.user_id=h.user_id
        and b.amount=h.amount and h.amount<>0
        and (abs(b.date-h.date)<=3 or abs(b.effective_date-h.date)<=3)
        and coalesce(b.iso_currency_code,'USD')=coalesce(h.iso_currency_code,'USD')
        and not b.pending and not b.hidden and not b.pending_retired
        and b.plaid_transaction_id !~ '^(manual:|csv:|simplifi-|relink:)'
        and not exists(select from history_recovery.archived_imports r where r.bank_id=b.id)
    ), votes as (
      select hid,bid,login,n,count(*) hits,
        count(*) filter(where (hm=bm and length(hm)>=4)
          or (length(hm)>=6 and (strpos(bd,hm)>0 or strpos(bm,hm)>0))
          or (length(bm)>=6 and strpos(hm,bm)>0)) exact,
        count(distinct hm) filter(where amount>0 and hm=bm and length(hm)>=4
          and hm !~ 'payment|autopay|interest|membershipfee|transfer|adjustment|credit') merchants,
        count(distinct date) days,
        array_agg(source order by source) sources,array_agg(bank order by source) banks
      from edges where hc=1 and bc=1 group by hid,bid,login,n
    ), plausible as (
      select *,count(*) over(partition by hid) destinations,
               count(*) over(partition by bid) origins
      from votes where hits*10>=4*n and hits>=3
    )
    -- Avoid guessing which individual purchases to merge on partial downloads.
    -- Wait for a complete one-to-one history and strong independent merchant evidence.
    select * from plausible where login=item and destinations=1 and origins=1
      and hits=n and (n>=10 or exact=n) and exact*10>=7*n and merchants>=5 and days>=3
  loop
    perform 1 from public.accounts where user_id=p_owner and id in(pair.hid,pair.bid) order by id for update;
    perform 1 from public.transactions where user_id=p_owner and (id=any(pair.sources) or id=any(pair.banks)) order by id for update;
    if history_recovery.has_references(p_owner,pair.hid)
       or not exists(select from public.accounts where user_id=p_owner and id=pair.hid and not is_active and plaid_item_id is null)
       or not exists(select from public.accounts where user_id=p_owner and id=pair.bid and is_active and plaid_item_id=item)
       or exists(select from public.churn_cards where account_id=pair.hid)
       or exists(select from public.category_rules where match_account_id=pair.hid)
       or exists(select from public.account_balance_history where account_id=pair.hid)
       or exists(select from public.investment_holdings_snapshots where account_id=pair.hid)
       or exists(select from public.churn_credits where detected_transaction_id=any(pair.sources))
       or exists(select from public.transaction_tags where transaction_id=any(pair.sources))
       or exists(select from public.transaction_splits where transaction_id=any(pair.sources) or transaction_id=any(pair.banks))
       or exists(select from public.transactions where import_duplicate_of=any(pair.sources))
    then continue; end if;

    -- Keep the bank UUID, posting data and linked references. Only retire plain
    -- import copies. Any protected edit or incompatible transfer blocks the batch.
    begin
    insert into history_recovery.archived_imports(source_id,bank_id,owner_id,source_account,source_row,bank_before)
    select h.id,b.id,h.user_id,to_jsonb(a),to_jsonb(h),to_jsonb(b)
    from unnest(pair.sources,pair.banks) z(sid,bid)
    join public.transactions h on h.id=z.sid
    join public.transactions b on b.id=z.bid
    join public.accounts a on a.id=h.account_id
    where h.user_id=p_owner and b.user_id=p_owner and h.account_id=pair.hid and b.account_id=pair.bid
      and h.plaid_transaction_id like 'simplifi-%' and not h.pending and not h.pending_retired
      and coalesce(b.iso_currency_code,'USD')=coalesce(h.iso_currency_code,'USD')
      and h.amount=b.amount and not h.hidden and not b.hidden and not b.pending
      and (abs(b.date-h.date)<=3 or abs(b.effective_date-h.date)<=3)
      and (h.notes is null or h.notes in ('','Simplifi import'))
      and h.user_flag is null and h.user_flag_note is null and h.need_want is null and h.spend_pattern is null
      and not h.transfer_opt_out and not h.is_reimbursement
      and ((h.transfer_group_id is null and not h.exclude_from_totals) or
           (h.transfer_kind='one_sided' and b.transfer_group_id is not null
             and h.transfer_reference->>'account'=b.transfer_reference->>'account'
             and not exists(select from public.transactions t where t.transfer_group_id=h.transfer_group_id and t.id<>h.id)))
    ;
    get diagnostics saved=row_count;
    if saved<>pair.hits then raise sqlstate 'PL001'; end if;
    update public.transactions b set reviewed=b.reviewed or h.reviewed,
      category_id=case when not b.reviewed and b.transfer_group_id is null
        and (b.category_id is null or (h.reviewed and b.ai_source is not null))
        then coalesce(h.category_id,b.category_id) else b.category_id end,
      exclude_from_reports=b.exclude_from_reports or h.exclude_from_reports
    from unnest(pair.sources,pair.banks) z(sid,bid)
      join public.transactions h on h.id=z.sid
    where b.id=z.bid and b.user_id=p_owner;
    delete from public.transactions where user_id=p_owner and id=any(pair.sources) and account_id=pair.hid;
    get diagnostics removed=row_count;
    if removed<>saved then raise exception 'Historical count changed'; end if;
    delete from public.accounts a where a.id=pair.hid and a.user_id=p_owner and not a.is_active
      and a.plaid_item_id is null and not exists(select from public.transactions where account_id=a.id);
    total:=total+removed;
    exception when sqlstate 'PL001' then
      -- Roll back this account only if protected edits were found.
      continue;
    end;
  end loop;
  return total;
end;
$$;
revoke all on function history_recovery.consolidate(uuid,uuid) from public,anon,authenticated;
grant execute on function history_recovery.consolidate(uuid,uuid) to service_role;

create function history_recovery.after_bank_sync() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if current_user='service_role' and new.is_active then
    begin
      perform history_recovery.consolidate(new.user_id,new.id);
    exception when others then
      -- Never strand a sync lock on an archive conflict.
      raise warning 'Historical import reconciliation skipped for item % (SQLSTATE %)', new.id,sqlstate;
    end;
  end if;
  return new;
end;
$$;
revoke all on function history_recovery.after_bank_sync() from public,anon,authenticated;
create trigger reconcile_historical_imports after update of is_syncing on public.plaid_items
for each row when (old.is_syncing and not new.is_syncing)
execute function history_recovery.after_bank_sync();
