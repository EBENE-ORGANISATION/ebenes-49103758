# Opérations atomiques en base : paie, transactions, stock, immobilisations

## Objectif
Le lot `61e6493` attend chaque étape et signale les échecs, mais certaines opérations enchaînent encore plusieurs écritures en base depuis le navigateur. Si l'une échoue au milieu, il reste un état à moitié fait, à corriger à la main. Ce lot rend ces opérations **atomiques** : chacune devient une seule fonction SQL qui réussit en entier ou ne laisse aucune trace.

Opérations concernées :
- paiement d'un bulletin ;
- transaction avec ses écritures automatiques ;
- mouvement de stock ;
- achat avec entrée en stock ;
- transfert de stock ;
- inventaire ;
- ajout d'une immobilisation avec son écriture d'acquisition ;
- cession d'une immobilisation.

## Principe : la base exécute et contrôle, le navigateur calcule la comptabilité
- **Les calculs comptables restent en TypeScript**, là où ils sont testés : `ecrituresPaie`, `ecrituresDeTransaction`, `transactionAchatStock`, `ecrituresComptablesCession`, `ecritureAcquisitionImmo`. Le navigateur prépare les lignes avec les convertisseurs des dépôts (`fromEcriture`, `fromTransaction`…) et `periodeDeDate` (mois réel de la date), puis les envoie à la fonction SQL en JSON. On ne réécrit pas la comptabilité en SQL.
- **Tout ce qui dépend du stock est lu et calculé en base, sous verrou** :
  - quantités et PMP ;
  - prix d'entrée d'un transfert = PMP de l'article source lu sous verrou, pas celui du cache ;
  - écarts d'inventaire.
  
  `appliquerMouvement` est porté à l'identique dans une fonction interne `_appliquer_mouvement` : entrée avec PMP arrondi à 4 décimales, sortie refusée si le stock est insuffisant, ajustement à quantité absolue.
- **Fonctions `SECURITY INVOKER`** : elles s'exécutent avec les droits de l'utilisateur. Toutes les politiques RLS et tous les déclencheurs existants s'appliquent comme aujourd'hui (droits par module et par activité, exercice clôturé, numérotation, audit, `forcer_cree_par`). La fonction n'accorde aucun droit nouveau.
- **Contrôles de cohérence dans chaque fonction** :
  - toutes les lignes reçues portent le `societe_id` passé en paramètre ;
  - pour un mouvement, l'`activite_id` est **dérivé de l'article verrouillé**, jamais pris dans le JSON ;
  - l'article doit appartenir à la société et ne pas être supprimé (`deleted_at IS NULL`) ;
  - un `transaction_id` lié doit être celui créé par la même fonction ;
  - les articles sont verrouillés (`FOR UPDATE`) **par identifiant croissant**, pour éviter les interblocages entre deux postes (transfert, inventaire).
- Insertion avec des listes de colonnes **explicites** par table. `id`, `created_at`, `updated_at` et `cree_par` sont laissés aux valeurs par défaut et aux déclencheurs.
- Erreurs levées avec un code lisible, traduit par `messageErreur` :
  - `BULLETIN_DEJA_PAYE`, `BULLETIN_MODIFIE` ;
  - `STOCK_INSUFFISANT`, `ARTICLE_INTROUVABLE`, `DESTINATION_AMBIGUE`, `MOUVEMENT_INVALIDE` ;
  - `INVENTAIRE_INVALIDE` ;
  - `IMMOBILISATION_NON_ACTIVE`, `PIECE_DIVERGENTE`, `PIECE_INVALIDE`, `SOCIETE_INCOHERENTE`.
- Le message de l'erreur est le code ; son détail (`details` côté PostgREST) est le texte lisible, par exemple « Stock insuffisant : 10 disponible(s), sortie de 1 000 demandée. »
- `SET search_path = public`, `REVOKE ALL … FROM PUBLIC, anon`, `GRANT EXECUTE … TO authenticated`.

## Pièces qui dépendent d'un identifiant créé par la base
`pieceTresorerie(id)` (`TR-…`), `pieceAchat(id)` (`AC-…`) et `pieceImmobilisation(id)` (`IM-…`) utilisent l'identifiant de la transaction ou de l'immobilisation, que la base ne crée qu'à l'insertion. Le navigateur passe donc le jeton littéral `{id}` à ces fonctions, et leur paramètre accepte `number | "{id}"`. La fonction SQL remplace `{id}` par l'identifiant créé dans `numero_piece`. Elle refuse toute pièce qui contient encore `{` après remplacement.

