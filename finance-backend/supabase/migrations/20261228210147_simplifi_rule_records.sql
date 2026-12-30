-- Keep the original rule and its account label even when a scope cannot yet
-- be resolved. Legacy keyword-only clients see a descriptive, nonmatching
-- label. Only scope-aware clients evaluate match_terms.
alter table public.category_rules
  add column match_terms text,
  add column import_record jsonb,
  add column import_status text not null default 'active'
    check (import_status in ('active','duplicate','conflict','account','retired')),
  add constraint category_rules_scope_required check (
    import_status <> 'active' or import_record->>'account' is null or match_account_id is not null
  );
create unique index category_rules_active_terms on public.category_rules
  (user_id, match_source, lower(trim(coalesce(match_terms,keyword))),
   coalesce(match_account_id,'00000000-0000-0000-0000-000000000000'::uuid))
  where match_source <> 'keyword' and import_status = 'active';
