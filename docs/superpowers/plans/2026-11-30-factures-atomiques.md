# Factures et suppression de mouvement : opérations atomiques

## Constat
Après le lot `64f4853`, plusieurs opérations enchaînent encore des écritures en base depuis le navigateur. Elles sont lancées sans attendre (`void … .then`) et peuvent s'arrêter au milieu. Toutes sont dans `src/hooks/useEbeneStoreRemote.ts`.

| Opération | Étapes aujourd'hui | État possible après un échec au milieu |
|---|---|---|
| `validerFacture` | statut validé → écriture VE → sorties de stock une par une | facture validée sans vente ou sans sortie de stock |
| `marquerPayee` | recette → facture payée (sinon recette retirée) → VE si absente + règlement BQ/CA + TVA OD | facture payée sans écriture de règlement |
| `annulerFacture` | statut annulée → contre-passations → recette à la corbeille → retours en stock | facture annulée, vente non contre-passée, stock non rendu |
| `convertirProforma` | numéro, date, statut → VE | facture définitive sans vente |
| `convertirDevisEnFacture` | création de la facture → devis converti | facture créée, devis toujours ouvert (seconde conversion possible) |
| `removeMouvementStock` | stock corrigé → mouvement supprimé (sinon stock réappliqué) → recette d'achat et écritures AC/TR | stock corrigé deux fois, ou achat sans mouvement |

Ces opérations travaillent aussi sur le cache du navigateur : écritures de vente et de règlement, sorties, contre-passations, retours en stock. Si la facture, une écriture ou un mouvement a changé ailleurs depuis le dernier chargement, le résultat est faux ou incomplet.

## Ce que fait ce lot
Six fonctions SQL `SECURITY INVOKER` : les droits et déclencheurs actuels s'appliquent sans changement (quatre yeux, encaissement d'une facture non validée, exercice clôturé, index des pièces). Chaque fonction réussit en entier ou ne laisse rien. Elles réutilisent les aides du lot précédent : `_verifier_societe`, `_inserer_transaction`, `_inserer_ecriture(s)` et `_mouvement_interne`. Aucune table ni aucun droit sur les tables ne change.

Le navigateur construit encore les écritures de vente et de règlement, avec `ecritureVenteFacture`, `ecrituresReglementFacture` et `avecCaisseAnnexe` ; la base vérifie d'abord que la facture n'a pas changé. La base calcule elle-même tout ce qui dépend de son état : les sorties de stock, les contre-passations, les retours en stock, la copie du devis et l'annulation d'un mouvement.

### Règles communes
- **Contrôle de version (`p_attendu`).** Quand le navigateur construit des écritures, il envoie aussi les champs de la facture qui les déterminent : `numero`, `client`, `date`, `annee`, `mois`, `lignes`, `reduction`, `avec_tva`, `total_ht`, `total_tva`, `total_ttc`, `taxe_sejour` et `activite_id`. La fonction les compare à la ligne verrouillée (`to_jsonb`). Au moindre écart : `FACTURE_MODIFIEE` (« rechargez la page »). C'est le principe de `payer_bulletin`. Les colonnes qui acceptent `NULL` sont normalisées de la même façon des deux côtés, comme le fait déjà le cache : `reduction` et `taxe_sejour` → `0`, `avec_tva` → `false`.
- **Ordre des verrous : facture → mouvement → article** (articles par identifiant croissant). Toute fonction qui touche un mouvement rattaché à une facture verrouille d'abord la facture, y compris `supprimer_mouvement`. Les quantités nettes sorties sont calculées après ce verrou. Une annulation et une suppression de sortie simultanées ne peuvent donc pas remettre deux fois la même quantité en stock.
- **Sorties de stock calculées en base.** Une aide `_sorties_facture(p_societe, facture)` part des lignes de la facture verrouillée (`articleId` avec `quantite > 0`, comme `quantitesParArticle`). Pour chaque article, elle calcule la quantité facturée moins ce qui est déjà sorti net pour cette facture, et ne passe que le reste par `_mouvement_interne`. Les articles sont parcourus par identifiant croissant. Chaque sortie reçoit :
  - le motif `Vente — facture <numéro> (<client>)` ;
  - le numéro de la facture comme référence ;
  - la date de la facture.

  Une proforma validée par l'ancienne version, dont le stock est déjà sorti, ne sort donc pas une seconde fois.
