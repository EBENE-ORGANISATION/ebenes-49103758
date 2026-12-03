begin;

do $$
declare
  cas record;
begin
  for cas in
    select * from (values
      (null::jsonb, true),
      ('null'::jsonb, false),
      ('{}'::jsonb, false),
      ('[]'::jsonb, false),
      ('[{}]'::jsonb, false),
      ('[null]'::jsonb, false),
      ('[{"titre":1,"texte":"b"}]'::jsonb, false),
      ('[{"titre":"a"}]'::jsonb, false),
      ('[{"titre":"a","texte":"b"}]'::jsonb, true),
      (jsonb_build_array(jsonb_build_object('titre', repeat('é', 199) || chr(128512), 'texte', '')), true),
      (jsonb_build_array(jsonb_build_object('titre', repeat('é', 200) || chr(128512), 'texte', '')), false),
      (jsonb_build_array(jsonb_build_object('titre', '', 'texte', repeat('é', 10000))), true),
      (jsonb_build_array(jsonb_build_object('titre', '', 'texte', repeat('é', 10001))), false),
      ((select jsonb_agg(jsonb_build_object('titre', '', 'texte', repeat('é', 9999))) from generate_series(1, 5)), false)
    ) as tests(modele, valide)
  loop
    if public.modele_contrat_valide(cas.modele) is distinct from cas.valide then
      raise exception 'Résultat inattendu pour le modèle %', left(cas.modele::text, 250);
    end if;
  end loop;
end;
$$;

rollback;
