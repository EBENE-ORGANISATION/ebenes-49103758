BEGIN;
-- debut test
-- Test de la migration 20261128120000_acceptation_cgu.sql.
-- Tourne sur la production dans une transaction annulée ; rien ne reste en base.
-- Le bloc se termine toujours par une exception qui affiche le résultat
-- (« OK » ou la liste des échecs) et annule tout.
-- Fixtures : U1 utilisateur simple, U2 autre utilisateur, AG admin_general.
DO $$
DECLARE
  u1 uuid := '00000000-c9a0-0000-0000-000000000001';
  u2 uuid := '00000000-c9a0-0000-0000-000000000002';
  ag uuid := '00000000-c9a0-0000-0000-000000000003';
  echecs text[] := '{}';
  n int;
  etat text;
  acc boolean;
  ver text;
BEGIN
  INSERT INTO auth.users (id, email, aud, role) VALUES
    (u1, 'cgu-u1@exemple.invalid', 'authenticated', 'authenticated'),
    (u2, 'cgu-u2@exemple.invalid', 'authenticated', 'authenticated'),
    (ag, 'cgu-ag@exemple.invalid', 'authenticated', 'authenticated');
  INSERT INTO public.user_roles (user_id, role) VALUES (ag, 'admin_general');
  INSERT INTO public.cgu_acceptations (user_id, version) VALUES (u2, public.version_cgu());

  -- ── U1 ──
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated","aal":"aal1"}', u1), true);

  SELECT version_courante, acceptee INTO ver, acc FROM public.statut_cgu();
  IF ver <> '2026-11-28' OR acc THEN echecs := echecs || 'statut initial'; END IF;

  BEGIN
    INSERT INTO public.cgu_acceptations (user_id, version) VALUES (u1, '2026-11-28');
    echecs := echecs || 'insert direct accepté';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    PERFORM public.accepter_cgu('2099-01-01', 'x');
    echecs := echecs || 'version future acceptée';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;

  PERFORM public.accepter_cgu('2026-11-28', 'Navigateur de test');
  PERFORM public.accepter_cgu('2026-11-28', 'Navigateur de test');  -- idempotent
  SELECT acceptee INTO acc FROM public.statut_cgu();
  IF NOT acc THEN echecs := echecs || 'acceptation non enregistrée'; END IF;

  SELECT count(*) INTO n FROM public.cgu_acceptations;
  IF n <> 1 THEN echecs := echecs || format('U1 voit %s lignes (attendu 1)', n); END IF;

  SELECT count(*) INTO n FROM public.cgu_acceptations WHERE accepte_le > now() - interval '1 minute';
  IF n <> 1 THEN echecs := echecs || 'horodatage serveur absent'; END IF;

  BEGIN
    UPDATE public.cgu_acceptations SET accepte_le = '2020-01-01' WHERE user_id = u1;
    echecs := echecs || 'update accepté';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    DELETE FROM public.cgu_acceptations WHERE user_id = u1;
    echecs := echecs || 'delete accepté';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- ── admin_general en aal1 : ne voit que soi (aucune ligne) ──
  PERFORM set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated","aal":"aal1"}', ag), true);
  SELECT count(*) INTO n FROM public.cgu_acceptations;
  IF n <> 0 THEN echecs := echecs || format('AG aal1 voit %s lignes (attendu 0)', n); END IF;

  -- ── admin_general en aal2 : voit tout ──
  PERFORM set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated","aal":"aal2"}', ag), true);
  SELECT count(*) INTO n FROM public.cgu_acceptations WHERE user_id IN (u1, u2);
  IF n <> 2 THEN echecs := echecs || format('AG aal2 voit %s lignes (attendu 2)', n); END IF;

  -- ── anon ──
  EXECUTE 'SET LOCAL ROLE anon';
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  BEGIN
    PERFORM public.accepter_cgu('2026-11-28', null);
    echecs := echecs || 'anon accepté';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  EXECUTE 'RESET ROLE';
  IF cardinality(echecs) = 0 THEN etat := 'OK'; ELSE etat := 'ÉCHECS : ' || array_to_string(echecs, ' ; '); END IF;
  RAISE EXCEPTION 'RESULTAT %', etat;
END $$;
ROLLBACK;
