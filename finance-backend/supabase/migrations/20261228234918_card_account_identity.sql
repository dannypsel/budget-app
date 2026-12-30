-- A tracker measures the entire account's spend. Sharing one feed double-counts it.
create unique index churn_cards_one_tracker_per_account
  on public.churn_cards (user_id, account_id) where account_id is not null;

create function public.check_card_account_link() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  bank_mask text;
  first_posted date;
begin
  if new.account_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.account_id is not distinct from old.account_id
     and new.user_id = old.user_id and new.opened_date is not distinct from old.opened_date
     and new.last4 is not distinct from old.last4 and new.last5 is not distinct from old.last5
  then return new; end if;

  select mask into bank_mask from public.accounts
   where id = new.account_id and user_id = new.user_id;
  if not found then
    raise exception 'Choose an account belonging to this household.';
  end if;
  if bank_mask ~ '^[0-9]{4}$' and
     (nullif(new.last4,'') <> bank_mask or right(nullif(new.last5,''),4) <> bank_mask)
  then
    raise exception 'Card digits disagree with the selected bank account.';
  end if;

  -- Only posted bank activity is evidence. Backfills can predate the card.
  if new.opened_date is not null then
    select min(date) into first_posted from public.transactions
      where user_id = new.user_id and account_id = new.account_id
        and not pending and date < new.opened_date
        and plaid_transaction_id !~ '^(manual:|csv:|simplifi-)';
    if first_posted is not null then
      raise exception 'Bank activity on % predates this card. Check the account and opening date.', first_posted;
    end if;
  end if;
  return new;
end;
$$;

create trigger validate_card_account_link
before insert or update of account_id, user_id, opened_date, last4, last5 on public.churn_cards
for each row execute function public.check_card_account_link();
