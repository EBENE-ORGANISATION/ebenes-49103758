-- Factures et suppression de mouvement : opérations atomiques.
-- Plan : docs/superpowers/plans/2026-11-30-factures-atomiques.md
--
-- Six fonctions SECURITY INVOKER : droits et déclencheurs actuels inchangés
-- (quatre yeux, encaissement d'une facture non validée, exercice clôturé,
-- index des pièces). Chacune réussit en entier ou ne laisse rien.
-- Ordre des verrous : facture → mouvement → article (articles par id croissant).
-- Aucune table ni aucun droit sur les tables ne change.

-- ---------------------------------------------------------------------------
-- Aide existante : contrôle du nombre de lignes à la mise à jour de l'article.
-- ---------------------------------------------------------------------------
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
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DROIT_INSUFFISANT' USING DETAIL = 'Le stock de cet article ne peut pas être modifié avec vos droits.';
  END IF;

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
-- Aides
-- ---------------------------------------------------------------------------

-- Compare les champs qui déterminent les écritures à la facture verrouillée.
-- NULL normalisés comme le cache : reduction, taxe_sejour → 0 ; avec_tva → false.
CREATE OR REPLACE FUNCTION public._verifier_facture_attendue(f public.factures, p_attendu jsonb)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v jsonb := jsonb_build_object(
    'numero', f.numero, 'client', f.client, 'date', f.date, 'annee', f.annee, 'mois', f.mois,
    'lignes', f.lignes, 'reduction', coalesce(f.reduction, 0), 'avec_tva', coalesce(f.avec_tva, false),
    'total_ht', f.total_ht, 'total_tva', f.total_tva, 'total_ttc', f.total_ttc,
    'taxe_sejour', coalesce(f.taxe_sejour, 0), 'activite_id', f.activite_id);
  k text;
BEGIN
  FOR k IN SELECT jsonb_object_keys(v) LOOP
    IF (v->k) IS DISTINCT FROM (coalesce(p_attendu, '{}'::jsonb)->k) THEN
      RAISE EXCEPTION 'FACTURE_MODIFIEE' USING DETAIL = format('La facture a changé depuis son chargement (%s) : rechargez la page.', k);
    END IF;
  END LOOP;
END $$;

-- Écritures envoyées pour une facture : pièce de la facture, équilibrée,
-- rattachée à la facture ; VE obligatoire (déjà en base ou envoyée une fois),
-- jamais insérée deux fois ; pièce de règlement exigée si p_reglement.
CREATE OR REPLACE FUNCTION public._inserer_ecritures_facture(
  p_societe uuid, p_facture bigint, p_numero text, p_ecritures jsonb, p_reglement text)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  e jsonb;
  v_ve_existe boolean;
  v_nb_ve int := 0;
  v_reglement boolean := false;
  v_debit numeric;
  v_credit numeric;