- **Écriture de vente obligatoire.** Une facture ordinaire doit avoir une écriture `VE-<numéro>` au journal VE : soit déjà en base et rattachée à la facture, soit présente une seule fois dans `p_ecritures`. Sinon : `PIECE_INVALIDE`. Une VE déjà en base n'est jamais insérée une seconde fois. Toute écriture envoyée doit porter `facture_id = p_facture`.
- **Écritures envoyées par le navigateur.** Chacune doit être équilibrée (total des débits égal au total des crédits) et porter l'une des pièces de cette facture : `VE-<numéro>`, `BQ-<numéro>`, `CA-<numéro>` ou `TVA-<numéro>`. Sinon : `PIECE_INVALIDE`.
- **Pas d'effet silencieux.** Chaque `UPDATE` et chaque `DELETE` qui doit toucher une ligne vérifie `ROW_COUNT`. Zéro ligne touchée donne `DROIT_INSUFFISANT` et annule tout : c'est le cas d'une ligne filtrée par une politique RLS. Le même contrôle est ajouté à l'aide existante `_mouvement_interne`, sur la mise à jour de l'article (`CREATE OR REPLACE` dans la nouvelle migration). Seules les tables qui ont `deleted_at` (factures, devis, transactions, articles) sont filtrées sur `deleted_at IS NULL`. `mouvements_stock` n'a pas cette colonne : ses lignes sont supprimées réellement.
- **Lignes masquées.** Une aide `SECURITY DEFINER` `_lignes_facture_masquees(p_societe, p_facture)` vérifie d'abord que l'appelant a accès à la société et peut annuler une facture (admin ou service comptable), sinon `42501`. Elle compte ensuite toutes les écritures et tous les mouvements de la facture, et renvoie seulement vrai ou faux : vrai si l'utilisateur ne les voit pas tous. Si elle renvoie vrai, l'annulation est refusée : `DROIT_INSUFFISANT`, avec le détail « certaines écritures ou mouvements de cette facture ne vous sont pas accessibles ».
- Les pièces existantes sont cherchées sur la clé de l'index unique : société, numéro de pièce et activité.

### Fonctions
Toutes prennent `p_societe uuid` en premier. Elles verrouillent la facture, le devis ou le mouvement (`FOR UPDATE`, ligne non supprimée), puis vérifient son état. Le message de l'erreur est le code, et le détail est un texte lisible.

1. **`valider_facture(p_societe, p_facture bigint, p_attendu jsonb, p_ecritures jsonb) → void`**
   - Refus : `FACTURE_INTROUVABLE`, `FACTURE_DEJA_VALIDEE`, `FACTURE_ANNULEE`, `FACTURE_MODIFIEE`.
   - Pose `statut_validation = 'valide'`.
   - Facture ordinaire : vente, puis sorties de stock calculées en base. Un stock insuffisant donne `STOCK_INSUFFISANT` et annule tout.
   - **Proforma : ni vente ni sortie de stock.** `p_ecritures` doit être vide. Voir la décision 1.
2. **`encaisser_facture(p_societe, p_facture, p_attendu, p_transaction jsonb, p_ecritures jsonb) → bigint`** (identifiant de la recette)
   - Refus : `FACTURE_DEJA_PAYEE` ; `FACTURE_NON_ENCAISSABLE` (proforma, annulée ou non validée) ; `FACTURE_MODIFIEE`.
   - La recette doit avoir `type = 'r'`, `source = 'facture'`, `facture_id = p_facture`, `montant = total_ttc` et `tresorerie` à `521` ou `571`. Les écritures doivent contenir la pièce de règlement `BQ-<numéro>` ou `CA-<numéro>`, selon la trésorerie.
   - Insère la recette, puis passe la facture à `payee` avec `transaction_id` et `compte_tresorerie`. Insère ensuite les écritures, et la VE seulement si elle manque.
