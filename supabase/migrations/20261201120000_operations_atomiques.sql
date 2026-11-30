-- Opérations atomiques : chaque opération réussit en entier ou ne laisse aucune trace.
-- Plan : docs/superpowers/plans/2026-11-30-operations-atomiques.md
--
-- SECURITY INVOKER : les fonctions s'exécutent avec les droits de l'appelant ;
-- RLS et déclencheurs existants s'appliquent comme pour une insertion directe.
-- Erreurs : le message est un code (STOCK_INSUFFISANT, …), le détail un texte lisible.

-- ---------------------------------------------------------------------------
-- Aides internes
-- ---------------------------------------------------------------------------

-- Nombre au format fr-FR de l'application (3 décimales au plus, espace fine
-- insécable pour les milliers, virgule décimale), comme `fmt` dans src/lib/stock.ts.
CREATE OR REPLACE FUNCTION public._fmt_fr(p numeric)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  s text := trim_scale(round(abs(p), 3))::text;
  ent text := split_part(s, '.', 1);
  dec text := split_part(s, '.', 2);
BEGIN
  ent := regexp_replace(ent, '(\d)(?=(\d{3})+$)', '\1' || U&'\202F', 'g');
  RETURN CASE WHEN p < 0 THEN '-' ELSE '' END || ent || CASE WHEN dec <> '' THEN ',' || dec ELSE '' END;
END $$;

-- « (écart : +3) », comme `libelleEcart`.
CREATE OR REPLACE FUNCTION public._libelle_ecart(p numeric)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT '(écart : ' || CASE WHEN p > 0 THEN '+' ELSE '' END || public._fmt_fr(p) || ')';
$$;

-- Portage de `appliquerMouvement` (src/lib/stock.ts).
CREATE OR REPLACE FUNCTION public._appliquer_mouvement(
  p_stock numeric, p_pmp numeric, p_type text, p_quantite numeric, p_prix numeric,
  OUT stock numeric, OUT pmp numeric)
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE pu numeric;
BEGIN
  IF p_quantite IS NULL OR p_quantite < 0 THEN
    RAISE EXCEPTION 'MOUVEMENT_INVALIDE' USING DETAIL = 'Quantité absente ou négative.';
  END IF;
  IF p_type = 'entree' THEN
    pu := coalesce(p_prix, p_pmp);
    stock := p_stock + p_quantite;
    pmp := CASE WHEN stock > 0 THEN (p_stock * p_pmp + p_quantite * pu) / stock ELSE p_pmp END;
  ELSIF p_type = 'sortie' THEN
    IF p_quantite > p_stock THEN
      RAISE EXCEPTION 'STOCK_INSUFFISANT' USING DETAIL = format(
        'Stock insuffisant : %s disponible(s), sortie de %s demandée.',
        public._fmt_fr(p_stock), public._fmt_fr(p_quantite));
    END IF;
    stock := p_stock - p_quantite;
    pmp := p_pmp;
  ELSIF p_type = 'ajustement' THEN
    stock := p_quantite;
    pmp := p_pmp;
  ELSE
    RAISE EXCEPTION 'MOUVEMENT_INVALIDE' USING DETAIL = format('Type de mouvement inconnu : %s', p_type);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public._verifier_societe(p_societe uuid, p_ligne jsonb)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = public AS $$
BEGIN
  IF p_ligne IS NULL OR (p_ligne->>'societe_id') IS DISTINCT FROM p_societe::text THEN
    RAISE EXCEPTION 'SOCIETE_INCOHERENTE' USING DETAIL = 'Une ligne ne porte pas la société de l''opération.';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public._inserer_transaction(p_societe uuid, p_ligne jsonb)
