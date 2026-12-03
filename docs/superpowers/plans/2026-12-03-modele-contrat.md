# Modèle de contrat de travail par société

**Demande (03/12/2026)** : « Il faut que chaque entreprise ou société ait la possibilité d'éditer ses contrats. » L'utilisateur a choisi un **modèle par société** : chaque société adapte le texte des articles et ajoute ses clauses, et tous ses contrats l'utilisent ensuite.

## Existant
- `src/components/ebene/grh/ContratGenerator.tsx` produit le contrat d'un employé (aperçu A4, export PDF et Word). En-tête, parties, chiffres clés, signatures et pied sont générés. Les **7 articles** viennent des clés i18n `grh_contrat.art1` à `art7_body` (`src/i18n/locales/fr.ts`, `en.ts`), identiques pour toutes les sociétés.
- L'article 2 change selon le type de contrat (`art2_body_cdd`, `art2_body_essai`, `art2_body_cdi`). L'article 3 ajoute une liste d'indemnités selon la fiche.
- `societe_config.mention_contrat` est saisi dans Paramètres société mais **n'est affiché nulle part** (défaut existant).
- `societe_config` : mise à jour permise à l'admin général et à l'admin ayant accès à la société (politique « Update societe_config »). `GRANT ALL` déjà en place pour `authenticated`. Le déclencheur `verrou_apparence_societe` ne concerne que l'apparence.

## Conception
- **Stockage** : nouvelle colonne `societe_config.modele_contrat jsonb`, nulle par défaut. Nulle = modèle par défaut (texte actuel). Pas de nouvelle table, pas de nouvelle politique.
- **Forme** : tableau d'articles `[{ "titre": string, "texte": string }]`. Le numéro « Article N — » est ajouté à l'affichage selon la position, il n'est pas stocké.
- **Variables** : écrites `{{nom}}` dans le texte, remplacées à l'impression par les données de l'employé, en gras :
  `employe`, `poste`, `qualification`, `categorie`, `echelon`, `date_embauche`, `date_fin`, `duree` (la phrase actuelle de l'article 2 selon CDI / CDD / essai), `salaire`, `sursalaire`, `indemnites` (liste actuelle de l'article 3, une ligne par élément), `num_cnss`, `cnss_salarie`, `cnss_employeur`, `amu_salarie`, `amu_employeur`.
  Une variable inconnue reste affichée telle quelle (`{{xxx}}`), pour que la faute de frappe se voie à l'aperçu.