## Fonctions SQL (une migration : `supabase/migrations/20261201120000_operations_atomiques.sql`)
1. `enregistrer_transaction(p_societe uuid, p_transaction jsonb, p_ecritures jsonb) returns bigint`
   - Insère la transaction, puis ses écritures avec le jeton `{id}` remplacé.
   - Utilisée par `addTransaction` et par `reverserCotisations`, un appel par organisme.
2. `payer_bulletin(p_societe uuid, p_bulletin uuid, p_attendu jsonb, p_transaction jsonb, p_ecritures jsonb) returns bigint`
   - `SELECT … FROM bulletins_paie WHERE id = … AND societe_id = … FOR UPDATE`.
   - Statut différent de `valide` : `BULLETIN_DEJA_PAYE`, rien n'est fait.
   - `p_attendu` contient les montants sur lesquels le navigateur a calculé : `net_a_payer`, `brut`, `cnss_sal`, `amu_sal`, `irpp`, `retenues_diverses`, `cnss_pat`, `amu_pat`, `employe_id`, `mois`, `annee`. Si une seule valeur diffère de la ligne verrouillée : `BULLETIN_MODIFIE` (« Bulletin modifié depuis son affichage : rechargez la page »). La table n'a pas de colonne de version ; ces montants sont exactement ce qui sert au calcul.
   - La dépense doit être de type `d` avec un montant égal à `−net_a_payer` lu en base (dépenses signées), sinon `BULLETIN_MODIFIE`.
   - Les écritures doivent être exactement celles de `ecrituresPaie` pour ce bulletin (`_verifier_ecritures_paie`), sinon `ECRITURES_PAIE_INVALIDES`. Elles reçoivent `bulletin_id = p_bulletin`.
   - Si l'utilisateur n'a pas de droit comptable (service GRH), les écritures passent par `_inserer_ecritures_paie_grh` : voir `2026-11-30-droits-ecritures.md`.
   - Ensuite : statut `paye` et `paid_at = now()`, transaction du net, écritures de paie. L'e-mail reste envoyé par le navigateur après le succès.
3. `mouvement_stock(p_societe uuid, p_mouvement jsonb) returns bigint`
   - Verrouille l'article (société, non supprimé), sinon `ARTICLE_INTROUVABLE`.
   - Applique `_appliquer_mouvement`, qui refuse avec `STOCK_INSUFFISANT`.
   - Met à jour le stock et le PMP.
   - Pour un ajustement, ajoute l'écart au motif au même format que `libelleEcart`.
   - Insère le mouvement avec l'activité de l'article.
   - Elle est utilisée par `addMouvementStock` et `mouvementsFacture` à la place de `enregistrerMouvement`. La suppression d'un mouvement (`annulerMouvement`) ne change pas dans ce lot.
4. `achat_stock(p_societe uuid, p_transaction jsonb, p_mouvement jsonb, p_ecritures jsonb) returns bigint`
   - Insère la transaction, puis le mouvement d'entrée lié (`transaction_id` = l'identifiant créé) par la même logique interne que `mouvement_stock`.
   - Insère ensuite les écritures `AC-{id}` et `TR-{id}`.
