-- Display aliases do not rename bank accounts or affect reconciliation.
alter table public.accounts add column transfer_alias text
  check (length(trim(transfer_alias)) between 1 and 200);

-- An external statement can identify the other account before its transaction
-- arrives. This is provenance, never a second ledger entry or an account FK.
-- The client validates group, signed amount and date before displaying it.
alter table public.transactions add column transfer_reference jsonb
  check (transfer_reference is null or (
    jsonb_typeof(transfer_reference) = 'object'
    and transfer_reference ?& array['group_id','amount','day','source','account','peer_day']
    and transfer_reference->>'source' = 'Simplifi'
    and jsonb_typeof(transfer_reference->'account') in ('string','null')
  ));