- **Texte brut** uniquement : rendu comme texte React, chaque saut de ligne saisi rendu par un `<br>` explicite (conservé dans le `.docx` et le `.doc` de secours), jamais comme HTML. Pas d'injection possible.
- **Modèle par défaut** : construit à partir des textes actuels (mêmes phrases, mêmes chiffres), avec les variables ci-dessus. Un contrat d'une société sans modèle reste identique à aujourd'hui, à la mise en forme du gras près.
- **Un seul modèle pour tous les types de contrat** : la différence passe par `{{duree}}`, qui reprend exactement le comportement actuel : CDD avec date de fin → phrase CDD ; essai → phrase essai ; tous les autres cas (CDI, stage, intérim, CDD sans date de fin) → phrase CDI. Ce repli historique est conservé tel quel (données prod : 11 CDI, 1 CDD avec date de fin).
- **`mention_contrat`** : affichée sous le dernier article, si elle est remplie (correction du défaut existant, une ligne). Aucune société ne l'a remplie en prod (0 sur 7) : aucun contrat existant ne change.
- **Changement de société** :
  - Paramètres société : le brouillon est rattaché à son `societe_id`, réinitialisé au changement de société, et l'enregistrement est bloqué tant que `societeConfig.societe_id` ne correspond pas à la société courante.
  - GRH : `contrat` devient `{ employe, societeId }` (société courante au moment du clic). `ContratGenerator` n'est rendu que si `societeId === currentSociete?.id` ; il se ferme donc au changement de société. Il reçoit `societeId` et désactive Imprimer, PDF et Word si `societeConfig` est chargée pour une autre société.
  - Si `societeConfig` est nulle (absente ou illisible), le contrat utilise le modèle par défaut, comme aujourd'hui : pas de blocage indéfini.
  - Le même défaut possible pour le bulletin de paie (même schéma d'état dans `GRH.tsx`) est hors périmètre, signalé à part.
- **Écrasement** : `modele_contrat` n'est envoyé dans l'`update` que s'il a été modifié ou réinitialisé dans la page.

## Changements
1. **Migration** `supabase/migrations/20261203120000_modele_contrat.sql` :
   - fonction `public.modele_contrat_valide(m jsonb) returns boolean`, `language sql immutable`, `set search_path = ''` : vraie si `m` est nul ; sinon `m` doit être un tableau (tester `jsonb_typeof` dans un `CASE` avant `jsonb_array_length`) de 1 à 40 éléments, chaque élément un objet dont `titre` et `texte` sont des chaînes (`titre` ≤ 200 caractères, `texte` ≤ 10 000), et le tout ≤ 100 000 octets ; le résultat est toujours un booléen explicite (`coalesce(…, false)`), jamais NULL ; longueurs en `char_length`, alignées côté formulaire sur `[...texte].length` (caractères, pas unités UTF-16) ;
   - `revoke all on function … from public` puis `grant execute … to authenticated, service_role` ;
   - `alter table public.societe_config add column modele_contrat jsonb constraint modele_contrat_forme check (public.modele_contrat_valide(modele_contrat))`.
   Pas de GRANT de table supplémentaire (déjà accordée). Mise à jour manuelle de `src/integrations/supabase/types.ts` (Row / Insert / Update, et la fonction).
   **Ordre de mise en ligne** : migration appliquée avant le push, sinon l'enregistrement des paramètres échoue sur une colonne inconnue.
2. **`src/lib/modeleContrat.ts`** (nouveau, logique pure) :
   - `type ArticleContrat = { titre: string; texte: string }` ;
   - `VARIABLES_CONTRAT` : liste des noms et libellés (aide à la saisie) ;
   - `modeleParDefaut(t)` : les 7 articles actuels, titres sans « Article N — » ;
   - `lireModele(valeur: unknown): ArticleContrat[] | null` : mêmes règles que `modele_contrat_valide` (sinon null → défaut) ; le formulaire applique ces règles avant l'enregistrement et affiche l'erreur ;
   - `decouperTexte(texte, valeurs): ({ texte } | { variable, valeur })[]` : segments à afficher, pour mettre les valeurs en gras sans HTML.
3. **`ContratGenerator.tsx`** : la zone des articles 1 à 7 est remplacée par une boucle sur `lireModele(societeConfig.modele_contrat) ?? modeleParDefaut(t)`. Le reste du document ne change pas. `{{indemnites}}` produit la liste à puces actuelle, dans un `<ul>` séparé du paragraphe (un article dont le texte contient `{{indemnites}}` est rendu en paragraphe, liste, paragraphe). Ajout de `mention_contrat` en fin d'articles.
4. **`src/components/ebene/parametres/ModeleContratEditor.tsx`** (nouveau) et **`ParametresSociete.tsx`** : une carte « Modèle de contrat de travail » :
   - pour chaque article : titre (Input), texte (Textarea), boutons monter, descendre, supprimer ;
   - « Ajouter un article » ; « Rétablir le modèle par défaut » (remet la colonne à null, après confirmation) ;
   - liste des variables disponibles, cliquables pour les insérer à la position du curseur ;
   - enregistré par le bouton existant de la page (`modele_contrat` ajouté à l'`update`). Un modèle identique au défaut est enregistré à null.
   - un article sans titre ni texte est retiré à l'enregistrement ; au moins un article reste.
5. **i18n** : libellés de la carte en `fr.ts` et `en.ts`.
6. **Tests** :
   - `modeleContrat.test.ts` : défaut à 7 articles avec `{{poste}}` et `{{duree}}` ; `decouperTexte` remplace une variable connue, laisse une inconnue telle quelle, gère deux variables collées ; `lireModele` rejette un objet, un tableau vide, un article sans `texte` ;
   - `modeleContrat.test.ts` : `{{duree}}` pour CDD avec fin, CDD sans fin, essai, CDI, stage, intérim ;
   - parité du modèle par défaut en français et en anglais : pour un employé complet puis un employé sans qualification, sans sursalaire, sans n° CNSS, le texte rendu de chaque article est identique au texte actuel (tags `<Trans>` retirés, fragments conditionnels `qualification`, `sursalaire`, `num_cnss` vides ou remplacés comme aujourd'hui) ;
   - limites : un titre de 200 caractères avec accents et emoji est accepté, 201 refusé, côté formulaire et SQL ;
   - `ContratGenerator` : sans modèle, le texte de l'article 1 actuel apparaît ; avec un modèle personnalisé, un article ajouté apparaît numéroté, et `{{duree}}` donne la phrase CDD pour un CDD.

## Droits
Décision : le modèle suit **exactement les règles existantes de `societe_config`**, sans règle propre.
- Écriture : admin général, admin de la société, et cabinet ayant le niveau d'écriture `parametres` sur le dossier (politique cabinet existante, comme pour les mentions et l'adresse). La page Paramètres reste réservée aux admins dans l'interface.
- Lecture : quiconque lit `societe_config`. Un utilisateur (ou cabinet) qui a la GRH sans lire la configuration imprime avec le modèle par défaut, comme il imprime déjà aujourd'hui sans logo ni coordonnées.

## Hors périmètre
- Un modèle distinct par type de contrat, l'historique des versions du modèle, l'archivage des contrats signés.
- La mise en forme riche (gras, listes) dans le texte saisi.

## Vérifications
- `npx.cmd vitest run`, `npx.cmd tsc --noEmit -p tsconfig.app.json`, `eslint` sur les fichiers modifiés, `npx.cmd vite build`.
- Migration appliquée par l'utilisateur. Contrôle préalable dans `BEGIN … ROLLBACK` : la contrainte refuse `'{}'`, `'[]'`, `'[{}]'`, `'[null]'`, `'[{"titre":1,"texte":"b"}]'`, `'[{"titre":"a"}]'`, accepte `'[{"titre":"a","texte":"b"}]'`.
- Droits, dans `BEGIN … ROLLBACK` avec `set local role authenticated` et `request.jwt.claims` : l'admin de TEST peut écrire `modele_contrat` ; un membre non admin ne le peut pas ; un utilisateur d'une autre société ne voit ni ne modifie la ligne de TEST ; un cabinet ayant accès au dossier suit les règles `parametres` existantes.
- À l'écran sur TEST : contrat d'un employé sans modèle (identique à aujourd'hui), puis modèle modifié (article ajouté, variable insérée, article supprimé), contrat CDD et CDI, contrat long sur deux pages avec sauts de ligne et indemnités, export PDF et Word (sauts de ligne conservés dans le DOCX), changement de société pendant l'édition des paramètres et avec un contrat ouvert, « Rétablir le modèle par défaut ».
