-- Each register operation is a single transaction under the caller's RLS policies.
alter table public.transaction_splits
  add column if not exists notes text,
  add column if not exists tag_names text[] not null default '{}',
  add column if not exists exclude_from_totals boolean not null default false,
  add column if not exists exclude_from_reports boolean not null default false;

alter table public.transactions add column if not exists register_destination jsonb;

create or replace function public.register_edit(ids uuid[], patch jsonb)
returns uuid[] language plpgsql security invoker set search_path = '' as $$
declare
  me uuid := auth.uid();
  entry public.transactions;
  item jsonb;
  label text;
  tid uuid;
  new_id uuid;
  n integer;
begin
  if me is null or patch is null then raise exception 'Sign in to edit transactions'; end if;
  if patch ? 'new' then
    item := patch->'new';
    if coalesce(cardinality(ids),0) <> 0 or not exists(select from public.accounts where id=(item->>'account_id')::uuid and user_id=me and is_active)
      or nullif(trim(patch->>'merchant_name'),'') is null or (item->>'amount')::numeric=0 then
      raise exception 'Choose an active account, payee and amount';
    end if;
    insert into public.transactions(plaid_transaction_id,account_id,date,amount,description,pending)
      values ('manual:'||gen_random_uuid(),(item->>'account_id')::uuid,(item->>'date')::date,(item->>'amount')::numeric,patch->>'merchant_name',(item->>'pending')::boolean)
      returning id into new_id;
    ids:=array[new_id];
  end if;
  perform 1 from public.transactions where user_id=me and id=any(ids) order by id for update;
  get diagnostics n=row_count;
  if n=0 or n<>cardinality(ids) then raise exception 'Selection changed. Refresh and try again.'; end if;
  if patch ? 'splits' and n<>1 then raise exception 'Edit one split at a time'; end if;
  if patch->>'category_id' is not null and not exists (select from public.categories where id=(patch->>'category_id')::uuid and user_id=me and is_active)
    then raise exception 'Choose an active category'; end if;
  if patch ? 'merchant_name' and coalesce(trim(patch->>'merchant_name'),'')='' then raise exception 'Enter a payee'; end if;
  if patch ?| array['category_id','splits','delete','exclude_from_totals','exclude_from_reports']
     and exists(select from public.transactions where id=any(ids) and transfer_group_id is not null)
    then raise exception 'Unlink the transfer first to protect both sides.'; end if;
  if patch ? 'delete' then
    if patch->>'delete' is distinct from 'true' or exists(select from public.transaction_attachments where transaction_id=any(ids))
      then raise exception 'Remove attached files before deleting.'; end if;
    delete from public.transactions where user_id=me and id=any(ids);
    return ids;
  end if;
  if patch ? 'category_id' and not patch ? 'splits' and exists(select from public.transaction_splits where transaction_id=any(ids))
    then raise exception 'Use the split editor to change split categories.'; end if;
  if patch ? 'category_id' and patch->>'category_id' is null and exists(select from public.transactions where id=any(ids) and is_reimbursement)
    then raise exception 'Choose a category for the reimbursement.'; end if;
  update public.transactions set
    merchant_name=coalesce(trim(patch->>'merchant_name'),merchant_name),
    authorized_date=coalesce((patch->>'effective_date')::date,authorized_date),
    notes=case when patch ? 'notes' then nullif(patch->>'notes','') else notes end,
    user_flag=case when patch ? 'user_flag' then patch->>'user_flag' else user_flag end,
    user_flag_note=case when patch ? 'user_flag' and patch->>'user_flag' is null then null else user_flag_note end,
    category_id=case when patch ? 'category_id' then (patch->>'category_id')::uuid else category_id end,
    reviewed=coalesce((patch->>'reviewed')::boolean,reviewed),
    exclude_from_totals=hidden or coalesce((patch->>'exclude_from_totals')::boolean,exclude_from_totals),
    exclude_from_reports=hidden or coalesce((patch->>'exclude_from_reports')::boolean,exclude_from_reports),
    updated_at=now()
    where user_id=me and id=any(ids);
  if patch ? 'tags' then
    if patch->>'tag_mode'='replace' then delete from public.transaction_tags where user_id=me and transaction_id=any(ids); end if;
    for label in select distinct trim(value) from jsonb_array_elements_text(patch->'tags') where trim(value)<>'' loop
      select id into tid from public.tags where user_id=me and lower(name)=lower(label) limit 1;
      if not found then
        insert into public.tags(name) values(label) on conflict(user_id,name) do update set name=excluded.name returning id into tid;
      end if;
      insert into public.transaction_tags(transaction_id,tag_id) select unnest(ids),tid on conflict do nothing;
    end loop;
  end if;
  if patch ? 'splits' then
    select * into entry from public.transactions where id=ids[1];
    if jsonb_typeof(patch->'splits')<>'array' or jsonb_array_length(patch->'splits')=1 then raise exception 'Use at least two splits'; end if;
    delete from public.transaction_splits where transaction_id=entry.id;
    for item in select value from jsonb_array_elements(patch->'splits') loop
      if not exists(select from public.categories where id=(item->>'category_id')::uuid and user_id=me)
        or (item->>'amount')::numeric=0 or round((item->>'amount')::numeric,2)<>(item->>'amount')::numeric then raise exception 'Check split categories and amounts'; end if;
      insert into public.transaction_splits(transaction_id,category_id,amount,notes,tag_names,exclude_from_totals,exclude_from_reports)
      values(entry.id,(item->>'category_id')::uuid,(item->>'amount')::numeric,item->>'notes',array(select jsonb_array_elements_text(item->'tag_names')),
        coalesce((item->>'exclude_from_totals')::boolean,false),coalesce((item->>'exclude_from_reports')::boolean,false));
    end loop;
    if jsonb_array_length(patch->'splits')>0 and (select sum(amount) from public.transaction_splits where transaction_id=entry.id)<>entry.amount
      then raise exception 'Splits must add up to the transaction amount'; end if;
  end if;
  return ids;
