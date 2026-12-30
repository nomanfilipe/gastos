-- Gastos da família: banco e regras de acesso
-- Rode este arquivo inteiro no SQL Editor do projeto na Supabase, uma única vez.
-- Nenhum dado real fica neste arquivo.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------

create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  created_at timestamptz not null default now()
);

create table if not exists public.members (
  family_id uuid not null references public.families(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  display_name text not null default '' check (char_length(display_name) <= 40),
  created_at timestamptz not null default now(),
  primary key (family_id, user_id)
);
-- cada pessoa participa de uma família só
create unique index if not exists members_one_family on public.members(user_id);

create table if not exists public.invites (
  family_id uuid not null references public.families(id) on delete cascade,
  email text not null check (email = lower(email) and email like '%@%'),
  invited_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (family_id, email)
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  kind text not null default 'd' check (kind in ('d', 'r')),
  budget numeric(12,2) not null default 0 check (budget >= 0),
  sort int not null default 0,
  unique (family_id, name)
);

create table if not exists public.cards (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 40),
  -- só os 4 últimos dígitos, nunca o número inteiro
  last4 text not null check (last4 ~ '^[0-9]{4}$'),
  closing_day int not null check (closing_day between 1 and 31),
  due_day int not null check (due_day between 1 and 31)
);

create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  destination text not null check (char_length(destination) between 1 and 80),
  start_date date not null,
  end_date date not null,
  budget numeric(12,2) not null default 0 check (budget >= 0),
  notes text not null default '',
  check (end_date >= start_date)
);

create table if not exists public.trip_bookings (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  kind text not null default 'outro' check (kind in ('voo', 'hospedagem', 'carro', 'passeio', 'outro')),
  description text not null check (char_length(description) between 1 and 120),
  code text not null default '',
  amount numeric(12,2) not null default 0 check (amount >= 0)
);

create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  date date not null,
  description text not null check (char_length(description) between 1 and 120),
  amount numeric(12,2) not null check (amount > 0),
  kind text not null check (kind in ('d', 'r')),
  category_id uuid references public.categories(id) on delete set null,
  payment text not null default 'Pix',
  card_id uuid references public.cards(id) on delete set null,
  trip_id uuid references public.trips(id) on delete set null,
  installment_no int check (installment_no >= 1),
  installments int check (installments >= 1),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists transactions_family_date on public.transactions(family_id, date);

create table if not exists public.bills (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  amount numeric(12,2) not null check (amount > 0),
  due_date date not null,
  category_id uuid references public.categories(id) on delete set null,
  recurring boolean not null default false,
  paid_at timestamptz,
  transaction_id uuid references public.transactions(id) on delete set null
);
create index if not exists bills_family_due on public.bills(family_id, due_date);

-- ---------------------------------------------------------------
-- Funções de apoio às regras
-- ---------------------------------------------------------------

create or replace function public.is_member(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where family_id = fid and user_id = auth.uid());
$$;

create or replace function public.is_admin(fid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where family_id = fid and user_id = auth.uid() and role = 'admin');
$$;

