-- Optional constraints for migrated categorization rules. Deleting a linked
-- account must never turn its rules into unrestricted household-wide rules.
alter table public.category_rules
  add column if not exists match_source text not null default 'keyword'
    check (match_source in ('keyword', 'statement', 'payee')),
  add column if not exists match_account_id uuid references public.accounts(id) on delete cascade;
create unique index if not exists category_rules_import_identity
  on public.category_rules (user_id, match_source, lower(trim(keyword)),
    coalesce(match_account_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where match_source <> 'keyword';