RETURNS bigint LANGUAGE plpgsql SET search_path = public AS $$
DECLARE r public.transactions; v_id bigint;
BEGIN
  PERFORM public._verifier_societe(p_societe, p_ligne);
  r := jsonb_populate_record(NULL::public.transactions, p_ligne);
  INSERT INTO public.transactions (
    societe_id, annee, mois, date, description, type, montant, source, facture_id,
    activite, activite_id, piece_jointe, piece_jointe_nom, piece_jointe_type,
    fournisseur, auto, statut, motif_rejet, compte, tresorerie, avec_tva)
  VALUES (
    p_societe, r.annee, r.mois, r.date, coalesce(r.description, ''), r.type, coalesce(r.montant, 0),
    coalesce(r.source, 'manuelle'), r.facture_id, r.activite, r.activite_id,
    r.piece_jointe, r.piece_jointe_nom, r.piece_jointe_type, r.fournisseur,
    coalesce(r.auto, false), coalesce(r.statut, 'en_validation'), r.motif_rejet,
    r.compte, r.tresorerie, r.avec_tva)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Une écriture. `{id}` dans la pièce est remplacé par p_id ; p_bulletin, s'il
-- est fourni, devient le bulletin lié.
CREATE OR REPLACE FUNCTION public._inserer_ecriture(
  p_societe uuid, p_ligne jsonb, p_id bigint, p_bulletin uuid)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE r public.ecritures_comptables; v_piece text;
BEGIN
  PERFORM public._verifier_societe(p_societe, p_ligne);
  r := jsonb_populate_record(NULL::public.ecritures_comptables, p_ligne);
  v_piece := replace(coalesce(r.numero_piece, ''), '{id}', coalesce(p_id::text, '{id}'));
  IF position('{' IN v_piece) > 0 THEN
    RAISE EXCEPTION 'PIECE_INVALIDE' USING DETAIL = format('Numéro de pièce incomplet : %s', v_piece);
  END IF;
  INSERT INTO public.ecritures_comptables (
    societe_id, annee, mois, journal, numero_piece, libelle, lignes, statut, date,
    facture_id, bulletin_id, activite_id, valide_par, motif_rejet,
    piece_jointe, piece_jointe_nom, piece_jointe_type)
  VALUES (
    p_societe, r.annee, r.mois, r.journal, v_piece, coalesce(r.libelle, ''),
    coalesce(r.lignes, '[]'::jsonb), coalesce(r.statut, 'brouillon'), r.date,
    r.facture_id, coalesce(p_bulletin, r.bulletin_id), r.activite_id, r.valide_par, r.motif_rejet,
    r.piece_jointe, r.piece_jointe_nom, r.piece_jointe_type);
END $$;

CREATE OR REPLACE FUNCTION public._inserer_ecritures(
  p_societe uuid, p_lignes jsonb, p_id bigint, p_bulletin uuid)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE e jsonb;
BEGIN
  FOR e IN SELECT value FROM jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) LOOP
    PERFORM public._inserer_ecriture(p_societe, e, p_id, p_bulletin);
  END LOOP;
END $$;

-- Mouvement sous verrou de l'article : stock, PMP (4 décimales), motif
-- d'écart pour un ajustement, activité de l'article.
CREATE OR REPLACE FUNCTION public._mouvement_interne(
  p_societe uuid, p_ligne jsonb, p_transaction bigint)
RETURNS bigint LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  r public.mouvements_stock;
  a record;
  n record;
  v_motif text;
  v_transaction bigint;
  v_id bigint;