-- Cria a família no primeiro acesso de quem ainda não participa de nenhuma.
create or replace function public.create_family(p_name text, p_display_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  fid uuid;
begin
  if auth.uid() is null then
    raise exception 'É preciso entrar primeiro';
  end if;
  if exists (select 1 from public.members where user_id = auth.uid()) then
    raise exception 'Você já participa de uma família';
  end if;
  insert into public.families(name) values (trim(p_name)) returning id into fid;
  insert into public.members(family_id, user_id, role, display_name)
    values (fid, auth.uid(), 'admin', left(trim(coalesce(p_display_name, '')), 40));
  insert into public.categories(family_id, name, kind, sort) values
    (fid, 'Moradia', 'd', 1), (fid, 'Mercado', 'd', 2), (fid, 'Criança', 'd', 3),
    (fid, 'Transporte', 'd', 4), (fid, 'Saúde', 'd', 5), (fid, 'Lazer', 'd', 6),
    (fid, 'Assinaturas', 'd', 7), (fid, 'Viagens', 'd', 8), (fid, 'Outros', 'd', 9),
    (fid, 'Salário', 'r', 20), (fid, 'Extras', 'r', 21);
  return fid;
end;
$$;

-- Entra na família para a qual o e-mail confirmado de quem está logado foi convidado.
create or replace function public.accept_invites(p_display_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  em text;
  fid uuid;
begin
  if auth.uid() is null then
    return null;
  end if;
  select family_id into fid from public.members where user_id = auth.uid();
  if fid is not null then
    return fid;
  end if;
  select lower(email) into em from auth.users
    where id = auth.uid() and email_confirmed_at is not null;
  if em is null then
    return null;
  end if;
  select family_id into fid from public.invites where email = em order by created_at limit 1;
  if fid is null then
    return null;
  end if;
  insert into public.members(family_id, user_id, role, display_name)
    values (fid, auth.uid(), 'member', left(trim(coalesce(p_display_name, '')), 40));
  delete from public.invites where email = em;
  return fid;
end;
$$;

revoke all on function public.is_member(uuid) from public, anon;
revoke all on function public.is_admin(uuid) from public, anon;
revoke all on function public.create_family(text, text) from public, anon;
revoke all on function public.accept_invites(text) from public, anon;
grant execute on function public.is_member(uuid) to authenticated;
grant execute on function public.is_admin(uuid) to authenticated;
grant execute on function public.create_family(text, text) to authenticated;
grant execute on function public.accept_invites(text) to authenticated;

-- ---------------------------------------------------------------
-- Regras de acesso por linha (RLS)
-- ---------------------------------------------------------------

alter table public.families enable row level security;
alter table public.members enable row level security;
alter table public.invites enable row level security;
alter table public.categories enable row level security;
alter table public.cards enable row level security;
alter table public.trips enable row level security;
alter table public.trip_bookings enable row level security;
alter table public.transactions enable row level security;
alter table public.bills enable row level security;

-- Visitante sem login não lê nem grava nada.
revoke all on all tables in schema public from anon;

-- Projetos novos da Supabase não dão acesso automático da API às tabelas.
-- Sem isto, quem está logado recebe "permission denied" (as regras abaixo continuam valendo).
grant usage on schema public to authenticated;
grant select, update on public.families to authenticated;
grant select, delete on public.members to authenticated;
grant select, insert, update, delete on public.invites to authenticated;
grant select, insert, update, delete on public.categories, public.cards, public.trips, public.trip_bookings, public.transactions, public.bills to authenticated;

-- families: membros leem; só o admin renomeia. Criação só pela função create_family.
drop policy if exists families_select on public.families;
create policy families_select on public.families for select to authenticated using (public.is_member(id));
drop policy if exists families_update on public.families;
create policy families_update on public.families for update to authenticated
  using (public.is_admin(id)) with check (public.is_admin(id));

-- members: membros veem a família; cada um muda só o próprio nome; admin remove os outros.
drop policy if exists members_select on public.members;
create policy members_select on public.members for select to authenticated using (public.is_member(family_id));
drop policy if exists members_update on public.members;
create policy members_update on public.members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists members_delete on public.members;
create policy members_delete on public.members for delete to authenticated
  using (public.is_admin(family_id) and user_id <> auth.uid());
revoke insert, update on public.members from authenticated;
grant update (display_name) on public.members to authenticated;

-- invites: só o admin vê, cria e apaga convites.
drop policy if exists invites_admin on public.invites;
create policy invites_admin on public.invites for all to authenticated
  using (public.is_admin(family_id)) with check (public.is_admin(family_id));

-- Demais tabelas: tudo liberado para membros da família, nada para os outros.
do $$
declare t text;
begin
  foreach t in array array['categories', 'cards', 'trips', 'trip_bookings', 'transactions', 'bills'] loop
    execute format('drop policy if exists %I on public.%I', t || '_family', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.is_member(family_id)) with check (public.is_member(family_id))',
      t || '_family', t);
  end loop;
end $$;

-- ---------------------------------------------------------------
-- Opcional, depois que os dois ligarem o 2º fator no site:
-- exige o código do app autenticador para ler qualquer dado.
-- Rode só quando os dois já tiverem o 2º fator ligado.
-- ---------------------------------------------------------------
-- create or replace function public.is_member(fid uuid)
-- returns boolean language sql stable security definer set search_path = public as $$
--   select (auth.jwt() ->> 'aal') = 'aal2'
--      and exists (select 1 from public.members where family_id = fid and user_id = auth.uid());
-- $$;
