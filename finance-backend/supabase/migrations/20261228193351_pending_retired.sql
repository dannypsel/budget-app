-- Apply before releasing the sync worker and web client. A hidden charge can
-- still be an active authorization. Do not infer retirement from legacy flags.
begin;
set local lock_timeout = '4s';
alter table public.transactions
  add column if not exists pending_retired boolean not null default false;
comment on column public.transactions.pending_retired is
  'Retained for review after an ambiguous posting. Exclude from active holds.';
notify pgrst, 'reload schema';
commit;
