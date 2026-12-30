-- The worker needs only the account IDs marked closed in PocketLens.
-- Keep the rest of the user's private review document inaccessible.
create view public.closed_card_accounts with (security_barrier = true) as
select d.user_id, a.account_id
from public.user_documents d
cross join lateral jsonb_array_elements_text(
  case when jsonb_typeof(d.payload->'closed') = 'array'
       then d.payload->'closed' else '[]'::jsonb end
) as a(account_id)
where d.name = 'review';

revoke all on public.closed_card_accounts from public, anon, authenticated, service_role;
grant select on public.closed_card_accounts to service_role;
