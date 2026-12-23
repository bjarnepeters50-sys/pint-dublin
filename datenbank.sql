-- Datenbank für die Pint-Rangliste.
-- In Supabase unter "SQL Editor" einfügen und ausführen. Mehrmals ausführen schadet nicht.
-- Diese Datei ist öffentlich: hier nie Passwörter, Schlüssel oder den Einladungscode eintragen.

-- ---------- Einladungscode ----------
-- Das Schema "private" ist über die Schnittstelle nicht erreichbar.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table if not exists private.invite (code text not null);
alter table private.invite enable row level security;
revoke all on private.invite from public, anon, authenticated;
-- der Code entsteht beim ersten Ausführen zufällig
insert into private.invite (code)
select upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
where not exists (select 1 from private.invite);

-- ---------- Mitglieder ----------
-- Nur was Freunde sehen dürfen. Besuche, Notizen und Orte bleiben auf dem Handy.
create table if not exists public.members (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 2 and 20 and name !~ '[[:space:][:cntrl:]<>&"'']'),
  photo text not null default '' check (char_length(photo) <= 300000 and photo ~ '^(data:image/jpeg;base64,[A-Za-z0-9+/]+=*)?$'),
  pints integer not null default 0 check (pints between 0 and 50000),
  pubs integer not null default 0 check (pubs between 0 and 1000)
);

-- ---------- Wer darf was ----------
create or replace function private.is_member() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.members where id = (select auth.uid())) $$;
revoke all on function private.is_member() from public, anon;
grant execute on function private.is_member() to authenticated;

alter table public.members enable row level security;
revoke all on public.members from public, anon, authenticated;
grant select on public.members to authenticated;
grant update (name, photo, pints, pubs) on public.members to authenticated;

-- lesen: nur wer selbst in der Gruppe ist
drop policy if exists "Mitglieder sehen die Gruppe" on public.members;
create policy "Mitglieder sehen die Gruppe" on public.members
  for select to authenticated using ((select private.is_member()));

-- ändern: nur die eigene Zeile
drop policy if exists "Jeder ändert nur sich selbst" on public.members;
create policy "Jeder ändert nur sich selbst" on public.members
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- ---------- Beitreten und verlassen ----------
-- Einfügen geht nur hierüber, also nur mit dem richtigen Code.
create or replace function public.join_friends(p_code text, p_name text, p_photo text, p_pints integer, p_pubs integer)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  if not exists (select 1 from private.invite where code = upper(trim(p_code))) then
    raise exception 'wrong code';
  end if;
  if (select count(*) from public.members where id <> auth.uid()) >= 50 then
    raise exception 'group full';
  end if;
  insert into public.members (id, name, photo, pints, pubs)
  values (auth.uid(), p_name, p_photo, p_pints, p_pubs)
  on conflict (id) do update
    set name = excluded.name, photo = excluded.photo, pints = excluded.pints, pubs = excluded.pubs;
end $$;
revoke all on function public.join_friends(text, text, text, integer, integer) from public, anon;
grant execute on function public.join_friends(text, text, text, integer, integer) to authenticated;

-- löscht das eigene Konto, die Zeile in "members" verschwindet dadurch mit
create or replace function public.leave_friends()
returns void language sql security definer set search_path = ''
as $$ delete from auth.users where id = (select auth.uid()) $$;
revoke all on function public.leave_friends() from public, anon;
grant execute on function public.leave_friends() to authenticated;

-- Hilfsfunktion von Supabase, die niemand von außen aufrufen muss
do $$ begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke all on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;

-- Sind alle Freunde drin, löscht diese Zeile den Code, dann kommt niemand Neues mehr rein:
--   delete from private.invite;
-- Danach diese Datei nicht noch mal ausführen, sonst entsteht ein neuer Code.

-- Das ist der Code für deine Freunde:
select code as einladungscode from private.invite;
