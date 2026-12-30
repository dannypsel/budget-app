-- Private, revisioned state shared across a user's devices.
-- A client inserts revision 1, then updates WHERE revision = <last read>,
-- setting revision = <last read> + 1. Zero rows means refresh before retrying.
create table public.user_documents (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 128),
  payload jsonb not null,
  revision integer not null default 1 check (revision > 0),
  primary key (user_id, name)
);

alter table public.user_documents enable row level security;
revoke all on public.user_documents from public, anon, authenticated;
grant select, insert, update(payload, revision) on public.user_documents to authenticated;

create policy read_own on public.user_documents for select to authenticated
  using ((select auth.uid()) = user_id);
create policy create_own on public.user_documents for insert to authenticated
  with check ((select auth.uid()) = user_id and revision = 1);
create policy edit_own on public.user_documents for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create function public.check_user_document_revision()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if new.revision is distinct from old.revision + 1 then
    raise exception 'Expected the next document revision' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.check_user_document_revision() from public, anon, authenticated;
create trigger user_document_revision before update on public.user_documents
  for each row execute function public.check_user_document_revision();