BEGIN
  PERFORM public._verifier_societe(p_societe, p_ligne);
  r := jsonb_populate_record(NULL::public.mouvements_stock, p_ligne);

  v_transaction := coalesce(p_transaction, r.transaction_id);
  IF r.transaction_id IS NOT NULL AND r.transaction_id IS DISTINCT FROM p_transaction
     AND NOT EXISTS (SELECT 1 FROM public.transactions t
                     WHERE t.id = r.transaction_id AND t.societe_id = p_societe) THEN
    RAISE EXCEPTION 'SOCIETE_INCOHERENTE' USING DETAIL = 'Transaction liée introuvable dans la société.';
  END IF;
  IF r.facture_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.factures f WHERE f.id = r.facture_id AND f.societe_id = p_societe) THEN
    RAISE EXCEPTION 'SOCIETE_INCOHERENTE' USING DETAIL = 'Facture liée introuvable dans la société.';
  END IF;

  SELECT ar.stock, ar.prix_achat, ar.activite_id INTO a
  FROM public.articles ar
  WHERE ar.id = r.article_id AND ar.societe_id = p_societe AND ar.deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ARTICLE_INTROUVABLE' USING DETAIL = format('Article %s introuvable ou supprimé.', r.article_id);
  END IF;

  v_motif := r.motif;
  IF r.type = 'ajustement' AND coalesce(v_motif, '') !~ 'écart\s*:' THEN
    v_motif := CASE WHEN coalesce(v_motif, '') <> ''
      THEN v_motif || ' ' || public._libelle_ecart(r.quantite - a.stock)
      ELSE 'Ajustement ' || public._libelle_ecart(r.quantite - a.stock) END;
  END IF;

  SELECT * INTO n FROM public._appliquer_mouvement(a.stock, a.prix_achat, r.type, r.quantite, r.prix_unitaire);
  UPDATE public.articles SET stock = n.stock, prix_achat = round(n.pmp, 4)
  WHERE id = r.article_id;

  INSERT INTO public.mouvements_stock (
    societe_id, annee, mois, date, article_id, type, quantite, prix_unitaire,
    motif, reference, facture_id, transaction_id, activite_id)
  VALUES (
    p_societe, r.annee, r.mois, r.date, r.article_id, r.type, r.quantite, r.prix_unitaire,
    v_motif, r.reference, r.facture_id, v_transaction, a.activite_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- ---------------------------------------------------------------------------
-- Fonctions appelées par l'application
-- ---------------------------------------------------------------------------

-- 1. Transaction et ses écritures automatiques.
CREATE OR REPLACE FUNCTION public.enregistrer_transaction(
  p_societe uuid, p_transaction jsonb, p_ecritures jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE v_id bigint;
BEGIN
  v_id := public._inserer_transaction(p_societe, p_transaction);
  PERFORM public._inserer_ecritures(p_societe, p_ecritures, v_id, NULL);
  RETURN v_id;
END $$;

-- Écritures de paie conformes au bulletin (même calcul que src/lib/ecrituresPaie.ts) :
--  - pièce OD-SAL-AAAAMM-<employé> au journal OD, dans le mois du bulletin :
--    débit 661 et 6641 (= CNSS + AMU patronales) ; crédit 422 (net), 431
--    (CNSS sal. + pat.), 433 (AMU sal. + pat.), 447 (IRPP), 4228 (autres
--    retenues) ; équilibrée ;
--  - pièce RS-AAAAMM-<employé> au journal BQ (521) ou CA (571) : 422 au
--    débit et trésorerie au crédit, pour le net ;
--  - même activité que la dépense. Rien d'autre n'est accepté.
CREATE OR REPLACE FUNCTION public._verifier_ecritures_paie(
  b public.bulletins_paie, p_activite text, p_ecritures jsonb)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v_periode text := b.annee::text || lpad(b.mois::text, 2, '0');
  od jsonb;
  rs jsonb;
  v_ok boolean;
BEGIN
  IF jsonb_typeof(p_ecritures) IS DISTINCT FROM 'array' OR jsonb_array_length(p_ecritures) <> 2
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_ecritures) e
                WHERE (e->>'activite_id') IS DISTINCT FROM p_activite) THEN
    RAISE EXCEPTION 'ECRITURES_PAIE_INVALIDES' USING DETAIL = 'Deux écritures de paie attendues, dans l''activité de la dépense.';
  END IF;
  SELECT e INTO od FROM jsonb_array_elements(p_ecritures) e
  WHERE e->>'numero_piece' = 'OD-SAL-' || v_periode || '-' || b.employe_id
    AND e->>'journal' = 'OD' AND (e->>'annee')::int = b.annee AND (e->>'mois')::int = b.mois;
  SELECT e INTO rs FROM jsonb_array_elements(p_ecritures) e
  WHERE e->>'numero_piece' = 'RS-' || v_periode || '-' || b.employe_id AND e->>'journal' IN ('BQ', 'CA');
  IF od IS NULL OR rs IS NULL THEN
    RAISE EXCEPTION 'ECRITURES_PAIE_INVALIDES' USING DETAIL = 'Pièces de paie inattendues.';
  END IF;

  -- OD : totaux par compte et par sens, comparés aux montants du bulletin.
  WITH l AS (
    SELECT x->>'compte' AS compte, coalesce((x->>'debit')::numeric, 0) AS d, coalesce((x->>'credit')::numeric, 0) AS c
    FROM jsonb_array_elements(od->'lignes') x
  ), t AS (
    SELECT compte, sum(d) AS d, sum(c) AS c FROM l GROUP BY compte
  ), attendu(compte, c) AS (
    VALUES ('422', round(b.net_a_payer)), ('431', round(b.cnss_sal) + round(b.cnss_pat)),
           ('433', round(b.amu_sal) + round(b.amu_pat)), ('447', round(b.irpp)),
           ('4228', round(b.retenues_diverses))
  )
  SELECT
    NOT EXISTS (SELECT 1 FROM t WHERE compte NOT IN ('661', '6641', '422', '431', '433', '447', '4228'))
    AND NOT EXISTS (SELECT 1 FROM l WHERE d < 0 OR c < 0
                      OR (d <> 0 AND compte NOT IN ('661', '6641'))
                      OR (c <> 0 AND compte IN ('661', '6641')))
    AND NOT EXISTS (SELECT 1 FROM attendu a LEFT JOIN t ON t.compte = a.compte
                    WHERE coalesce(t.c, 0) <> a.c)
    AND coalesce((SELECT d FROM t WHERE compte = '6641'), 0) = round(b.cnss_pat) + round(b.amu_pat)
    AND (SELECT sum(d) = sum(c) FROM l)
  INTO v_ok;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'ECRITURES_PAIE_INVALIDES' USING DETAIL = 'Écriture de paie différente du bulletin.';
  END IF;

  -- RS : 422 au débit, trésorerie du journal au crédit, pour le net.
  SELECT count(*) = 2
    AND bool_and(CASE WHEN x->>'compte' = '422'
          THEN coalesce((x->>'debit')::numeric, 0) = round(b.net_a_payer) AND coalesce((x->>'credit')::numeric, 0) = 0
          ELSE x->>'compte' = CASE rs->>'journal' WHEN 'CA' THEN '571' ELSE '521' END
               AND coalesce((x->>'credit')::numeric, 0) = round(b.net_a_payer) AND coalesce((x->>'debit')::numeric, 0) = 0 END)
  INTO v_ok
  FROM jsonb_array_elements(rs->'lignes') x;
  IF NOT coalesce(v_ok, false) THEN
    RAISE EXCEPTION 'ECRITURES_PAIE_INVALIDES' USING DETAIL = 'Règlement du salaire différent du net à payer.';
  END IF;
