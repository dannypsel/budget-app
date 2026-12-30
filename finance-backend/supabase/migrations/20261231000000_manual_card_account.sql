-- A manual card uses the regular register and has no bank connection.
create function public.enable_manual_card(card uuid) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  c public.churn_cards%rowtype;
  destination uuid;
  key text := 'manual:card:' || card::text;
begin
  select * into strict c from public.churn_cards
    where id = card and user_id = auth.uid() for update;
  if c.account_id is not null then
    if exists (select from public.accounts where id = c.account_id and user_id = auth.uid()
               and plaid_account_id = key and plaid_item_id is null and is_active)
      then return c.account_id;
    end if;
    raise exception 'This card already has a linked account. Refresh the card.';
  end if;

  insert into public.accounts (user_id, plaid_account_id, name, type, subtype, mask)
    values (auth.uid(), key, c.card_name, 'credit', 'credit card', nullif(c.last4, ''))
    on conflict (plaid_account_id) do nothing;
  select id into strict destination from public.accounts
    where user_id = auth.uid() and plaid_account_id = key and plaid_item_id is null
      and type = 'credit' and is_active;
  update public.churn_cards set account_id = destination
    where id = card and user_id = auth.uid();
  return destination;
end;
$$;
revoke all on function public.enable_manual_card(uuid) from public, anon;
grant execute on function public.enable_manual_card(uuid) to authenticated;
