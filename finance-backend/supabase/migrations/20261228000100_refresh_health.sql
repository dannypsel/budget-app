begin;
set local lock_timeout = '4s';

-- Closed set only. Never surface raw provider errors or credentials to clients.
alter table public.plaid_items add column sync_issue text
  check (sync_issue in ('reconnect','retry','preparing','missing_account'));
grant select(sync_issue) on public.plaid_items to authenticated;

create table public.refresh_leases (
  user_id uuid primary key references auth.users(id) on delete cascade,
  owner uuid,
  available_at timestamptz not null default 'epoch',
  schedule_after timestamptz not null default 'epoch'
);
alter table public.refresh_leases enable row level security;
revoke all on public.refresh_leases from public, anon, authenticated;
grant select, insert, update on public.refresh_leases to service_role;
notify pgrst, 'reload schema';
commit;
