-- Acceptation des CGU et de la politique de confidentialité (28/11/2026).
-- Preuve non falsifiable : l'appli n'écrit pas dans la table ; seule la
-- fonction accepter_cgu insère, avec l'utilisateur, la version courante et
-- l'heure fixés par le serveur. Ni modification ni suppression par les
-- utilisateurs ; la ligne disparaît avec le compte (cascade).
-- Changer de version (nouvelle date) = nouvelle migration qui remplace
-- version_cgu() : tout le monde réaccepte. Les textes de chaque version
-- restent publiés sous /juridique/<version>/.

create table public.cgu_acceptations (
  user_id uuid not null references auth.users(id) on delete cascade,
  version text not null,
  accepte_le timestamptz not null default now(),
  user_agent text,
  primary key (user_id, version)
);

alter table public.cgu_acceptations enable row level security;

create policy cgu_acceptations_lecture on public.cgu_acceptations
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin_general(auth.uid()));

revoke all on public.cgu_acceptations from public, anon, authenticated;
grant select on public.cgu_acceptations to authenticated;

-- Version en vigueur : seule source de vérité.
create function public.version_cgu()
returns text
language sql
immutable
set search_path = public
as $$ select '2026-11-28'::text $$;

create function public.statut_cgu()
returns table (version_courante text, acceptee boolean)
language sql
stable
security definer
set search_path = public
as $$
  select public.version_cgu(),
         exists (
           select 1 from public.cgu_acceptations
           where user_id = auth.uid() and version = public.version_cgu()
         );
$$;

-- _version : la version affichée à l'utilisateur. Si elle n'est plus la
-- version courante, refus (22023) : l'appli recharge les textes.
create function public.accepter_cgu(_version text, _user_agent text default null)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'non authentifié' using errcode = '42501';
  end if;
  if _version is distinct from public.version_cgu() then
    raise exception 'version des CGU périmée' using errcode = '22023';
  end if;
  insert into public.cgu_acceptations (user_id, version, user_agent)
  values (auth.uid(), public.version_cgu(), left(_user_agent, 300))
  on conflict (user_id, version) do nothing;
end;
$$;

revoke all on function public.version_cgu() from public, anon;
revoke all on function public.statut_cgu() from public, anon;
revoke all on function public.accepter_cgu(text, text) from public, anon;
grant execute on function public.version_cgu() to authenticated;
grant execute on function public.statut_cgu() to authenticated;
grant execute on function public.accepter_cgu(text, text) to authenticated;
