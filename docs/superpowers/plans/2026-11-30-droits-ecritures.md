# Droits sur les écritures comptables : fermer l'accès du personnel hors comptabilité

## Constat (prod, 30/11/2026)
Sur `ecritures_comptables`, la politique **permissive** `ecritures_societe_access` (`FOR ALL`, `est_personnel(auth.uid(), societe_id)`), qui vient de la baseline, s'ajoute en OU aux politiques prévues (`ecritures_select/insert/update/delete` : admin ou service compta). `est_personnel` accepte tout utilisateur de la société dont le rôle n'est pas `employe`. Résultat : un utilisateur GRH sans rôle comptable peut **lire, créer, modifier et supprimer** toutes les écritures de la société. C'est vérifié sur TEST, dans une transaction annulée.

`est_personnel` sert aussi à 14 politiques `SELECT` sur d'autres tables : le personnel y lit les données de gestion. Les écritures sont la seule table où cette fonction donnait aussi l'écriture. Les autres politiques `FOR ALL` permissives (emprunts, exercices, informations fiscales, identification, déclarations, tables d'administration) sont bien réservées à l'admin ou à la comptabilité. `transactions_insert` autorise volontairement la GRH, qui crée la dépense de salaire.

En prod, un seul compte GRH n'a ni rôle comptable ni rôle admin : le compte RH de la société TEST.

## Décision de l'utilisateur
Un GRH sans rôle comptable ne lit, ne modifie et ne supprime aucune écriture. Il peut seulement faire passer **les écritures de paie d'un bulletin qu'il paie**.

## Corrections après relecture de Codex
1. **Signe de la dépense.** L'application envoie une dépense de type `d` au montant **négatif**. La première version de `payer_bulletin` la comparait au net positif et aurait refusé tout paiement réel. Corrigé : on attend `type = 'd'` et `montant = −net_a_payer`.
2. **Pas de politique d'insertion pour la GRH.** Une politique « écriture liée à un bulletin payé » aurait laissé la GRH ajouter n'importe quelle écriture rattachée à un bulletin. On ne l'ajoute pas. À la place :
   - `_verifier_ecritures_paie(bulletin, activité, écritures)` est appelée par `payer_bulletin` **pour tout utilisateur**. Elle exige exactement les deux pièces de `ecrituresPaie` :
     - `OD-SAL-AAAAMM-<employé>` au journal OD, dans le mois du bulletin ;
     - `RS-AAAAMM-<employé>` au journal BQ ou CA.
     
     Chaque compte et chaque sens doit correspondre aux montants du bulletin verrouillé, et les deux pièces doivent être dans l'activité de la dépense. Sinon : `ECRITURES_PAIE_INVALIDES`.
   - `payer_bulletin` tente d'abord l'insertion avec les droits de l'utilisateur. Si la base la refuse (`insufficient_privilege`), il pose un marqueur de transaction (`ebene.paie_en_cours` = identifiant du bulletin) et appelle `_inserer_ecritures_paie_grh` (`SECURITY DEFINER`).
   - Cette fonction refuse si l'une de ces conditions manque :
     - marqueur présent et égal au bulletin ;
     - bulletin déjà `paye` ;
     - accès à la société ;
     - service GRH ou admin ;
     - activité autorisée.
     
     L'API ne peut pas poser ce marqueur : un appel direct est donc toujours refusé.
   - L'index unique des pièces empêche de passer deux fois les écritures d'un même bulletin.
3. **Anciennes applications.** Avec l'ancien parcours (la version suivie par Git avant le lot atomique), le bulletin passe à `paye` et la dépense est créée **avant** les écritures. Si la politique est supprimée alors qu'un GRH sans rôle comptable utilise encore une ancienne version, il reste un bulletin payé et une dépense sans écritures. D'où l'ordre ci-dessous, et une requête de contrôle après la bascule.

## Fichiers
- `supabase/migrations/20261201120000_operations_atomiques.sql` contient :
  - le signe corrigé ;
  - `_verifier_ecritures_paie` ;
  - `_inserer_ecritures_paie_grh` ;
  - le repli dans `payer_bulletin` ;
  - les `GRANT` (`authenticated`) et `REVOKE` (`PUBLIC`, `anon`).
- `supabase/migrations/20261201130000_droits_ecritures.sql` contient seulement `DROP POLICY IF EXISTS "ecritures_societe_access"`.

## Ordre de mise en production
1. Appliquer `20261201120000_operations_atomiques.sql`.
2. Mettre en ligne l'application qui paie par `payer_bulletin` (web, puis Windows et Android).
3. Appliquer `20261201130000_droits_ecritures.sql`.
4. Contrôle : bulletins payés sans écritures de paie, à corriger à la main s'il y en a.
   ```sql
   SELECT b.societe_id, b.id, b.annee, b.mois, b.employe_id, b.paid_at
   FROM bulletins_paie b
   WHERE b.statut = 'paye' AND b.paid_at > now() - interval '30 days'
     AND NOT EXISTS (SELECT 1 FROM ecritures_comptables e WHERE e.bulletin_id = b.id);
   ```

## Vérifications faites (prod, `BEGIN … ROLLBACK`, société TEST, compte RH sans rôle comptable, politique supprimée)
- Lecture des écritures : 0 ligne.
- Insertion libre : refusée (`42501`).
- Insertion rattachée à un bulletin payé : refusée (`42501`).
- Modification et suppression : 0 ligne touchée.
- Appel direct de `_inserer_ecritures_paie_grh` : refusé (`42501`).
- Dépense au montant positif : `BULLETIN_MODIFIE`.
- Règlement altéré (compte 601 au lieu de 521) : `ECRITURES_PAIE_INVALIDES`.
- Écriture de paie altérée (+1 000 au débit 661) : `ECRITURES_PAIE_INVALIDES`.
- Paiement réel par le compte RH : bulletin `paye`, dépense créée, les 2 écritures de paie créées. Le marqueur est vide après coup.
- Déjà vérifié avec le compte GRH + comptable : paiement, second paiement refusé (`BULLETIN_DEJA_PAYE`), montants modifiés refusés.

## Risques
- La vérification des écritures de paie reprend en SQL le calcul de `ecrituresPaie.ts`. Si ce calcul change, il faut changer les deux. Un test Vitest le rappellera en vérifiant les comptes et pièces attendus.
- Les arrondis : `Math.round` (JS) et `round` (SQL) donnent le même résultat sur des montants positifs.
- Les anciens rôles `saisie` et `comptable` ne font pas partie de `in_service_compta` : ils perdent l'accès aux écritures. Au 30/11/2026, aucun compte n'a l'un de ces rôles sans rôle comptable.

## Mise en production (30/11/2026)
Migration appliquée. Il reste sur la table les quatre politiques `ecritures_*`, les politiques du cabinet et `activite_restriction`. Requête de contrôle : aucun bulletin payé sans écritures. Lecture par le compte RH de TEST : 0 ligne ; par le compte comptable : 1 827 lignes.