end $$;
revoke all on function public.register_edit(uuid[],jsonb) from public,anon;
grant execute on function public.register_edit(uuid[],jsonb) to authenticated;
-- An unmatched destination is an annotation, never a fabricated bank transaction.
create or replace function public.register_route(source_id uuid, destination_id uuid, peer_id uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare
  me uuid:=auth.uid();
  a public.transactions;
  b public.transactions;
  dest public.accounts;
  gid uuid := gen_random_uuid();
begin
  perform 1 from public.transactions where user_id=me and id in(source_id,peer_id) order by id for update;
  select * into strict a from public.transactions where user_id=me and id=source_id;
  if destination_id is null then
    if a.transfer_group_id is null then raise exception 'Transfer already unlinked'; end if;
    update public.transactions set transfer_group_id=null, transfer_kind=null, transfer_opt_out=true, register_destination=null,
      exclude_from_totals=hidden
      where user_id=me and transfer_group_id=a.transfer_group_id;
    return;
  end if;
  select * into strict dest from public.accounts where user_id=me and id=destination_id and is_active;
  if a.account_id is null or dest.id=a.account_id or exists(select from public.transactions t where t.id in(source_id,peer_id) and
    (t.hidden or t.pending_retired or t.is_reimbursement or (t.transfer_group_id is not null and t.transfer_kind is distinct from 'one_sided')
     or exists(select from public.transaction_splits s where s.transaction_id=t.id))) then
    raise exception 'Choose a different account and eligible unsplit transactions. Unlink existing pairs first.';
  end if;
  if peer_id is not null then
    select * into strict b from public.transactions where user_id=me and id=peer_id;
    if b.account_id is distinct from dest.id or b.amount<>-a.amount or abs(a.effective_date-b.effective_date)>5
      or coalesce(a.iso_currency_code,'USD')<>coalesce(b.iso_currency_code,'USD')
      or (b.register_destination is not null and b.register_destination->>'id'<>a.account_id::text) then
      raise exception 'The matching transaction changed. Review the payment again.';
    end if;
  end if;
  update public.transactions set transfer_group_id=gid,transfer_kind=case when peer_id is null then 'one_sided' else 'manual' end,
    transfer_opt_out=false,exclude_from_totals=true,
    register_destination=case when peer_id is null then jsonb_build_object('id',dest.id,'name',coalesce(dest.transfer_alias,dest.name)) end
    where user_id=me and id in(source_id,peer_id);
end $$;
revoke all on function public.register_route(uuid,uuid,uuid) from public,anon;
grant execute on function public.register_route(uuid,uuid,uuid) to authenticated;

create or replace view public.category_spend with (security_invoker=true) as
select t.user_id, date_trunc('month',t.effective_date::timestamptz)::date as month,
 coalesce(s.category_id,t.category_id) category_id,sum(coalesce(s.amount,t.amount)) spent
from public.transactions t left join public.transaction_splits s on t.id=s.transaction_id
where not t.exclude_from_totals and not coalesce(s.exclude_from_totals,false) and not t.pending_retired
  and coalesce(s.category_id,t.category_id) is not null
  and ((not t.is_reimbursement and coalesce(s.amount,t.amount)>0) or (t.is_reimbursement and coalesce(s.amount,t.amount)<0))
group by 1,2,3;
notify pgrst,'reload schema';
