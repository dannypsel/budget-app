begin;
-- An empty positions array means Plaid confirmed zero holdings. NULL means no
-- successful snapshot. Preserve prior values on provider errors.
create table public.investment_holdings_snapshots (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  checked_at timestamptz not null,
  captured_at timestamptz,
  status text not null check (status in ('ok','unsupported','permission','unavailable')),
  prior_positions jsonb,
  positions jsonb check (jsonb_typeof(positions) = 'array'),
  check ((positions is null) = (captured_at is null)),
  check (status <> 'ok' or captured_at is not null)
);
create index holdings_by_user on public.investment_holdings_snapshots(user_id);
alter table public.investment_holdings_snapshots enable row level security;
revoke all on public.investment_holdings_snapshots from public, anon, authenticated;
grant select on public.investment_holdings_snapshots to authenticated;
grant select, insert, update, delete on public.investment_holdings_snapshots to service_role;
create policy read_own_holdings on public.investment_holdings_snapshots
for select to authenticated using (
  user_id = (select auth.uid()) and exists (
    select 1 from public.accounts a where a.id = account_id
      and a.user_id = (select auth.uid()) and a.type = 'investment' and a.is_active
  )
);
-- Keep the latest snapshot before today's first successful refresh. Refuse
-- owner changes even for service upserts, to avoid exposing prior positions.
create function public.keep_prior_holdings() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.user_id <> old.user_id then raise exception 'Holdings owner mismatch'; end if;
  if new.status = 'ok' and new.captured_at::date > old.captured_at::date then
    new.prior_positions := old.positions;
  end if;
  return new;
end;
$$;
revoke all on function public.keep_prior_holdings() from public, anon, authenticated;
create trigger keep_prior_holdings before update on public.investment_holdings_snapshots
for each row execute function public.keep_prior_holdings();
notify pgrst, 'reload schema';
commit;
