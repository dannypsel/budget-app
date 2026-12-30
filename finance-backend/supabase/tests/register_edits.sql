-- Run against an isolated database with a seeded user. No fixture changes survive.
begin;
select set_config('request.jwt.claim.sub',(select user_id::text from public.accounts limit 1),true);
set local role authenticated;
do $test$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid();
  cat uuid := gen_random_uuid();
  x uuid; y uuid; z uuid;
  ids uuid[];
  lines jsonb;
begin
  insert into public.accounts(id,plaid_account_id,name,type)
    values(a,a::text,'Test Bank','depository'),(b,b::text,'Test Card','credit');
  insert into public.categories(id,name) values(cat,cat::text);
  ids:=public.register_edit('{}',jsonb_build_object('new',jsonb_build_object('account_id',a,'date',current_date,'amount',75,'pending',false),'merchant_name','Payment','tags',jsonb_build_array('First')));
  x:=ids[1];
  insert into public.transactions(plaid_transaction_id,account_id,date,amount) values(b::text,b,current_date,-75) returning id into y;
  perform public.register_edit(array[x,y],'{"tags":["Second"],"notes":"test","reviewed":true,"user_flag":"GREEN"}');
  assert (select count(*)=2 from public.transactions where id in(x,y) and reviewed and notes='test' and user_flag='GREEN');
  assert (select count(*)=2 from public.transaction_tags where transaction_id=x);
  begin
    perform public.register_edit(array[x,gen_random_uuid()],'{"notes":"invalid"}');
    raise exception 'unexpected success' using errcode='23514';
  exception when raise_exception then null;
  end;
  assert (select notes='test' from public.transactions where id=x);
  perform public.register_route(x,b,null);
  assert (select register_destination->>'id'=b::text and transfer_kind='one_sided' from public.transactions where id=x);
  perform public.register_route(x,b,y);
  assert (select count(*)=2 and count(distinct transfer_group_id)=1 from public.transactions where id in(x,y) and exclude_from_totals);
  begin
    perform public.register_edit(array[x],'{"delete":true}');
    raise exception 'unexpected success' using errcode='23514';
  exception when raise_exception then null;
  end;
  perform public.register_route(y,null,null);
  assert (select count(*)=2 from public.transactions where id in(x,y) and transfer_group_id is null and not exclude_from_totals);
  lines:=jsonb_build_array(jsonb_build_object('category_id',cat,'amount',25,'notes','first','tag_names',array['one'],'exclude_from_totals',true),jsonb_build_object('category_id',cat,'amount',50,'exclude_from_reports',true));
  perform public.register_edit(array[x],jsonb_build_object('splits',lines));
  assert (select spent=50 from public.category_spend where category_id=cat);
  begin
    perform public.register_edit(array[x],jsonb_build_object('splits',jsonb_set(lines,'{0,amount}','24')));
    raise exception 'unexpected success' using errcode='23514';
  exception when raise_exception then null;
  end;
  assert (select count(*)=1 from public.transaction_splits where transaction_id=x and amount=25 and tag_names=array['one']);
  z:=auth.uid();
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  begin
    perform public.register_edit(array[x],'{"notes":"wrong user"}');
    raise exception 'unexpected success' using errcode='23514';
  exception when raise_exception then null;
  end;
  perform set_config('request.jwt.claim.sub',z::text,true);
  perform public.register_edit(array[x,y],'{"delete":true}');
  assert not exists(select from public.transactions where id in(x,y));
end $test$;
rollback;
