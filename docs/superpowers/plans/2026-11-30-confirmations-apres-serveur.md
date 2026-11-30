# Confirmations après réponse du serveur : stock, immobilisations, GRH, taux, paie

## Objectif
Suite du lot `4688f8b` (journal et saisie d'écritures). Partout ailleurs où l'application affiche « enregistré » avant la réponse du serveur, on attend la réponse. Le succès n'est annoncé que si le serveur a accepté. Le formulaire garde la saisie en cas d'échec et le bouton est bloqué pendant l'attente. Les échecs d'écritures automatiques ne sont plus jamais silencieux. Aucune migration, aucun droit, aucune fonction Edge dans ce lot.

Deux relectures par Codex ont montré que plusieurs opérations enchaînent des enregistrements qui ne sont pas dans une même transaction en base :
- paiement de bulletin + dépense + écritures ;
- achat stock + mouvement + écritures ;
- transfert ;
- cession + écritures ;
- inventaire.

Côté navigateur, on ne peut ni tout annuler proprement, ni empêcher à coup sûr deux postes d'agir en même temps. Ce lot fait donc ce qui est sûr côté navigateur. La garantie complète (tout ou rien, en une seule fonction SQL) est le **lot suivant**, décrit à la fin, avec migration.

## Ce que fait ce lot

### Résultat des enregistrements
- Type partagé, exporté depuis le store : `type Resultat = "ok" | "incomplet" | "echec"`.
  - `"echec"` : l'opération principale a été refusée ; erreur affichée.
  - `"incomplet"` : l'opération principale est faite, mais un effet secondaire manque ou est incertain. Un avertissement durable s'affiche (`toast.error`, `duration: Infinity`) et dit précisément quoi vérifier ou saisir (numéros de pièce, référence de la dépense). Ne pas relancer l'opération.
  - `"ok"` : tout est fait.
- `src/hooks/useEbeneStoreRemote.ts` :
  - retournent `Promise<Resultat>` : `addTransaction`, `addEntreeStockAchat`, `transfererStock`, `addImmobilisation`, `reverserCotisations` ;
  - retournent `Promise<boolean>` (pas d'effet secondaire) : `addMouvementStock` (au lieu de `0`), `addArticle`, `updateArticle`, `addFournisseur`, `updateFournisseur`, `updateImmobilisation`, `addEmploye`, `updateEmploye`, `ajouterTaux`.
  - Aucune de ces fonctions ne lève d'exception.
- Effets secondaires attendus au lieu d'être lancés en arrière-plan (`Promise.allSettled`), avec un avertissement durable en cas d'échec. Il n'y a plus de `console.warn` seul ni de `.catch(() => undefined)` sur une écriture :
  - écritures automatiques de `addTransaction` ;
  - écritures de `addEntreeStockAchat` ;
  - écriture d'acquisition de `addImmobilisation` ;
  - compensations (retrait de la dépense d'un achat dont le mouvement échoue, entrée de retour d'un transfert dont l'entrée échoue).
- Compensation qui échoue : résultat `"incomplet"`, jamais `"echec"`. L'avertissement nomme ce qui subsiste, par exemple « Dépense AC-… créée sans entrée en stock : supprimez-la dans la trésorerie » ou « Sortie de stock … sans entrée correspondante : corrigez par un ajustement ». Le formulaire se ferme, ce qui évite un rejeu qui doublerait l'effet.
- Les types qui décrivent ces fonctions (type du store, props des composants, rappels dans `Index.tsx`) suivent. Un rappel qui renvoie une promesse là où `void` est attendu passe la compilation sans erreur. Chaque signature est donc vérifiée **à la main**, en plus de `tsc`. Cela inclut le rappel des taux dans `Index.tsx` (vers la ligne 476).

### Transitions conditionnées au statut (empêchent les doublons entre deux postes)
- `useBulletinsPaie.ts`
  - `validerBulletin` : `.eq("statut", "brouillon")` et `.select("id")`. Si aucune ligne n'a changé, `false` avec le message « Bulletin déjà validé, payé ou modifié ailleurs : rechargez la page ». Un bulletin payé ne peut plus être remis à `valide`.
  - `payerBulletin` : `.eq("statut", "valide")` et `.select("id")`. Si aucune ligne n'a changé, on ne lance ni dépense, ni écritures, ni e-mail. Sinon, on attend la dépense (`addTransaction`, `Resultat`) et les écritures (`addEcriture`, `boolean`).
  - `payerBulletin` retourne `{ paye: boolean; comptaComplete: boolean }`. `BulletinsPaie.tsx` affiche le succès si les deux sont vrais, l'avertissement durable « payé, mais comptabilité incomplète (pièces …) » si `paye` seul est vrai, et l'erreur sinon.
- Immobilisations, cession : la mise à jour ne passe à `cede` que si l'immobilisation est encore `actif`. C'est une condition ajoutée dans le dépôt pour cette transition, sous forme d'un paramètre facultatif de statut attendu sur `update` ; les autres appels ne changent pas. Ensuite, chaque pièce de cession absente de `piecesExistantes` est créée et attendue. En cas d'échec, l'avertissement durable liste les pièces manquantes à saisir dans le journal. Il n'y a pas de bouton de reprise dans ce lot : la reprise automatique viendra avec la fonction SQL du lot suivant. Sans droit d'écriture comptable, le même avertissement liste les pièces que la comptabilité doit saisir.
- Dotations : une pièce n'est ajoutée à `piecesPassees` qu'après confirmation de son écriture. Les pièces en échec restent proposées au clic suivant ; l'index unique sur les pièces empêche tout doublon en base.

### Lots (plusieurs lignes)
- Import de salariés (`ImportEmployesExcel.tsx`) : les lignes acceptées sont retirées de la liste à importer. Le message donne le nombre importé et le nombre en échec. La fenêtre ne se ferme que si tout a réussi, et un second clic n'envoie que les lignes restantes.
- Inventaire (`Stock.tsx`) : chaque ajustement confirmé est retiré du lot à soumettre (identifiants d'articles confirmés gardés dans un état). Un second clic n'envoie que les articles en échec, sans recalcul des lignes déjà faites. « Inventaire validé — N ajustement(s) » s'affiche seulement si tous ont réussi. Sinon : « N sur M enregistrés, K en échec (articles …) : relancez la validation ».
- Reversement des cotisations : chaque transaction est attendue. Un lot entièrement refusé et un lot mixte sont distingués. Le message nomme les organismes en échec (« CNSS, IRPP non saisis : saisissez-les en dépense ») et ceux dont la compta est incomplète. Le bouton de `Fiscalite.tsx` est désactivé pendant l'envoi, et le garde-fou existant `reversementEnAttente` est conservé après l'envoi.

### Formulaires
Pour chaque formulaire ci-dessous :
- le bouton d'enregistrement est désactivé avec `Loader2` pendant l'attente ;
- le formulaire ne se vide et ne se ferme que sur `true`, `"ok"` ou `"incomplet"` ;
- le toast de succès n'apparaît que sur `true` ou `"ok"`.

Formulaires concernés :
- `Comptabilite.tsx` : transaction (recette / dépense).
- `Stock.tsx` : article, mouvement simple, transfert, entrée avec achat, fournisseur (création et modification).
- `Immobilisations.tsx` : ajout.
- `GRH.tsx` : création et modification d'un salarié, et rattachement du compte salarié. Si `updateEmploye` échoue après la création du compte, le message est « Compte créé pour … mais pas rattaché à la fiche : relancez la création du compte ». La fonction Edge renvoie alors `already_existed` avec l'identifiant, sous réserve de son contrôle de rattachement à la société.
- `TauxHistoriqueDialog.tsx`.

### Dépôts
`articles.repo.ts`, `fournisseurs.repo.ts`, `immobilisations.repo.ts` et `employes.repo.ts` détectent déjà la mise à jour sans ligne (`.select().single()` lève une erreur de cardinalité). On ne les change pas, sauf le paramètre facultatif de statut attendu sur `immobilisations.repo.ts` (cession). `messageErreur` traduit l'erreur de cardinalité PostgREST (`PGRST116`) en « Élément introuvable ou déjà modifié ailleurs : rechargez la page ».

## Tests
- `npx.cmd vitest run`, `npx.cmd tsc --noEmit -p tsconfig.app.json`, `npx.cmd eslint` sur les fichiers modifiés.
- Store :
  - `addTransaction` : `"echec"` si la transaction est refusée ; `"incomplet"` et avertissement durable avec le numéro de pièce si une écriture est refusée ; jamais de `toast.success` dans ces cas.
  - `addEntreeStockAchat` : mouvement refusé et retrait de la dépense refusé → `"incomplet"`, avertissement durable avec la référence de la dépense.
  - `transfererStock` : entrée refusée et retour refusé → `"incomplet"`, avertissement durable.
  - `reverserCotisations` : lot mixte → pas de succès, organismes en échec nommés ; lot entièrement refusé → `"echec"`.
- `useBulletinsPaie` :
  - `payerBulletin` : zéro ligne changée → ni transaction, ni écriture, ni e-mail ; écriture refusée → `{ paye: true, comptaComplete: false }` ; bulletin refusé → `addTransaction` jamais appelé.
  - `validerBulletin` : zéro ligne (bulletin déjà payé) → `false`.
- Écrans :
  - Stock : article refusé → formulaire ouvert, saisie intacte, pas de succès, bouton désactivé pendant l'attente ; inventaire : second clic après un succès partiel → seuls les articles en échec sont renvoyés.
  - Import salariés : second clic après un succès partiel → seules les lignes restantes.
  - Immobilisations : cession refusée → aucune écriture lancée ; dotation refusée → reproposée au clic suivant.
  - Taux : refus → formulaire ouvert.
  - Bulletins : compta incomplète → avertissement, pas de succès.
  - GRH : rattachement refusé → message « pas rattaché », pas de succès.

## Lot suivant (non fait ici, avec migration, à valider à part)
Des fonctions SQL atomiques (`SECURITY DEFINER`, droits vérifiés à l'intérieur) remplaceront les enchaînements côté navigateur :
- `payer_bulletin` : statut, dépense et écritures en une seule transaction ;
- `achat_stock` : dépense, mouvement, stock et écritures ;
- `transferer_stock` ;
- `ceder_immobilisation` : statut et écritures, avec reprise des pièces manquantes ;
- `valider_inventaire` : ajustements calculés sur le stock lu en base.

Ce sont ces fonctions qui donneront la garantie « tout ou rien », y compris entre deux postes.

## Risques
- Nombreuses signatures modifiées : vérification manuelle des rappels en plus de `tsc`.
- Transitions conditionnées : un bulletin déjà payé ou une immobilisation déjà cédée renverront désormais un message au lieu d'un faux succès. C'est voulu.
- Les rôles GRH et comptabilité sont distincts. À l'écran, tester la paie avec un compte de chaque rôle sur la société TEST.
