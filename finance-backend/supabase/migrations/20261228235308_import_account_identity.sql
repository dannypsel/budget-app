-- Keep source labels separate from account nicknames. A source label can
-- span successive cards. These UUIDs are historical references, not cascading FKs.
alter table public.transactions
  add column import_source_account text,
  add column import_previous_account_id uuid,
  add column import_duplicate_of uuid;

create function public.check_import_destination() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare opened date;
begin
  if new.plaid_transaction_id !~ '^(simplifi-|csv:)' then return new; end if;
  if tg_op = 'UPDATE' and new.account_id is not distinct from old.account_id
     and new.date = old.date then return new; end if;
  select opened_date into opened from public.churn_cards
   where user_id = new.user_id and account_id = new.account_id;
  if new.date < opened then
    raise exception 'Import dated % predates card opening on %. Select another account or split the source by date.', new.date, opened;
  end if;
  if tg_op = 'INSERT' and new.import_source_account is not null and exists (
    select 1 from public.transactions t
    where t.user_id = new.user_id and t.import_source_account = new.import_source_account
      and t.date = new.date and t.amount = new.amount
      and lower(t.description) = lower(new.description)
      and t.import_previous_account_id is not null
  ) then
    raise exception 'This source already has archived history on %. Review the previous import.', new.date;
  end if;
  if tg_op = 'INSERT' and exists (
    select 1 from public.transactions t
    where t.user_id = new.user_id and t.account_id = new.account_id
      and t.date = new.date and t.amount = new.amount and not t.pending
      and t.plaid_transaction_id !~ '^(manual:|csv:|simplifi-)'
  ) then
    raise exception 'Possible bank duplicate on % for %. Review the existing entry before importing.',new.date,new.amount;
  end if;
  return new;
end;
$$;
create trigger check_import_destination
before insert or update of account_id, date on public.transactions
for each row when (new.plaid_transaction_id ~ '^(simplifi-|csv:)')
execute function public.check_import_destination();
