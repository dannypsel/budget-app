-- Save the card, optional manual register and one bonus as a single transaction.
create or replace function public.save_card_setup(
  target uuid, expected_account uuid, fields jsonb, manual boolean, offer jsonb
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  c public.churn_cards := jsonb_populate_record(null::public.churn_cards, fields);
  b public.churn_bonuses := jsonb_populate_record(null::public.churn_bonuses, offer);
  owner_id uuid := auth.uid();
  prior uuid;
begin
  if owner_id is null or nullif(trim(c.card_name),'') is null then
    raise exception 'Enter a card name.';
  end if;
  if target is not null then
    select account_id into strict prior from public.churn_cards
      where id = target and user_id = owner_id for update;
    if prior is distinct from expected_account then
      raise exception 'The account link changed. Reopen the card.';
    end if;
  end if;
  if manual and (c.account_id is not null or prior is not null) then
    raise exception 'Unlink the existing account before enabling manual tracking.';
  end if;
  if target is null then
    insert into public.churn_cards
      (user_id,card_name,issuer,last4,last5,owner_name,opened_date,annual_fee,annual_fee_date,cancel_by_date,notes,account_id)
      values (owner_id,c.card_name,c.issuer,c.last4,c.last5,c.owner_name,c.opened_date,c.annual_fee,c.annual_fee_date,c.cancel_by_date,c.notes,c.account_id)
      returning id into target;
  else
    update public.churn_cards set card_name=c.card_name, issuer=c.issuer, last4=c.last4,
      last5=c.last5, owner_name=c.owner_name, opened_date=c.opened_date, annual_fee=c.annual_fee,
      annual_fee_date=c.annual_fee_date, cancel_by_date=c.cancel_by_date, notes=c.notes, account_id=c.account_id
      where id=target and user_id=owner_id;
  end if;
  if manual then perform public.enable_manual_card(target); end if;
  if offer is not null then
    if coalesce(b.spend_required,0)<=0 or b.spend_by_date is null
       or coalesce(b.spend_start_date,c.opened_date) is null
       or b.spend_by_date < coalesce(b.spend_start_date,c.opened_date) then
      raise exception 'Check the bonus amount and dates.';
    end if;
    if b.id is null then
      insert into public.churn_bonuses
        (user_id,card_id,description,spend_required,spend_start_date,spend_by_date,bonus_value,status)
        values (owner_id,target,'Signup bonus',b.spend_required,b.spend_start_date,b.spend_by_date,b.bonus_value,'in_progress');
    else
      update public.churn_bonuses set spend_required=b.spend_required,spend_start_date=b.spend_start_date,
        spend_by_date=b.spend_by_date,bonus_value=b.bonus_value
        where user_id=owner_id and card_id=target and id=b.id and status='in_progress';
      if not found then raise exception 'The bonus changed. Reopen the card.'; end if;
    end if;
  end if;
  return target;
end;
$$;
revoke all on function public.save_card_setup(uuid,uuid,jsonb,boolean,jsonb) from public,anon;
grant execute on function public.save_card_setup(uuid,uuid,jsonb,boolean,jsonb) to authenticated;
notify pgrst, 'reload schema';
