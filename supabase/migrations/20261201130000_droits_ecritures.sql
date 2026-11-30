-- Droits sur les écritures comptables.
-- Plan : docs/superpowers/plans/2026-11-30-droits-ecritures.md
--
-- La politique permissive « ecritures_societe_access » (FOR ALL, est_personnel)
-- donnait à tout le personnel (GRH, saisie…) la lecture, la création, la
-- modification et la suppression des écritures, en plus des politiques
-- prévues (admin ou service compta). On la supprime.
--
-- Le service GRH garde la seule chose dont il a besoin : les écritures de
-- salaire au paiement d'un bulletin, passées par payer_bulletin, qui les
-- contrôle contre le bulletin (_verifier_ecritures_paie) puis les insère par
-- _inserer_ecritures_paie_grh. Aucune politique d'insertion directe pour la GRH.
--
-- À appliquer APRÈS 20261201120000_operations_atomiques.sql ET après la mise
-- en ligne de l'application qui paie par payer_bulletin.

DROP POLICY IF EXISTS "ecritures_societe_access" ON public.ecritures_comptables;
