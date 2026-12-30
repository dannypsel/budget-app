-- The sync worker owns monitoring state. Receipt status stays on churn_bonuses.
create table public.bonus_monitors (
  bonus_id uuid primary key references public.churn_bonuses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  start_date date not null, end_date date not null, target_cents bigint not null,
  spend_cents bigint not null, at_risk boolean not null, episode integer not null,
  refunds jsonb not null, late_ids jsonb not null,
  updated_at timestamptz not null
);
alter table public.bonus_monitors enable row level security;
revoke all on public.bonus_monitors from public, anon, authenticated;
grant select on public.bonus_monitors to authenticated;
grant select, insert, update, delete on public.bonus_monitors to service_role;
create policy read_own on public.bonus_monitors for select to authenticated using (user_id=(select auth.uid()));
create index bonus_monitors_user on public.bonus_monitors(user_id);

create table public.bonus_push_subscriptions (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null check (length(endpoint) between 20 and 2048),
  keys jsonb not null check (keys ?& array['p256dh','auth'] and length(keys::text)<1024),
  primary key(user_id,endpoint)
);
alter table public.bonus_push_subscriptions enable row level security;
revoke all on public.bonus_push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.bonus_push_subscriptions to authenticated;
grant select, delete on public.bonus_push_subscriptions to service_role;
create policy manage_own on public.bonus_push_subscriptions for all to authenticated
using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));

-- Older installations created notifications with a closed set of types.
do $$ begin
if exists (select 1 from pg_constraint where conrelid='public.notifications'::regclass and conname='notifications_type_check') then
  alter table public.notifications drop constraint notifications_type_check;
  alter table public.notifications add constraint notifications_type_check
    check(type in ('credit_expiry','bonus_deadline','annual_fee','cancel_by','bonus_refund'));
end if;
end $$;
notify pgrst, 'reload schema';
