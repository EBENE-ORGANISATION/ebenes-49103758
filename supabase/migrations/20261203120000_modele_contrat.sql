create function public.modele_contrat_valide(m jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    case
      when m is null then true
      when jsonb_typeof(m) = 'array' then
        jsonb_array_length(m) between 1 and 40
        and octet_length(m::text) <= 100000
        and not exists (
          select 1
          from jsonb_array_elements(m) as a(article)
          where not coalesce(
            jsonb_typeof(article) = 'object'
            and jsonb_typeof(article -> 'titre') = 'string'
            and jsonb_typeof(article -> 'texte') = 'string'
            and char_length(article ->> 'titre') <= 200
            and char_length(article ->> 'texte') <= 10000,
            false
          )
        )
      else false
    end,
    false
  );
$$;

revoke all on function public.modele_contrat_valide(jsonb) from public;
grant execute on function public.modele_contrat_valide(jsonb) to authenticated, service_role;

alter table public.societe_config
  add column modele_contrat jsonb
  constraint modele_contrat_forme check (public.modele_contrat_valide(modele_contrat));
