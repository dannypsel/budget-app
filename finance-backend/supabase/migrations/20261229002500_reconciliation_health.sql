set local lock_timeout = '4s';
alter table public.plaid_items add column reconciliation_issue text
  check (reconciliation_issue in ('empty_snapshot','large_difference','unknown_account','interrupted','failed','no_accounts'));
grant select(reconciliation_issue) on public.plaid_items to authenticated;
notify pgrst, 'reload schema';
