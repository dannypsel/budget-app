-- Additive compatibility repair for databases predating the transaction extras
-- and using the older notifications payload/read_at shape.
begin;
set local lock_timeout='4s';
alter table public.transactions add column if not exists original_description text,add column if not exists user_flag text,add column if not exists user_flag_note text;
alter table public.categories add column if not exists exclude_from_reports boolean not null default false;
alter table public.notifications add column if not exists data jsonb not null default '{}'::jsonb, add column if not exists is_read boolean not null default false;
create unique index if not exists notifications_user_dedup_full on public.notifications(user_id,dedup_key);
notify pgrst, 'reload schema';
commit;
