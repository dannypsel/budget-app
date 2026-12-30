begin;
set local lock_timeout = '4s';

alter table public.plaid_items
  add column refresh_interval text not null default 'always'
  check (refresh_interval in ('always','daily','weekly','monthly','never'));
grant select(refresh_interval) on public.plaid_items to authenticated;

-- Keep the base table read-only to clients. Only the owner can change this
-- single preference on an active login, without exposing credentials.
create function public.set_bank_refresh_interval(bank_id uuid, cadence text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.plaid_items
     set refresh_interval = cadence
   where id = bank_id and user_id = auth.uid() and is_active;
  if not found then
    raise exception 'Bank connection unavailable';
  end if;
end;
$$;
revoke all on function public.set_bank_refresh_interval(uuid, text) from public, anon;
grant execute on function public.set_bank_refresh_interval(uuid, text) to authenticated;
notify pgrst, 'reload schema';
commit;