END $$;

-- Insertion des écritures de paie pour le service GRH, qui n'a aucun droit
-- direct sur les écritures. Utilisable seulement pendant payer_bulletin
-- (marqueur de transaction posé par lui, non modifiable par l'API), pour un
-- bulletin déjà passé à « payé » et des écritures déjà contrôlées.
CREATE OR REPLACE FUNCTION public._inserer_ecritures_paie_grh(
  p_societe uuid, p_bulletin uuid, p_ecritures jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e jsonb; v_uid uuid := auth.uid();
BEGIN
  IF current_setting('ebene.paie_en_cours', true) IS DISTINCT FROM p_bulletin::text
     OR NOT EXISTS (SELECT 1 FROM public.bulletins_paie
                    WHERE id = p_bulletin AND societe_id = p_societe AND statut = 'paye')
     OR NOT public.has_societe_access(v_uid, p_societe)
     OR NOT (public.in_service_grh(v_uid) OR public.is_admin(v_uid) OR public.is_admin_general(v_uid)) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_ecritures) LOOP
    IF NOT public.activite_autorisee(v_uid, p_societe, (e->>'activite_id')::uuid) THEN
      RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
    END IF;
    PERFORM public._inserer_ecriture(p_societe, e, NULL, p_bulletin);
  END LOOP;
END $$;

-- 2. Paiement d'un bulletin : statut, dépense du net, écritures de paie.
CREATE OR REPLACE FUNCTION public.payer_bulletin(
  p_societe uuid, p_bulletin uuid, p_attendu jsonb, p_transaction jsonb, p_ecritures jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  b public.bulletins_paie;
  k text;
  v_id bigint;
BEGIN
  SELECT * INTO b FROM public.bulletins_paie
  WHERE id = p_bulletin AND societe_id = p_societe FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BULLETIN_MODIFIE' USING DETAIL = 'Bulletin introuvable.';
  END IF;
  IF b.statut <> 'valide' THEN
    RAISE EXCEPTION 'BULLETIN_DEJA_PAYE' USING DETAIL = format('Statut actuel : %s.', b.statut);
  END IF;

  FOREACH k IN ARRAY ARRAY['net_a_payer', 'brut', 'cnss_sal', 'amu_sal', 'irpp', 'retenues_diverses',
                           'cnss_pat', 'amu_pat', 'employe_id', 'mois', 'annee'] LOOP
    IF (to_jsonb(b)->k) IS DISTINCT FROM (p_attendu->k) THEN
      RAISE EXCEPTION 'BULLETIN_MODIFIE' USING DETAIL = format('Valeur modifiée : %s.', k);
    END IF;
  END LOOP;
  -- Dépense signée : type « d », montant = − net à payer.
  IF p_transaction->>'type' IS DISTINCT FROM 'd'
     OR (p_transaction->>'montant')::numeric IS DISTINCT FROM -b.net_a_payer THEN
    RAISE EXCEPTION 'BULLETIN_MODIFIE' USING DETAIL = 'Montant de la dépense différent du net à payer.';
  END IF;
  PERFORM public._verifier_ecritures_paie(b, p_transaction->>'activite_id', p_ecritures);

  UPDATE public.bulletins_paie SET statut = 'paye', paid_at = now() WHERE id = p_bulletin;
  v_id := public._inserer_transaction(p_societe, p_transaction);
  BEGIN
    PERFORM public._inserer_ecritures(p_societe, p_ecritures, v_id, p_bulletin);
  EXCEPTION WHEN insufficient_privilege THEN
    -- Service GRH sans droit comptable : insertion par la fonction réservée
    -- à ce paiement (écritures déjà contrôlées ci-dessus).
    PERFORM set_config('ebene.paie_en_cours', p_bulletin::text, true);
    PERFORM public._inserer_ecritures_paie_grh(p_societe, p_bulletin, p_ecritures);
    PERFORM set_config('ebene.paie_en_cours', '', true);
  END;
  RETURN v_id;
END $$;

-- 3. Mouvement de stock seul.
CREATE OR REPLACE FUNCTION public.mouvement_stock(p_societe uuid, p_mouvement jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  RETURN public._mouvement_interne(p_societe, p_mouvement, NULL);
END $$;

-- 4. Achat avec entrée en stock : dépense, entrée liée, écritures AC-{id} et TR-{id}.
CREATE OR REPLACE FUNCTION public.achat_stock(
  p_societe uuid, p_transaction jsonb, p_mouvement jsonb, p_ecritures jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE v_id bigint;
BEGIN
  IF p_mouvement->>'type' IS DISTINCT FROM 'entree' THEN
    RAISE EXCEPTION 'MOUVEMENT_INVALIDE' USING DETAIL = 'Un achat crée une entrée en stock.';
  END IF;
  v_id := public._inserer_transaction(p_societe, p_transaction);
  PERFORM public._mouvement_interne(p_societe, p_mouvement, v_id);
  PERFORM public._inserer_ecritures(p_societe, p_ecritures, v_id, NULL);
  RETURN v_id;
END $$;

-- 5. Transfert entre activités, destination résolue en base, entrée au PMP
--    de la source lu sous verrou.
CREATE OR REPLACE FUNCTION public.transferer_stock(
  p_societe uuid, p_article_source bigint, p_activite_destination uuid,
  p_quantite numeric, p_date date, p_motif_sortie text, p_motif_entree text, p_reference text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  src public.articles;
  v_dest bigint;
  v_nb int;
  v_pmp numeric;
  v_annee int := extract(year FROM p_date);
  v_mois int := extract(month FROM p_date);
BEGIN
  SELECT * INTO src FROM public.articles
  WHERE id = p_article_source AND societe_id = p_societe AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ARTICLE_INTROUVABLE' USING DETAIL = 'Article à transférer introuvable ou supprimé.';
  END IF;
  IF src.activite_id IS NOT DISTINCT FROM p_activite_destination THEN
    RAISE EXCEPTION 'MOUVEMENT_INVALIDE' USING DETAIL = 'L''activité de destination est celle de l''article.';
  END IF;

  -- Un seul transfert à la fois vers cette référence dans cette activité.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    p_societe::text || '|' || coalesce(p_activite_destination::text, '') || '|' || src.reference, 0));

  SELECT count(*), min(id) INTO v_nb, v_dest FROM public.articles
  WHERE societe_id = p_societe AND activite_id IS NOT DISTINCT FROM p_activite_destination
    AND reference = src.reference AND deleted_at IS NULL;
  IF v_nb > 1 THEN
    RAISE EXCEPTION 'DESTINATION_AMBIGUE' USING DETAIL = format(
      'La référence %s existe %s fois dans l''activité de destination : fusionnez les doublons.', src.reference, v_nb);
  END IF;
  IF v_nb = 0 THEN
    INSERT INTO public.articles (
      societe_id, reference, designation, categorie_id, unite, prix_achat, prix_vente,
      stock, seuil_alerte, fournisseur_id, emplacement, description, activite_id, nature)
    VALUES (
      p_societe, src.reference, src.designation, src.categorie_id, src.unite, src.prix_achat, src.prix_vente,
      0, src.seuil_alerte, src.fournisseur_id, src.emplacement, src.description, p_activite_destination, src.nature)
    RETURNING id INTO v_dest;
  END IF;

  -- Verrous dans un ordre stable.
  PERFORM 1 FROM public.articles WHERE id IN (p_article_source, v_dest) ORDER BY id FOR UPDATE;

  PERFORM public._mouvement_interne(p_societe, jsonb_build_object(
    'societe_id', p_societe, 'annee', v_annee, 'mois', v_mois, 'date', p_date,
    'article_id', p_article_source, 'type', 'sortie', 'quantite', p_quantite,
    'motif', p_motif_sortie, 'reference', p_reference), NULL);

  SELECT prix_achat INTO v_pmp FROM public.articles WHERE id = p_article_source;

  PERFORM public._mouvement_interne(p_societe, jsonb_build_object(
    'societe_id', p_societe, 'annee', v_annee, 'mois', v_mois, 'date', p_date,
    'article_id', v_dest, 'type', 'entree', 'quantite', p_quantite, 'prix_unitaire', v_pmp,
    'motif', p_motif_entree, 'reference', p_reference), NULL);
END $$;

-- 6. Inventaire : écarts calculés sur le stock lu en base, tout ou rien.
CREATE OR REPLACE FUNCTION public.valider_inventaire(
  p_societe uuid, p_date date, p_reference text, p_lignes jsonb)
RETURNS int LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  l record;
  v_stock numeric;
  v_ecart numeric;
  v_nb_lignes int;
  v_nb int := 0;
BEGIN
  IF jsonb_typeof(p_lignes) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVENTAIRE_INVALIDE' USING DETAIL = 'Liste de lignes attendue.';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_lignes) e
             WHERE jsonb_typeof(e->'article_id') IS DISTINCT FROM 'number'
                OR jsonb_typeof(e->'physique') IS DISTINCT FROM 'number'
                OR (e->>'physique')::numeric < 0) THEN
    RAISE EXCEPTION 'INVENTAIRE_INVALIDE' USING DETAIL = 'Article ou quantité physique absente, invalide ou négative.';
  END IF;
  SELECT count(*) INTO v_nb_lignes FROM jsonb_array_elements(p_lignes);
  IF (SELECT count(DISTINCT (e->>'article_id')::bigint) FROM jsonb_array_elements(p_lignes) e) <> v_nb_lignes THEN
    RAISE EXCEPTION 'INVENTAIRE_INVALIDE' USING DETAIL = 'Un article apparaît plusieurs fois.';
  END IF;

  -- Verrous dans un ordre stable, et contrôle que tous les articles existent.
  PERFORM 1 FROM public.articles
  WHERE societe_id = p_societe AND deleted_at IS NULL
    AND id IN (SELECT (e->>'article_id')::bigint FROM jsonb_array_elements(p_lignes) e)
  ORDER BY id FOR UPDATE;
  IF (SELECT count(*) FROM public.articles
      WHERE societe_id = p_societe AND deleted_at IS NULL
        AND id IN (SELECT (e->>'article_id')::bigint FROM jsonb_array_elements(p_lignes) e)) <> v_nb_lignes THEN
    RAISE EXCEPTION 'ARTICLE_INTROUVABLE' USING DETAIL = 'Un article de l''inventaire est introuvable ou supprimé.';
  END IF;

  FOR l IN SELECT (e->>'article_id')::bigint AS article_id, (e->>'physique')::numeric AS physique
           FROM jsonb_array_elements(p_lignes) e ORDER BY 1 LOOP
    SELECT stock INTO v_stock FROM public.articles WHERE id = l.article_id;
    v_ecart := l.physique - v_stock;
    CONTINUE WHEN v_ecart = 0;
    PERFORM public._mouvement_interne(p_societe, jsonb_build_object(
      'societe_id', p_societe, 'annee', extract(year FROM p_date), 'mois', extract(month FROM p_date),
      'date', p_date, 'article_id', l.article_id, 'type', 'ajustement', 'quantite', l.physique,
      'motif', 'Inventaire ' || coalesce(p_reference, '') || ' ' || public._libelle_ecart(v_ecart),
      'reference', p_reference), NULL);
    v_nb := v_nb + 1;
  END LOOP;
  RETURN v_nb;
END $$;

-- 7. Immobilisation et son écriture d'acquisition IM-{id}.
CREATE OR REPLACE FUNCTION public.ajouter_immobilisation(
  p_societe uuid, p_immobilisation jsonb, p_ecritures jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE r public.immobilisations; v_id bigint;
BEGIN
  PERFORM public._verifier_societe(p_societe, p_immobilisation);
  r := jsonb_populate_record(NULL::public.immobilisations, p_immobilisation);
  INSERT INTO public.immobilisations (
    societe_id, libelle, categorie, date_acquisition, valeur_origine, duree_amortissement,
    methode, comptes_syscohada, valeur_residuelle, notes, date_cession, statut,
    valeur_cession, plus_moins_value, activite_id)
  VALUES (
    p_societe, r.libelle, r.categorie, r.date_acquisition, coalesce(r.valeur_origine, 0),
    coalesce(r.duree_amortissement, 1), coalesce(r.methode, 'lineaire'),
    coalesce(r.comptes_syscohada, '{}'::jsonb), r.valeur_residuelle, r.notes, r.date_cession,
    coalesce(r.statut, 'actif'), r.valeur_cession, r.plus_moins_value, r.activite_id)
  RETURNING id INTO v_id;
  PERFORM public._inserer_ecritures(p_societe, p_ecritures, v_id, NULL);
  RETURN v_id;
END $$;

-- 8. Cession (ou reprise des pièces d'une cession déjà faite).
CREATE OR REPLACE FUNCTION public.ceder_immobilisation(
  p_societe uuid, p_immobilisation bigint, p_patch jsonb, p_ecritures jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_statut text;
  p public.immobilisations;
  e jsonb;
  r public.ecritures_comptables;
  ex record;
BEGIN
  SELECT statut INTO v_statut FROM public.immobilisations
  WHERE id = p_immobilisation AND societe_id = p_societe AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR v_statut NOT IN ('actif', 'cede') THEN
    RAISE EXCEPTION 'IMMOBILISATION_NON_ACTIVE' USING DETAIL = format('Statut actuel : %s.', coalesce(v_statut, 'introuvable'));
  END IF;

  IF v_statut = 'actif' THEN
    p := jsonb_populate_record(NULL::public.immobilisations, p_patch);
    IF p.date_cession IS NULL OR p.valeur_cession IS NULL THEN
      RAISE EXCEPTION 'IMMOBILISATION_NON_ACTIVE' USING DETAIL = 'Date et valeur de cession requises.';
    END IF;
    UPDATE public.immobilisations
    SET statut = 'cede', date_cession = p.date_cession,
        valeur_cession = p.valeur_cession, plus_moins_value = p.plus_moins_value
    WHERE id = p_immobilisation;
  END IF;

  FOR e IN SELECT value FROM jsonb_array_elements(coalesce(p_ecritures, '[]'::jsonb)) LOOP
    PERFORM public._verifier_societe(p_societe, e);
    r := jsonb_populate_record(NULL::public.ecritures_comptables, e);
    SELECT journal, lignes INTO ex FROM public.ecritures_comptables
    WHERE societe_id = p_societe AND numero_piece = r.numero_piece
      AND activite_id IS NOT DISTINCT FROM r.activite_id;
    IF FOUND THEN
      IF ex.journal = r.journal AND ex.lignes = r.lignes THEN
        CONTINUE;  -- pièce déjà passée à l'identique
      END IF;
      RAISE EXCEPTION 'PIECE_DIVERGENTE' USING DETAIL = format(
        'La pièce %s existe déjà avec un contenu différent : vérifiez-la dans le journal.', r.numero_piece);
    END IF;
    PERFORM public._inserer_ecriture(p_societe, e, NULL, NULL);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Droits : rien pour anon. Les aides internes restent exécutables par les
-- connectés : les fonctions publiques (SECURITY INVOKER) les appellent avec
-- leurs droits, et elles n'accordent rien de plus qu'une insertion directe.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._fmt_fr(numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._libelle_ecart(numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._appliquer_mouvement(numeric, numeric, text, numeric, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._verifier_societe(uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._inserer_transaction(uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._inserer_ecriture(uuid, jsonb, bigint, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._inserer_ecritures(uuid, jsonb, bigint, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._mouvement_interne(uuid, jsonb, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._verifier_ecritures_paie(public.bulletins_paie, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._inserer_ecritures_paie_grh(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._verifier_ecritures_paie(public.bulletins_paie, text, jsonb) TO authenticated;
-- Appelée depuis payer_bulletin avec les droits de l'utilisateur ; inopérante
-- en appel direct (marqueur de transaction absent).
GRANT EXECUTE ON FUNCTION public._inserer_ecritures_paie_grh(uuid, uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public._fmt_fr(numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public._libelle_ecart(numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public._appliquer_mouvement(numeric, numeric, text, numeric, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public._verifier_societe(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public._inserer_transaction(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public._inserer_ecriture(uuid, jsonb, bigint, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public._inserer_ecritures(uuid, jsonb, bigint, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public._mouvement_interne(uuid, jsonb, bigint) TO authenticated;

REVOKE ALL ON FUNCTION public.enregistrer_transaction(uuid, jsonb, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.payer_bulletin(uuid, uuid, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mouvement_stock(uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.achat_stock(uuid, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.transferer_stock(uuid, bigint, uuid, numeric, date, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.valider_inventaire(uuid, date, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ajouter_immobilisation(uuid, jsonb, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ceder_immobilisation(uuid, bigint, jsonb, jsonb) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.enregistrer_transaction(uuid, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.payer_bulletin(uuid, uuid, jsonb, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mouvement_stock(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.achat_stock(uuid, jsonb, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.transferer_stock(uuid, bigint, uuid, numeric, date, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.valider_inventaire(uuid, date, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ajouter_immobilisation(uuid, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ceder_immobilisation(uuid, bigint, jsonb, jsonb) TO authenticated;