BEGIN
  v_ve_existe := EXISTS (
    SELECT 1 FROM public.ecritures_comptables x
    WHERE x.societe_id = p_societe AND x.facture_id = p_facture
      AND x.journal = 'VE' AND x.numero_piece = 'VE-' || p_numero);

  FOR e IN SELECT value FROM jsonb_array_elements(coalesce(p_ecritures, '[]'::jsonb)) LOOP
    PERFORM public._verifier_societe(p_societe, e);
    IF (e->>'facture_id') IS DISTINCT FROM p_facture::text THEN
      RAISE EXCEPTION 'PIECE_INVALIDE' USING DETAIL = 'Une écriture n''est pas rattachée à la facture.';
    END IF;
    IF (e->>'numero_piece') NOT IN ('VE-' || p_numero, 'BQ-' || p_numero, 'CA-' || p_numero, 'TVA-' || p_numero) THEN
      RAISE EXCEPTION 'PIECE_INVALIDE' USING DETAIL = format('Pièce étrangère à la facture : %s.', e->>'numero_piece');
    END IF;
    SELECT coalesce(sum(coalesce((l->>'debit')::numeric, 0)), 0), coalesce(sum(coalesce((l->>'credit')::numeric, 0)), 0)
      INTO v_debit, v_credit
    FROM jsonb_array_elements(coalesce(e->'lignes', '[]'::jsonb)) l;
    IF v_debit <> v_credit OR v_debit = 0 THEN
      RAISE EXCEPTION 'PIECE_INVALIDE' USING DETAIL = format('Écriture %s déséquilibrée ou vide.', e->>'numero_piece');
    END IF;
    IF e->>'numero_piece' = 'VE-' || p_numero THEN
      IF e->>'journal' IS DISTINCT FROM 'VE' THEN
        RAISE EXCEPTION 'PIECE_INVALIDE' USING DETAIL = 'L''écriture de vente doit être au journal VE.';
      END IF;
      v_nb_ve := v_nb_ve + 1;
    END IF;
    IF e->>'numero_piece' = p_reglement THEN
      v_reglement := true;
    END IF;
  END LOOP;

  IF v_nb_ve > 1 OR (NOT v_ve_existe AND v_nb_ve = 0) THEN
    RAISE EXCEPTION 'PIECE_INVALIDE' USING DETAIL = 'Écriture de vente absente ou en double.';
  END IF;
  IF p_reglement IS NOT NULL AND NOT v_reglement THEN
    RAISE EXCEPTION 'PIECE_INVALIDE' USING DETAIL = format('Écriture de règlement %s absente.', p_reglement);
  END IF;

  FOR e IN SELECT value FROM jsonb_array_elements(coalesce(p_ecritures, '[]'::jsonb)) LOOP
    IF v_ve_existe AND e->>'numero_piece' = 'VE-' || p_numero THEN
      CONTINUE;  -- vente déjà passée (règle de aEcritureVente)
    END IF;
    PERFORM public._inserer_ecriture(p_societe, e, NULL, NULL);
  END LOOP;
END $$;

-- Sorties manquantes d'une facture : quantité facturée par article moins ce
-- qui est déjà sorti net pour cette facture (règle de quantitesParArticle).
CREATE OR REPLACE FUNCTION public._sorties_facture(p_societe uuid, f public.factures)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  a record;
  v_deja numeric;
BEGIN
  FOR a IN
    SELECT (l->>'articleId')::bigint AS article_id, sum((l->>'quantite')::numeric) AS quantite
    FROM jsonb_array_elements(coalesce(f.lignes, '[]'::jsonb)) l
    WHERE nullif(l->>'articleId', '') IS NOT NULL AND (l->>'articleId')::bigint <> 0
      AND coalesce(nullif(l->>'quantite', '')::numeric, 0) > 0
    GROUP BY 1 ORDER BY 1
  LOOP
    SELECT coalesce(sum(CASE m.type WHEN 'sortie' THEN m.quantite WHEN 'entree' THEN -m.quantite ELSE 0 END), 0)
      INTO v_deja
    FROM public.mouvements_stock m
    WHERE m.societe_id = p_societe AND m.facture_id = f.id AND m.article_id = a.article_id;
    IF a.quantite - v_deja > 0 THEN
      PERFORM public._mouvement_interne(p_societe, jsonb_build_object(
        'societe_id', p_societe,
        'annee', extract(year FROM f.date)::int, 'mois', extract(month FROM f.date)::int,
        'date', f.date, 'article_id', a.article_id, 'type', 'sortie',
        'quantite', a.quantite - v_deja,
        'motif', format('Vente — facture %s (%s)', f.numero, f.client),
        'reference', f.numero, 'facture_id', f.id), NULL);
    END IF;
  END LOOP;
END $$;

-- Vrai si l'utilisateur ne voit pas toutes les écritures et tous les
-- mouvements de la facture. Ne renvoie qu'un booléen, et seulement à qui peut
-- annuler une facture de la société.
CREATE OR REPLACE FUNCTION public._lignes_facture_masquees(
  p_societe uuid, p_facture bigint, p_nb_ecritures bigint, p_nb_mouvements bigint)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL OR NOT (
       public.is_admin_general(uid)
       OR (public.has_societe_access(uid, p_societe) AND (public.is_admin(uid) OR public.in_service_compta(uid)))) THEN
    RAISE EXCEPTION 'DROIT_INSUFFISANT' USING ERRCODE = '42501',
      DETAIL = 'Seuls l''administrateur et le service comptable peuvent annuler une facture.';
  END IF;
  RETURN (SELECT count(*) FROM public.ecritures_comptables WHERE societe_id = p_societe AND facture_id = p_facture) <> p_nb_ecritures
      OR (SELECT count(*) FROM public.mouvements_stock WHERE societe_id = p_societe AND facture_id = p_facture) <> p_nb_mouvements;