5. `transferer_stock(p_societe uuid, p_article_source bigint, p_activite_destination uuid, p_quantite numeric, p_date date, p_motif_sortie text, p_motif_entree text, p_reference text) returns void` (motifs préparés par le navigateur avec les noms d'activités, comme `mouvementsTransfert`)
   - Verrou transactionnel `pg_advisory_xact_lock` sur (société, activité de destination, référence de l'article source) : deux transferts simultanés ne peuvent pas créer chacun un article de destination.
   - Destination recherchée **en base** : même société, même activité de destination, même référence, non supprimée. Si plusieurs articles correspondent : `DESTINATION_AMBIGUE`, avec un message invitant à fusionner les doublons. Aucune contrainte d'unicité n'est ajoutée dans ce lot : des doublons peuvent déjà exister.
   - Aucun article trouvé : on le crée en copiant les champs descriptifs de la source, avec un stock à 0.
   - Les deux articles sont verrouillés par identifiant croissant.
   - Sortie de la source, puis entrée dans la destination au PMP de la source lu sous verrou.
   - `mouvementsTransfert` côté client n'est plus utilisé pour le calcul : il sert seulement aux tests de non-régression du libellé.
6. `valider_inventaire(p_societe uuid, p_date date, p_reference text, p_lignes jsonb) returns int` (motif « Inventaire <référence> (écart : …) »)
   - `p_lignes` : `[{article_id, physique}]`.
   - Refus `INVENTAIRE_INVALIDE` si un identifiant est répété, ou si une quantité est absente, négative ou non numérique.
   - Les articles sont verrouillés par identifiant croissant.
   - L'écart est calculé sur le stock **lu en base**. Un ajustement n'est créé que si l'écart est non nul.
   - Retourne le nombre d'ajustements. Tout ou rien.
7. `ajouter_immobilisation(p_societe uuid, p_immobilisation jsonb, p_ecritures jsonb) returns bigint` (liste vide si l'utilisateur ne passe pas d'écriture) : insère l'immobilisation, puis l'écriture d'acquisition `IM-{id}`.
8. `ceder_immobilisation(p_societe uuid, p_immobilisation bigint, p_patch jsonb, p_ecritures jsonb) returns void`
   - Verrouille l'immobilisation.
   - Statut `actif` : il passe à `cede` avec le patch.
   - Statut déjà `cede` : on n'y touche pas, et la fonction sert à **reprendre** les pièces manquantes d'une cession ancienne ou incomplète. Autre statut : `IMMOBILISATION_NON_ACTIVE`.
   - Pour chaque pièce, on cherche une écriture de même société, même activité et même `numero_piece` :
     - absente : elle est créée ;
     - présente avec le même journal et les mêmes `lignes` : elle est conservée telle quelle (comportement actuel de l'écran, qui saute les pièces existantes) ;
     - présente avec un contenu différent : `PIECE_DIVERGENTE` avec le numéro de pièce. Rien n'est écrit, et le message demande de vérifier cette pièce dans le journal.

## Côté application
- `src/data/operations.repo.ts` (nouveau) : une fonction par RPC, qui prépare les paramètres et appelle `supabase.rpc(...)`.
- Types : les 8 fonctions sont ajoutées à `Functions` dans les types `Database` (`src/integrations/supabase/types.ts`), pour que `supabase.rpc` soit typé.
- `useEbeneStoreRemote.ts` :
  - `addTransaction`, `addEntreeStockAchat`, `transfererStock`, `addMouvementStock`, `mouvementsFacture` et `addImmobilisation` appellent ces RPC.
  - Ces opérations ne renvoient plus que `"ok"` ou `"echec"`.
  - On supprime les compensations, les avertissements « dépense sans entrée en stock » et « sortie sans entrée », et `CompensationStockEchouee` : ces cas ne peuvent plus arriver.
  - `reverserCotisations` **garde `"incomplet"` au niveau du lot**. Chaque organisme est atomique, mais un lot peut réussir pour certains organismes et échouer pour d'autres. Le message et le garde-fou `reversementEnAttente` du lot précédent sont conservés, et seuls les organismes en échec sont à reprendre.
  - Les signatures des rappels dans `Index.tsx` ne changent pas : le type `Resultat` reste le même.
- `useBulletinsPaie.ts` :
  - `payerBulletin` appelle `payer_bulletin` en envoyant `p_attendu`, tiré du bulletin affiché.
  - Le retour reste `{ paye, comptaComplete }`, avec désormais `comptaComplete === paye`.
  - L'état React local passe à `paye` seulement après le succès.
  - Messages dédiés pour `BULLETIN_DEJA_PAYE` et `BULLETIN_MODIFIE`. Cela corrige la limite du lot précédent.
- `Immobilisations.tsx` :
  - La cession et la reprise des pièces manquantes d'une cession appellent `ceder_immobilisation`.
  - Les dotations restent une écriture par pièce, déjà atomique.
- `Stock.tsx` (inventaire) : un seul appel à `valider_inventaire`. La reprise ligne par ligne du lot précédent est retirée.
- Après chaque RPC, on invalide les caches TanStack Query concernés : transactions, écritures, articles, mouvements, immobilisations, bulletins.
- Le journal d'audit côté client (`log(...)`) est conservé après le succès.
- `messageErreur` traduit les nouveaux codes. Sur `PGRST202` (fonction absente du serveur), le message est « Fonction indisponible sur le serveur : la mise à jour de la base n'est pas encore appliquée ».

## Mise en production
- Je n'applique pas la migration : c'est vous qui le faites.
- Ordre :
  1. appliquer la migration sous son numéro de fichier ;
  2. pousser l'application.
- Pas de retour silencieux à l'ancien chemin.
- Les applications Windows et Android non mises à jour continuent d'utiliser l'ancien chemin (insertions directes). Il reste autorisé par les politiques RLS, donc rien ne casse pour elles.

## Vérifications
- **SQL avant application**, sur la prod dans `BEGIN … ROLLBACK`, avec `set_config('role','authenticated')` et les `request.jwt.claims` d'un utilisateur de la société TEST, sur des données TEST :
  - Chaque fonction réussit et crée exactement les lignes attendues.
  - Un échec au milieu ne laisse aucune ligne. On provoque l'échec par :
    - une écriture datée dans l'exercice clos 2025 ;
    - une pièce en doublon (index unique) ;
    - un stock insuffisant.
    
    Les déclencheurs « quatre yeux » portent sur les `UPDATE` : ils ne servent pas à ce test.
  - Bulletin déjà payé → `BULLETIN_DEJA_PAYE`. Montant attendu différent → `BULLETIN_MODIFIE`. Aucune ligne n'est créée dans les deux cas.
  - Un `societe_id` différent dans une ligne → `SOCIETE_INCOHERENTE`.
  - Article supprimé ou d'une autre société → `ARTICLE_INTROUVABLE`.
  - Inventaire avec identifiant répété ou quantité négative → `INVENTAIRE_INVALIDE`.
  - Transfert vers une activité où la référence existe deux fois → `DESTINATION_AMBIGUE`.
  - Cession déjà faite avec une pièce identique → conservée ; avec une pièce différente → `PIECE_DIVERGENTE`.
  - Utilisateur sans droit sur le module (rôle employé) → refus par RLS.
  - `anon` ne peut pas exécuter.
  - Effet connu du `ROLLBACK` : les séquences d'identifiants techniques avancent et laissent des trous dans les `id`. C'est sans effet, car les numéros de pièce et de facture viennent de tables de compteurs, qui sont annulées avec le reste. Je le vérifierai en lisant `prochain_numero` avant et après.
- **`_appliquer_mouvement`** : mêmes cas que `src/lib/stock.test.ts` (entrée et PMP, sortie, sortie trop grande, ajustement), vérifiés en SQL dans le `ROLLBACK`.
- **Concurrence**, à l'écran sur TEST après application de la migration : deux onglets paient le même bulletin et valident le même inventaire. Un seul réussit, et l'autre affiche le message dédié. On n'utilise pas de branche Supabase : elle est payante et rejoue tout l'historique.
- **Vitest** :
  - `operations.repo` : paramètres, jeton `{id}`, `p_attendu`, traduction des codes et de `PGRST202` ;
  - store : chaque opération appelle la bonne RPC, sans aucune compensation ; reversement mixte → `"incomplet"`, avec les organismes réussis exclus de la reprise ;
  - `payerBulletin` : messages dédiés, et état local inchangé en cas d'échec.
- `tsc`, `eslint`.
- **À l'écran**, sur TEST, après application de la migration : une dépense, une entrée de stock avec achat, un transfert, un inventaire, et un paiement de bulletin avec votre accord explicite.

## Hors périmètre
- Suppression et annulation de mouvements, factures (validation, annulation, paiement) et devis : inchangés.
- Porter les calculs comptables en SQL : non.
- Contrainte d'unicité des articles (référence, activité) : il faut d'abord fusionner les doublons existants. C'est un lot séparé.
- Relance après une réponse réseau perdue pour les créations sans état (transaction, achat, immobilisation) : le risque de doublon est le même qu'aujourd'hui. Il faudrait une clé d'idempotence et une table, ce qui fera un lot séparé si vous le souhaitez.

## Risques
- Le jeton `{id}` : une pièce sans remplacement est refusée.
- Un écart de PMP entre TypeScript et SQL : tests croisés sur les mêmes cas, avec le même arrondi.
- Les déclencheurs (exercice clôturé, index des pièces) s'appliquent maintenant à toute l'opération. Une écriture refusée fait échouer l'ensemble : l'utilisateur voit un refus là où il voyait un succès partiel. C'est voulu.
- `PIECE_DIVERGENTE` peut apparaître sur des cessions anciennes corrigées à la main. Le message nomme la pièce pour qu'on la vérifie.