3. **`annuler_facture(p_societe, p_facture, p_date date) → void`**
   - Refus : `FACTURE_DEJA_ANNULEE` ; `DROIT_INSUFFISANT` si des lignes sont masquées.
   - Pose `statut = 'annulee'` et `transaction_id = NULL`. Met la recette liée à la corbeille (`deleted_at = now()`, comme aujourd'hui).
   - **Contre-passations calculées en base.** Sont concernées les écritures de la facture qui ne sont pas en brouillon, qui ne sont pas elles-mêmes des `AN-…` et dont la contre-passation n'existe pas encore (même société, pièce `AN-<pièce>`, même activité). Chacune reçoit une écriture inverse, selon la règle de `contrePassation()` :
     - le même journal, la même activité et la même facture ;
     - la pièce `AN-<pièce>` et le libellé `Annulation — <libellé>` ;
     - le débit et le crédit inversés, et `base` changée de signe si elle existe ;
     - le statut `valide`, la date `p_date`, et l'année et le mois de `p_date`.
   - **Retours en stock calculés en base**, selon la règle de `retoursFacture()`. Pour chaque article, la base calcule la quantité nette sortie pour cette facture et, si elle est positive, la remet en stock :
     - les articles sont verrouillés par identifiant croissant ;
     - chaque retour est une entrée au PMP lu sous verrou, inscrit comme prix unitaire du mouvement ;
     - son motif est `Retour — annulation facture <numéro>`.
4. **`convertir_proforma(p_societe, p_facture, p_attendu, p_numero text, p_date date, p_ecritures jsonb) → void`**
   - Refus : `FACTURE_NON_PROFORMA`, `FACTURE_MODIFIEE`.
   - Pose `statut = 'en_attente'`, le numéro, la date, ainsi que l'année et le mois de la date (comme `factures.repo.update`).
   - Si la proforma est validée : la vente, construite par le navigateur avec le nouveau numéro et la nouvelle date, puis les sorties manquantes, comme dans `valider_facture`. Sinon, `p_ecritures` doit être vide.
5. **`convertir_devis(p_societe, p_devis bigint, p_numero text, p_date date) → bigint`** (identifiant de la facture)
   - Refus : `DEVIS_NON_CONVERTIBLE` si le devis est `refuse` ou `converti`, avec le statut en détail.
   - **La facture est copiée en base depuis le devis verrouillé** : client, lignes, réduction, TVA, totaux, activité et `activite_id`. Ce sont les champs que copie aujourd'hui `convertirDevisEnFacture`. Elle reçoit aussi `p_numero`, `p_date`, l'année et le mois de `p_date`, et le statut `en_attente`.
   - Passe ensuite le devis à `converti` avec `facture_id`.
6. **`supprimer_mouvement(p_societe, p_mouvement bigint) → void`**
   - Verrouille le mouvement, puis l'article. Calcule l'annulation selon la règle de `annulerMouvement()` :
     - **entrée** : refusée si le stock actuel est inférieur à la quantité. Sinon, le stock baisse de la quantité. Le PMP est recalculé sans cette entrée, avec le prix du mouvement (ou le PMP actuel s'il manque), au minimum 0 et arrondi à 4 décimales. Il reste inchangé si le stock tombe à 0 ;
     - **sortie** : le stock augmente de la quantité ;
     - **ajustement** : la base retire l'écart lu dans le motif, avec la même expression que `ecartAjustement` (espaces, espaces fines et virgule décimale acceptés). Elle refuse si le motif n'a pas d'écart ou si le stock deviendrait négatif.
   - Code de refus : `MOUVEMENT_NON_ANNULABLE`, avec la raison en détail.
   - Met l'article à jour et supprime le mouvement (suppression réelle, comme aujourd'hui).
   - Si le mouvement porte une transaction (`transaction_id`), la base vérifie qu'il s'agit d'une dépense de la même société, sinon `MOUVEMENT_NON_ANNULABLE`. Elle met cette dépense à la corbeille, sauf si elle y est déjà, puis supprime ses écritures `AC-<id>` et `TR-<id>` qui existent encore, avec l'activité de la dépense.
   - Chaque étape vérifie le nombre de lignes touchées. Un utilisateur sans droit de suppression obtient `DROIT_INSUFFISANT`, et rien ne change. Aujourd'hui, dans ce cas, le stock est corrigé alors que le mouvement reste en place.

Droits : `REVOKE` de `PUBLIC` et `anon`, et `GRANT EXECUTE` à `authenticated` sur les fonctions et les aides.

### Application (code écrit par Codex)
- `src/data/operations.repo.ts` : six méthodes, sur le modèle des méthodes existantes. `p_attendu` est construit par une petite fonction partagée, à partir de la facture du cache, avec les noms de colonnes de la base.
- `src/integrations/supabase/types.ts` : les six signatures.
- `src/lib/ebene-utils.ts` (`messageErreur`) : les nouveaux codes en français, avec le détail pour `MOUVEMENT_NON_ANNULABLE`, `DEVIS_NON_CONVERTIBLE` et `DROIT_INSUFFISANT`.
- `src/hooks/useEbeneStoreRemote.ts` :
  - `validerFacture`, `marquerPayee`, `annulerFacture`, `convertirProforma`, `convertirDevisEnFacture` et `removeMouvementStock` deviennent `async`. Elles attendent la fonction SQL, invalident les tables touchées, écrivent le journal d'audit et n'annoncent le succès qu'après la réponse du serveur. Elles renvoient `"ok" | "echec"`, sauf la conversion d'un devis, qui renvoie l'identifiant de la facture ou `null`.
  - Le contrôle `manquesStock` reste avant l'appel, mais seulement pour une facture ordinaire et seulement pour les articles présents dans le cache, afin de garder le message détaillé. C'est la base qui décide, à partir du stock réel et de ce qui est déjà sorti.
  - `passerVente`, `mouvementsFacture`, `sortiesFacture` et `retoursFacture` sont supprimés s'ils n'ont plus d'utilisateur. Leurs tests servent de référence pour les cas SQL.
- Composants :
  - `Factures.tsx` : le dialogue de paiement attend le résultat et reste ouvert en cas d'échec ;
  - `Factures.tsx` et `DevisSection.tsx` : les boutons Valider, Annuler et Convertir (proforma et devis) restent bloqués du clic jusqu'à la réponse, **réservation du numéro comprise** ;
  - `Index.tsx` : le relais de conversion du devis renvoie le résultat ;
  - `Stock.tsx` : la suppression d'un mouvement attend le résultat. Aucun nouvel écran.

## Décisions (validées par l'utilisateur le 30/11/2026, avec le contrôle léger à l'encaissement)
1. **Proforma et stock.** Aujourd'hui, valider une proforma sort les articles du stock sans passer de vente. Je propose de ne sortir le stock qu'à la conversion en facture, avec la vente. Il n'existe aucune proforma en base, et la règle des sorties manquantes évite toute double sortie.
2. **Suppression d'un mouvement.** La base la réserve à l'admin, mais l'écran montre le bouton à tout utilisateur qui valide le stock, dont le chef comptable. Je propose de ne montrer le bouton qu'à l'admin, comme le veut la base.
3. **Pas de numéro réservé dans la fonction.** Les numéros restent réservés avant l'appel, comme aujourd'hui. Un échec laisse donc un trou dans la suite, comme aujourd'hui.

## Tests
- **Vitest :**
  - `operations.repo` : paramètres de chaque appel, dont `p_attendu` ;
  - store, pour chaque opération : un seul appel à la fonction SQL, pas de compensation, message en cas d'échec, état inchangé ;
  - `messageErreur` : les nouveaux codes.
- **SQL sur la société TEST, dans des transactions annulées :**
  - validation avec stock insuffisant : rien ne change ;
  - double validation : refusée ;
  - encaissement refusé dans chacun de ces cas : facture non validée, mauvais montant, facture déjà payée ;
  - annulation d'une facture payée avec sortie de stock : contre-passations, recette à la corbeille, retour en stock ;
  - seconde annulation : refusée ;
  - conversion d'un devis déjà converti : refusée ;
  - suppression d'une entrée déjà consommée : refusée ;
  - suppression d'un ajustement sans écart : refusée ;
  - suppression d'une entrée d'achat : recette et écritures retirées ;
  - utilisateur sans droit d'écriture comptable : tout est annulé ;
  - utilisateur sans droit de suppression des mouvements (chef comptable) : `DROIT_INSUFFISANT`, stock inchangé ;
  - facture modifiée après chargement (montant ou lignes) : `FACTURE_MODIFIEE` ;
  - facture d'un exercice clôturé : refusée, rien ne change ;
  - pièce `AN-…` ou `VE-…` déjà présente : pas de doublon ;
  - proforma validée avec des sorties déjà faites, puis convertie : aucune sortie de plus ;
  - facture ancienne avec `reduction`, `avec_tva` ou `taxe_sejour` à `NULL` : acceptée ;
  - écriture déséquilibrée ou pièce étrangère à la facture : `PIECE_INVALIDE` ;
  - annulation et suppression d'une sortie de la même facture, dans deux sessions : la seconde attend la première, et la quantité n'est remise qu'une fois ;
  - entrée qui ramène le stock à 0 ;
  - entrée sans prix unitaire ;
  - ajustement dont l'écart est écrit avec une espace fine et une virgule.
- `tsc`, `eslint`.
- **À l'écran, sur TEST, après application de la migration** : valider, encaisser et annuler une facture avec un article en stock ; convertir un devis ; supprimer un mouvement.

## Ordre de mise en production
1. Appliquer `supabase/migrations/20261202120000_factures_atomiques.sql` (par vous).
2. Pousser l'application, puis demander aux utilisateurs de recharger. Les anciennes versions continuent de fonctionner, car aucune table ni aucun droit ne change. Mais tant qu'elles restent ouvertes, elles gardent leurs enchaînements en plusieurs étapes.
3. Contrôle, avant et après la bascule :
   - factures validées sans vente ;
   - factures payées sans règlement ;
   - factures annulées avec une écriture non contre-passée ;
   - devis convertis sans facture ;
   - devis encore ouverts pour lesquels une facture du même client, au même total TTC, a été créée après le devis (conversion inachevée) ;
   - factures validées dont les sorties de stock sont inférieures aux quantités facturées.

   Au 30/11/2026, en données réelles : aucun cas. Le seul cas trouvé est sur TEST (FAC-2026-005, annulée sans vente), sans conséquence.

## Hors périmètre
- Ces suppressions restent en plusieurs étapes, et feront un lot séparé :
  - la suppression d'une facture non engagée ;
  - la suppression d'une recette de facture, qui remet la facture en attente.
- La validation et le rejet d'une transaction avec ses écritures, ainsi que la constatation du stock : lot séparé.
- Suppression d'un mouvement rattaché à une facture : toujours possible, **sauf si la facture est annulée** (`MOUVEMENT_NON_ANNULABLE`). Sinon, le retour en stock déjà fait serait compté une seconde fois. Codex a relevé ce cas à la relecture du code.
- Préfixe `AN-` des contre-passations (anomalie 34) : inchangé.
- Les onglets restés ouverts sur l'ancienne version ne sont pas bloqués. Le risque est limité à la courte période de bascule et couvert par le contrôle ci-dessus.

## Remarque de Codex écartée en partie
Codex demande que la base recalcule toutes les pièces attendues à l'encaissement, dont l'OD `TVA-<numéro>` de la TVA sur services, avec ses montants et sa base, et qu'elle revérifie le contenu d'une VE ou d'une contre-passation déjà en base. Ce plan ne le fait pas. Il faudrait réécrire en SQL toute la ventilation de la TVA (`ventilationFacture` : biens, services, taxe de séjour, factures multi-activités). Or le contrôle de version garantit déjà que le navigateur calcule à partir de la facture en base, avec le code testé d'aujourd'hui. Et ces écritures sont insérées avec les droits du comptable, qui peut déjà saisir n'importe quelle écriture dans le journal. Ce plan ajoute seulement la vérification de l'équilibre et des numéros de pièce. Une pièce existante est reprise comme aujourd'hui, sans relecture de son contenu.

## Risques
- La contre-passation, l'annulation d'un mouvement, les retours et les sorties sont réécrits en SQL. Les tests SQL reprennent les cas des tests Vitest de `contrePassation`, `annulerMouvement`, `retoursFacture` et `sortiesFacture`.
- Les anciens rôles `saisie` et `comptable` ont l'écriture sur les factures, mais pas sur les écritures. Ces opérations leur sont refusées en entier au lieu de l'être à moitié. Aucun compte n'a ces rôles sans rôle comptable.

## Mise en production (01/12/2026)
- Migration `20261202120000_factures_atomiques.sql` appliquée. Les six fonctions existent, `anon` n'a pas `EXECUTE`.
- Application : web republié par Cloudflare Pages au push de `c64fd0f` ; Windows et Android publiés en version 2.6.5.
- Vérification à l'écran sur TEST (compte admin) : validation de FAC-2026-090 (vente passée, 2 ramettes sorties), encaissement en banque (recette et `BQ-`, sans vente en double), annulation (`AN-VE-`, `AN-BQ-`, recette à la corbeille, stock rétabli), conversion de DEV-2026-002 en FAC-2026-017, refus de supprimer la sortie d'une facture annulée, suppression du mouvement 251 (stock 19 → 20). Données laissées en place.
- Requêtes de contrôle (toutes sociétés, trois derniers jours) : aucune facture validée sans vente, payée sans règlement ou annulée non contre-passée ; aucun devis converti sans facture ; aucune sortie de stock manquante.