END $$;

-- Écart d'un motif d'ajustement (règle de ecartAjustement), NULL si absent.
CREATE OR REPLACE FUNCTION public._ecart_motif(p_motif text)
RETURNS numeric LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE m text;
BEGIN
  m := substring(p_motif FROM U&'écart\\s*:\\s*([+-]?\\d[\\d\\s\202F\00A0]*(?:[.,]\\d+)?)');
  IF m IS NULL THEN RETURN NULL; END IF;
  m := replace(regexp_replace(m, U&'[\\s\202F\00A0]', '', 'g'), ',', '.');
  RETURN m::numeric;
EXCEPTION WHEN invalid_text_representation THEN
  RETURN NULL;
END $$;

-- ---------------------------------------------------------------------------
-- Fonctions appelées par l'application
-- ---------------------------------------------------------------------------

-- 1. Validation : statut, vente et sorties de stock (rien pour une proforma).
CREATE OR REPLACE FUNCTION public.valider_facture(
  p_societe uuid, p_facture bigint, p_attendu jsonb, p_ecritures jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE f public.factures;
BEGIN
  SELECT * INTO f FROM public.factures
  WHERE id = p_facture AND societe_id = p_societe AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FACTURE_INTROUVABLE' USING DETAIL = 'Facture introuvable ou supprimée.';
  END IF;
  IF f.statut_validation = 'valide' THEN
    RAISE EXCEPTION 'FACTURE_DEJA_VALIDEE' USING DETAIL = format('Facture %s déjà validée.', f.numero);
  END IF;
  IF f.statut = 'annulee' THEN
    RAISE EXCEPTION 'FACTURE_ANNULEE' USING DETAIL = format('Facture %s annulée.', f.numero);
  END IF;
  PERFORM public._verifier_facture_attendue(f, p_attendu);

  UPDATE public.factures SET statut_validation = 'valide' WHERE id = p_facture;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DROIT_INSUFFISANT' USING DETAIL = 'Cette facture ne peut pas être validée avec vos droits.';
  END IF;

  IF f.statut = 'proforma' THEN
    IF jsonb_array_length(coalesce(p_ecritures, '[]'::jsonb)) > 0 THEN
      RAISE EXCEPTION 'PIECE_INVALIDE' USING DETAIL = 'Une proforma ne passe pas d''écriture.';
    END IF;
    RETURN;
  END IF;
  PERFORM public._inserer_ecritures_facture(p_societe, p_facture, f.numero, p_ecritures, NULL);
  PERFORM public._sorties_facture(p_societe, f);
END $$;

-- 2. Encaissement : recette, statut payé, vente si absente, règlement (et TVA).
CREATE OR REPLACE FUNCTION public.encaisser_facture(
  p_societe uuid, p_facture bigint, p_attendu jsonb, p_transaction jsonb, p_ecritures jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  f public.factures;
  v_tresorerie text := p_transaction->>'tresorerie';
  v_id bigint;
BEGIN
  SELECT * INTO f FROM public.factures
  WHERE id = p_facture AND societe_id = p_societe AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FACTURE_INTROUVABLE' USING DETAIL = 'Facture introuvable ou supprimée.';
  END IF;
  IF f.statut = 'payee' THEN
    RAISE EXCEPTION 'FACTURE_DEJA_PAYEE' USING DETAIL = format('Facture %s déjà payée.', f.numero);
  END IF;
  IF f.statut <> 'en_attente' OR f.statut_validation IS DISTINCT FROM 'valide' THEN
    RAISE EXCEPTION 'FACTURE_NON_ENCAISSABLE' USING DETAIL = format(
      'Statut %s, validation %s.', f.statut, coalesce(f.statut_validation, 'aucune'));
  END IF;
  PERFORM public._verifier_facture_attendue(f, p_attendu);
  IF p_transaction->>'type' IS DISTINCT FROM 'r'
     OR p_transaction->>'source' IS DISTINCT FROM 'facture'
     OR (p_transaction->>'facture_id') IS DISTINCT FROM p_facture::text
     OR (p_transaction->>'montant')::numeric IS DISTINCT FROM f.total_ttc
     OR v_tresorerie IS NULL OR v_tresorerie NOT IN ('521', '571') THEN
    RAISE EXCEPTION 'FACTURE_MODIFIEE' USING DETAIL = 'La recette ne correspond pas à la facture : rechargez la page.';
  END IF;

  v_id := public._inserer_transaction(p_societe, p_transaction);
  UPDATE public.factures
  SET statut = 'payee', transaction_id = v_id, compte_tresorerie = v_tresorerie
  WHERE id = p_facture;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DROIT_INSUFFISANT' USING DETAIL = 'Cette facture ne peut pas être modifiée avec vos droits.';
  END IF;
  PERFORM public._inserer_ecritures_facture(p_societe, p_facture, f.numero, p_ecritures,
    CASE v_tresorerie WHEN '521' THEN 'BQ-' ELSE 'CA-' END || f.numero);
  RETURN v_id;
END $$;

-- 3. Annulation : statut, recette à la corbeille, contre-passations et retours
--    en stock calculés en base.
CREATE OR REPLACE FUNCTION public.annuler_facture(p_societe uuid, p_facture bigint, p_date date)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  f public.factures;
  e public.ecritures_comptables;
  a record;
  v_pmp numeric;
  v_nb_e bigint;
  v_nb_m bigint;
  v_annee int := extract(year FROM p_date)::int;
  v_mois int := extract(month FROM p_date)::int;
BEGIN
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'PIECE_INVALIDE' USING DETAIL = 'Date d''annulation absente.';
  END IF;
  SELECT * INTO f FROM public.factures
  WHERE id = p_facture AND societe_id = p_societe AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FACTURE_INTROUVABLE' USING DETAIL = 'Facture introuvable ou supprimée.';
  END IF;
  IF f.statut = 'annulee' THEN
    RAISE EXCEPTION 'FACTURE_DEJA_ANNULEE' USING DETAIL = format('Facture %s déjà annulée.', f.numero);
  END IF;

  SELECT count(*) INTO v_nb_e FROM public.ecritures_comptables WHERE societe_id = p_societe AND facture_id = p_facture;
  SELECT count(*) INTO v_nb_m FROM public.mouvements_stock WHERE societe_id = p_societe AND facture_id = p_facture;
  IF public._lignes_facture_masquees(p_societe, p_facture, v_nb_e, v_nb_m) THEN
    RAISE EXCEPTION 'DROIT_INSUFFISANT' USING DETAIL = 'Certaines écritures ou mouvements de cette facture ne vous sont pas accessibles.';
  END IF;

  UPDATE public.factures SET statut = 'annulee', transaction_id = NULL WHERE id = p_facture;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DROIT_INSUFFISANT' USING DETAIL = 'Cette facture ne peut pas être modifiée avec vos droits.';
  END IF;

  IF f.transaction_id IS NOT NULL THEN
    UPDATE public.transactions SET deleted_at = now()
    WHERE id = f.transaction_id AND societe_id = p_societe AND deleted_at IS NULL;
    IF NOT FOUND AND NOT EXISTS (
         SELECT 1 FROM public.transactions
         WHERE id = f.transaction_id AND societe_id = p_societe AND deleted_at IS NOT NULL) THEN
      RAISE EXCEPTION 'DROIT_INSUFFISANT' USING DETAIL = 'La recette de cette facture ne peut pas être retirée avec vos droits.';
    END IF;
  END IF;

  -- Contre-passations (règle de contrePassation) : débit et crédit inversés,
  -- base changée de signe si elle existe.
  FOR e IN
    SELECT * FROM public.ecritures_comptables x
    WHERE x.societe_id = p_societe AND x.facture_id = p_facture
      AND x.statut <> 'brouillon' AND x.numero_piece NOT LIKE 'AN-%'
      AND NOT EXISTS (
        SELECT 1 FROM public.ecritures_comptables y
        WHERE y.societe_id = p_societe AND y.numero_piece = 'AN-' || x.numero_piece
          AND y.activite_id IS NOT DISTINCT FROM x.activite_id)
    ORDER BY x.id
  LOOP
    PERFORM public._inserer_ecriture(p_societe, jsonb_build_object(
      'societe_id', p_societe, 'annee', v_annee, 'mois', v_mois, 'date', p_date,
      'journal', e.journal, 'numero_piece', 'AN-' || e.numero_piece,
      'libelle', 'Annulation — ' || e.libelle, 'statut', 'valide',
      'facture_id', e.facture_id, 'activite_id', e.activite_id,
      'lignes', (
        SELECT coalesce(jsonb_agg(
          (l - 'debit' - 'credit')
          || jsonb_build_object('debit', coalesce(l->'credit', '0'::jsonb), 'credit', coalesce(l->'debit', '0'::jsonb))
          || CASE WHEN jsonb_typeof(l->'base') = 'number' AND (l->>'base')::numeric <> 0
                  THEN jsonb_build_object('base', -(l->>'base')::numeric) ELSE '{}'::jsonb END
          ORDER BY o), '[]'::jsonb)
        FROM jsonb_array_elements(e.lignes) WITH ORDINALITY AS t(l, o))), NULL, NULL);
  END LOOP;

  -- Retours en stock (règle de retoursFacture) : net sorti par article, au PMP
  -- lu sous verrou.
  FOR a IN
    SELECT m.article_id,
           sum(CASE m.type WHEN 'sortie' THEN m.quantite WHEN 'entree' THEN -m.quantite ELSE 0 END) AS net
    FROM public.mouvements_stock m
    WHERE m.societe_id = p_societe AND m.facture_id = p_facture
    GROUP BY m.article_id
    HAVING sum(CASE m.type WHEN 'sortie' THEN m.quantite WHEN 'entree' THEN -m.quantite ELSE 0 END) > 0
    ORDER BY m.article_id
  LOOP
    SELECT prix_achat INTO v_pmp FROM public.articles
    WHERE id = a.article_id AND societe_id = p_societe AND deleted_at IS NULL FOR UPDATE;
    PERFORM public._mouvement_interne(p_societe, jsonb_build_object(
      'societe_id', p_societe, 'annee', v_annee, 'mois', v_mois, 'date', p_date,
      'article_id', a.article_id, 'type', 'entree', 'quantite', a.net, 'prix_unitaire', v_pmp,
      'motif', format('Retour — annulation facture %s', f.numero),
      'reference', f.numero, 'facture_id', p_facture), NULL);
  END LOOP;
END $$;

-- 4. Conversion d'une proforma : numéro, date, période ; vente et sorties si
--    la proforma est validée.
CREATE OR REPLACE FUNCTION public.convertir_proforma(
  p_societe uuid, p_facture bigint, p_attendu jsonb, p_numero text, p_date date, p_ecritures jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE f public.factures;
BEGIN
  SELECT * INTO f FROM public.factures
  WHERE id = p_facture AND societe_id = p_societe AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FACTURE_INTROUVABLE' USING DETAIL = 'Facture introuvable ou supprimée.';
  END IF;
  IF f.statut <> 'proforma' THEN
    RAISE EXCEPTION 'FACTURE_NON_PROFORMA' USING DETAIL = format('Statut actuel : %s.', f.statut);
  END IF;
  PERFORM public._verifier_facture_attendue(f, p_attendu);
  IF coalesce(p_numero, '') = '' OR p_date IS NULL THEN
    RAISE EXCEPTION 'PIECE_INVALIDE' USING DETAIL = 'Numéro ou date de la facture absent.';
  END IF;

  UPDATE public.factures
  SET statut = 'en_attente', numero = p_numero, date = p_date,
      annee = extract(year FROM p_date)::int, mois = extract(month FROM p_date)::int
  WHERE id = p_facture
  RETURNING * INTO f;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DROIT_INSUFFISANT' USING DETAIL = 'Cette facture ne peut pas être modifiée avec vos droits.';
  END IF;

  IF f.statut_validation IS DISTINCT FROM 'valide' THEN
    IF jsonb_array_length(coalesce(p_ecritures, '[]'::jsonb)) > 0 THEN
      RAISE EXCEPTION 'PIECE_INVALIDE' USING DETAIL = 'La vente est passée à la validation de la facture.';
    END IF;
    RETURN;
  END IF;
  PERFORM public._inserer_ecritures_facture(p_societe, p_facture, p_numero, p_ecritures, NULL);
  PERFORM public._sorties_facture(p_societe, f);
END $$;

-- 5. Conversion d'un devis : facture copiée en base depuis le devis verrouillé.
CREATE OR REPLACE FUNCTION public.convertir_devis(
  p_societe uuid, p_devis bigint, p_numero text, p_date date)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  d public.devis;
  v_id bigint;
BEGIN
  SELECT * INTO d FROM public.devis
  WHERE id = p_devis AND societe_id = p_societe AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DEVIS_NON_CONVERTIBLE' USING DETAIL = 'Devis introuvable ou supprimé.';
  END IF;
  IF d.statut IN ('refuse', 'converti') THEN
    RAISE EXCEPTION 'DEVIS_NON_CONVERTIBLE' USING DETAIL = format('Statut actuel : %s.', d.statut);
  END IF;
  IF coalesce(p_numero, '') = '' OR p_date IS NULL THEN
    RAISE EXCEPTION 'PIECE_INVALIDE' USING DETAIL = 'Numéro ou date de la facture absent.';
  END IF;

  INSERT INTO public.factures (
    societe_id, annee, mois, numero, client, date, lignes, reduction, avec_tva,
    statut, total_ht, total_tva, total_ttc, activite, activite_id)
  VALUES (
    p_societe, extract(year FROM p_date)::int, extract(month FROM p_date)::int,
    p_numero, d.client, p_date, coalesce(d.lignes, '[]'::jsonb), d.reduction, d.avec_tva,
    'en_attente', d.total_ht, d.total_tva, d.total_ttc, d.activite, d.activite_id)
  RETURNING id INTO v_id;

  UPDATE public.devis SET statut = 'converti', facture_id = v_id WHERE id = p_devis;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DROIT_INSUFFISANT' USING DETAIL = 'Ce devis ne peut pas être modifié avec vos droits.';
  END IF;
  RETURN v_id;
END $$;

-- 6. Suppression d'un mouvement (règle de annulerMouvement), avec la dépense
--    d'achat et ses écritures AC/TR.
CREATE OR REPLACE FUNCTION public.supprimer_mouvement(p_societe uuid, p_mouvement bigint)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  m public.mouvements_stock;
  a record;
  t public.transactions;
  v_stock numeric;
  v_pmp numeric;
  v_ecart numeric;
  v_pu numeric;
BEGIN
  SELECT * INTO m FROM public.mouvements_stock WHERE id = p_mouvement AND societe_id = p_societe;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MOUVEMENT_NON_ANNULABLE' USING DETAIL = 'Mouvement introuvable.';
  END IF;
  -- Verrou de la facture d'abord (ordre facture → mouvement → article).
  IF m.facture_id IS NOT NULL THEN
    -- Facture annulée : ses articles sont déjà revenus en stock ; supprimer
    -- un de ses mouvements compterait le retour une seconde fois.
    IF EXISTS (SELECT 1 FROM public.factures
               WHERE id = m.facture_id AND societe_id = p_societe AND statut = 'annulee'
               FOR UPDATE) THEN
      RAISE EXCEPTION 'MOUVEMENT_NON_ANNULABLE' USING DETAIL = 'Ce mouvement appartient à une facture annulée : son stock est déjà rétabli.';
    END IF;
    PERFORM 1 FROM public.factures WHERE id = m.facture_id AND societe_id = p_societe FOR UPDATE;
  END IF;
  SELECT * INTO m FROM public.mouvements_stock WHERE id = p_mouvement AND societe_id = p_societe FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MOUVEMENT_NON_ANNULABLE' USING DETAIL = 'Mouvement introuvable.';
  END IF;
  SELECT stock, prix_achat INTO a FROM public.articles
  WHERE id = m.article_id AND societe_id = p_societe AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ARTICLE_INTROUVABLE' USING DETAIL = format('Article %s introuvable ou supprimé.', m.article_id);
  END IF;

  IF m.type = 'entree' THEN
    IF m.quantite > a.stock THEN
      RAISE EXCEPTION 'MOUVEMENT_NON_ANNULABLE' USING DETAIL = format(
        'Impossible d''annuler cette entrée : %s entrés mais seulement %s encore en stock.',
        public._fmt_fr(m.quantite), public._fmt_fr(a.stock));
    END IF;
    v_stock := a.stock - m.quantite;
    v_pu := coalesce(m.prix_unitaire, a.prix_achat);
    v_pmp := CASE WHEN v_stock > 0
      THEN greatest(0, (a.stock * a.prix_achat - m.quantite * v_pu) / v_stock)
      ELSE a.prix_achat END;
  ELSIF m.type = 'sortie' THEN
    v_stock := a.stock + m.quantite;
    v_pmp := a.prix_achat;
  ELSE
    v_ecart := public._ecart_motif(m.motif);
    IF v_ecart IS NULL THEN
      RAISE EXCEPTION 'MOUVEMENT_NON_ANNULABLE' USING DETAIL = 'Cet ajustement ne peut pas être annulé automatiquement : faites un nouvel ajustement.';
    END IF;
    v_stock := a.stock - v_ecart;
    IF v_stock < 0 THEN
      RAISE EXCEPTION 'MOUVEMENT_NON_ANNULABLE' USING DETAIL = 'Impossible d''annuler cet ajustement : le stock deviendrait négatif.';
    END IF;
    v_pmp := a.prix_achat;
  END IF;

  UPDATE public.articles SET stock = v_stock, prix_achat = round(v_pmp, 4) WHERE id = m.article_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DROIT_INSUFFISANT' USING DETAIL = 'Le stock de cet article ne peut pas être modifié avec vos droits.';
  END IF;
  DELETE FROM public.mouvements_stock WHERE id = p_mouvement;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DROIT_INSUFFISANT' USING DETAIL = 'Seul un administrateur peut supprimer un mouvement de stock.';
  END IF;

  IF m.transaction_id IS NOT NULL THEN
    SELECT * INTO t FROM public.transactions WHERE id = m.transaction_id AND societe_id = p_societe;
    IF NOT FOUND OR t.type IS DISTINCT FROM 'd' THEN
      RAISE EXCEPTION 'MOUVEMENT_NON_ANNULABLE' USING DETAIL = 'La transaction liée n''est pas une dépense d''achat de la société.';
    END IF;
    IF t.deleted_at IS NULL THEN
      UPDATE public.transactions SET deleted_at = now() WHERE id = t.id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'DROIT_INSUFFISANT' USING DETAIL = 'La dépense d''achat ne peut pas être retirée avec vos droits.';
      END IF;
    END IF;
    DELETE FROM public.ecritures_comptables
    WHERE societe_id = p_societe AND numero_piece IN ('AC-' || t.id, 'TR-' || t.id)
      AND activite_id IS NOT DISTINCT FROM t.activite_id;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Droits : rien pour anon ; exécution par les connectés (fonctions INVOKER).
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._verifier_facture_attendue(public.factures, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._inserer_ecritures_facture(uuid, bigint, text, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._sorties_facture(uuid, public.factures) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._lignes_facture_masquees(uuid, bigint, bigint, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._ecart_motif(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.valider_facture(uuid, bigint, jsonb, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.encaisser_facture(uuid, bigint, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.annuler_facture(uuid, bigint, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.convertir_proforma(uuid, bigint, jsonb, text, date, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.convertir_devis(uuid, bigint, text, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.supprimer_mouvement(uuid, bigint) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public._verifier_facture_attendue(public.factures, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public._inserer_ecritures_facture(uuid, bigint, text, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public._sorties_facture(uuid, public.factures) TO authenticated;
GRANT EXECUTE ON FUNCTION public._lignes_facture_masquees(uuid, bigint, bigint, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public._ecart_motif(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.valider_facture(uuid, bigint, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.encaisser_facture(uuid, bigint, jsonb, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.annuler_facture(uuid, bigint, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.convertir_proforma(uuid, bigint, jsonb, text, date, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.convertir_devis(uuid, bigint, text, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.supprimer_mouvement(uuid, bigint) TO authenticated;
