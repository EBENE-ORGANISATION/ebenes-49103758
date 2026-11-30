# Appliquer les 10 conseils d'animation et d'ergonomie (vidéo du 30/11)

## Objectif
L'utilisateur a envoyé une vidéo de 10 conseils d'animation et d'ergonomie et demande de tous les appliquer à Ébène Suite (application et page d'accueil). L'interface change ; aucune donnée, aucun droit, aucune base. Un comportement change : dans le journal et la saisie d'écritures, la confirmation n'apparaît plus qu'après la réponse du serveur, et une modification qui ne touche aucune ligne est signalée comme un échec (conseil 10). Dépôt : React + Vite + Tailwind 3 + shadcn/ui (Radix) + tailwindcss-animate + sonner + i18next + Vitest.

Règles communes :
- **Animations réduites** : une seule règle globale dans `src/index.css`, `@media (prefers-reduced-motion: reduce)`, ramène `animation-duration` et `transition-duration` à 0,01 ms (et `animation-iteration-count: 1`) avec `!important`, sur `*, *::before, *::after`, sauf `.animate-spin` et l'indicateur de chargement de sonner (`.sonner-loading-bar`) : les indicateurs de chargement continuent de tourner. `!important` garantit la priorité sur les variantes `data-[state=…]:duration-*` du Sheet ; les durées **calculées** sont contrôlées à l'écran. Elle couvre d'un coup les nouvelles animations et les existantes (Dialog, Sheet, menu mobile, chevrons). Pas de préfixe `motion-safe:` à semer dans les écrans.
- Durées courtes (120 à 250 ms), sauf la révélation unique de la page d'accueil (≤ 600 ms).
- Aucune dépendance ajoutée (pas de framer-motion).
- Code minimal : on modifie les composants `ui/` partagés plutôt que chaque écran.

## Conseil par conseil

### 1. Une pulsation pour confirmer — appliqué
- Les confirmations d'enregistrement passent par `toast.success` de sonner (une cinquantaine d'appels). Une seule règle CSS dans `src/index.css` : l'icône d'un toast de succès (`[data-sonner-toast][data-type="success"] [data-icon]`) fait une pulsation (échelle 1 → 1,2 → 1, 250 ms, `ease-out`) à l'apparition.
- Le succès ne doit être annoncé qu'après la réponse du serveur : voir conseil 10 pour les actions du journal, qui l'annoncent aujourd'hui trop tôt.
- `MfaRecoveryCodesDialog.tsx` (« Copier » → « Copié ») : voir conseil 3.

### 2. Agrandir au lieu de remplacer — appliqué
- `comptabilite/JournalEcritures.tsx` : le détail d'une écriture apparaît aujourd'hui d'un coup (`{isOpen && …}`), et l'en-tête entier est un `div` cliquable qui contient aussi les boutons Valider, Rejeter et Supprimer.
  - Chaque écriture devient un `Collapsible` contrôlé (`open={isOpen}`, `onOpenChange` qui garde une seule écriture ouverte à la fois, comme aujourd'hui).
  - La partie gauche de l'en-tête (chevron, numéro, badges, libellé, date) devient un `CollapsibleTrigger` natif (`<button type="button">`, accessible au clavier, `aria-expanded` fourni par Radix). Ses `div` et `p` internes deviennent des `span` (contenu valide dans un bouton) ; focus visible (`focus-visible:ring-2 focus-visible:ring-ring`).
  - Les boutons d'action restent à côté, hors du déclencheur : pas de bouton dans un bouton, et cliquer une action ne déplie plus l'écriture.
  - Le détail passe dans `CollapsibleContent`.
- `admin/PermissionsOverridesPanel.tsx` : il utilise déjà `Collapsible` ; on ajoute seulement l'animation sur son `CollapsibleContent`.
- `tailwind.config.ts` : images clés `collapsible-down` / `collapsible-up` sur `--radix-collapsible-content-height` (même modèle que `accordion-down/up`, 200 ms), utilisées via `overflow-hidden data-[state=open]:animate-collapsible-down data-[state=closed]:animate-collapsible-up`.
- Les fenêtres (Dialog) s'ouvrent déjà en grandissant depuis 95 % : rien à changer.

### 3. Changer d'icône avec un flou — appliqué
- Chevron ouvert/fermé (Journal, PermissionsOverridesPanel) : un seul `ChevronRight` qui tourne de 90° (`transition-transform duration-200`, `rotate-90` quand ouvert) au lieu d'échanger deux icônes.
- Échanges d'icônes de nature différente : « Copier » → « Copié » dans `MfaRecoveryCodesDialog.tsx`, Œil → Œil barré dans `CreerSocieteModal.tsx` (ce bouton reçoit au passage un `aria-label` traduit « Afficher le mot de passe » / « Masquer le mot de passe »). Les deux icônes sont superposées et se croisent en fondu avec flou (`opacity`, `scale-75 → 100`, `blur-[2px] → 0`, 150 ms). Petit composant `src/components/ui/icone-bascule.tsx` (`actif: boolean`, `de: ReactNode`, `vers: ReactNode`), utilisé à ces deux endroits seulement ; l'icône inactive a `aria-hidden`.

### 4. Un effet élastique au bout — déjà assuré par le système, pas de code
- Sur téléphone (Android 12+ et iOS), le défilement s'étire déjà au bout nativement. Recréer un élastique en JavaScript sur ordinateur coûterait du code pour un gain faible et se battrait avec le défilement natif.
- Aucune règle ne coupe cet effet sur le défilement vertical. La seule règle `overscroll-behavior` du projet (`.tabs-scroll`, `contain` en horizontal) empêche seulement le glissement des onglets de faire défiler la page : on la garde.

### 5. Révéler avec un masque — appliqué sur la page d'accueil
- `src/pages/Accueil.tsx` : la capture du haut de page (`tableau-de-bord.webp`) apparaît une seule fois par un masque qui s'ouvre de haut en bas (`clip-path: inset(0 0 100% 0)` → `inset(0)`, 600 ms, `cubic-bezier(0.22, 1, 0.36, 1)`).
- L'animation ne démarre que lorsque l'image est chargée (état `prete` mis à vrai par `onLoad`, ou tout de suite si `img.complete && img.naturalWidth > 0` via la ref) : sur une connexion lente, on voit la révélation et non un cadre vide. En cas d'échec de chargement (`onError`), on retire le masque pour que le texte alternatif reste visible.
- Images clés `revelation` dans `tailwind.config.ts`. Avec animations réduites, l'image s'affiche directement (règle globale).
- Pas d'autre révélation au défilement : un seul moment animé sur la page.

### 6. Un seul point focal — déjà en place, pas de code
- Dialog, AlertDialog et Sheet assombrissent déjà le fond (`bg-black/80`) avec un fondu. Le tiroir (vaul) fait déjà son propre fondu et `ui/drawer` n'est importé nulle part.

### 7. Fréquent = moins d'animation — appliqué
- Les menus ouverts des dizaines de fois par jour s'affichent instantanément : on retire `animate-in`/`animate-out`, `fade-*`, `zoom-*` et `slide-in-from-*` de `ui/dropdown-menu.tsx`, `ui/select.tsx`, `ui/popover.tsx`, `ui/tooltip.tsx` et `ui/context-menu.tsx` (comme l'exemple « Instantané » de la vidéo).
- Les fenêtres (Dialog, AlertDialog), plus rares, gardent leur animation actuelle.
- Le panneau latéral (`ui/sheet.tsx`) sert de menu sur téléphone, donc souvent : sa durée passe de 500 ms (ouverture) / 300 ms (fermeture) à 200 ms / 150 ms.
- Navigation de mois, onglets : déjà sans animation.

### 8. Loi de Fitts — appliqué
- `ui/button.tsx`, taille `icon` : sur écran tactile, cible d'au moins 44 × 44 px (`[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11`). Le `min-*` l'emporte sur les `size-7` / `size-8` posés par les écrans, sans modifier chaque écran. Sur ordinateur, rien ne bouge.
- `ui/dialog.tsx` et `ui/sheet.tsx` : la croix de fermeture (h-9 w-9) suit la même règle sur tactile.
- Les boutons Valider, Rejeter et Supprimer du journal sont déjà en `size="icon"` : la règle partagée les couvre, rien à ajouter.

### 9. Loi de Hick — déjà en place, pas de code
- Les onglets principaux sont filtrés par les droits de chaque rôle. Le menu de l'en-tête est déjà regroupé par séparateurs (outils, Excel, Drive, administration). La page d'accueil n'offre qu'une action principale (« Demander une démo »).
- Les liens de téléchargement du haut de page ont été demandés explicitement par l'utilisateur : on les garde.

### 10. Seuil de Doherty (réponse en moins de 400 ms) — appliqué sans affichage optimiste
- Pas d'affichage « optimiste » sur les écritures, la paie, les factures ou le stock : montrer comme enregistré quelque chose que le serveur peut refuser serait dangereux en comptabilité.
- Ce qui compte ici est un retour immédiat et honnête : réaction visible dès le clic (bouton désactivé, icône qui tourne), succès annoncé seulement après la réponse du serveur.
- **Défaut trouvé et corrigé.** Dans `Comptabilite.tsx` (props `onValider`, `onRejeter`, `onSupprimer` passées à `JournalEcritures`), « Écriture validée / rejetée / supprimée » s'affiche dès le clic. Or `validerEcriture`, `rejeterEcriture` et `removeEcriture` de `src/hooks/useEbeneStoreRemote.ts` lancent la mutation sans l'attendre. En cas de refus, l'utilisateur voit le succès puis l'erreur.
  - **Zéro ligne touchée = échec.** `update` et `remove` de `src/data/ecritures.repo.ts` ne vérifient que `error` : une écriture déjà supprimée ou hors des droits (RLS) donne zéro ligne sans erreur. On ajoute `.select("id")` aux deux requêtes et on lève une erreur explicite (« Écriture introuvable ou déjà modifiée ») si aucune ligne n'est renvoyée. Les appelants existants (`updateEcriture`, validation, rejet, suppression) affichent alors l'erreur au lieu d'un succès.
  - `validerEcriture`, `rejeterEcriture`, `removeEcriture` **et `addEcriture`** du store retournent désormais `Promise<boolean>` : `true` après succès, `false` après avoir affiché l'erreur (elles ne lèvent pas d'exception). Les types qui les décrivent (props d'`Index.tsx`, de `Comptabilite.tsx`, de `JournalEcritures.tsx`, de `SaisieGuidee.tsx` / `SaisieExpert.tsx`, type du store) suivent ; `tsc` signale les autres appelants.
  - `Comptabilite.tsx` attend le résultat et n'affiche le toast (succès, ou avertissement pour le rejet) que si `true`.
  - **Saisie d'une écriture** : `handleSaveEcriture` devient asynchrone et retourne le booléen. Le formulaire ne se ferme et le toast « Écriture … enregistrée » n'apparaît qu'en cas de succès ; en cas d'échec, le formulaire reste ouvert avec la saisie intacte. `SaisieGuidee` et `SaisieExpert` désactivent leur bouton d'enregistrement (avec `Loader2`) pendant l'attente, ce qui empêche la double soumission.
  - `JournalEcritures.tsx` suit les actions en cours **par identifiant** (`Set<number>` dans un état) : chaque écriture en attente a ses trois boutons désactivés (en plus de la condition existante `!peutValider(e.creePar)`), le bouton cliqué affiche `Loader2`, et chaque verrou est libéré dans un `finally`. Deux écritures peuvent être en attente en même temps sans se libérer l'une l'autre.
- Recherche du même défaut ailleurs : le rapport liste les autres endroits où `toast.success` suit l'appel d'une fonction du store qui n'attend pas le serveur. On ne les corrige pas dans ce lot ; décision ensuite.

## Tests
- `npx.cmd vitest run` (tous), `npx.cmd tsc --noEmit -p tsconfig.app.json`, `npx.cmd eslint` sur les fichiers modifiés.
- Tests ajoutés :
  - `icone-bascule` : l'icône active est visible, l'autre a `aria-hidden` et `opacity-0`.
  - `JournalEcritures` :
    - cliquer le déclencheur affiche le détail, recliquer le masque ;
    - ouvrir une deuxième écriture referme la première ;
    - le déclencheur s'ouvre au clavier (Entrée) ;
    - cliquer Valider n'ouvre pas l'écriture ;
    - pendant une validation en attente, les trois boutons de l'écriture sont désactivés ;
    - deux écritures en attente en même temps restent toutes deux verrouillées ; la fin de l'une ne libère pas l'autre.
  - `Comptabilite` : tant que la promesse de `onValiderEcriture` n'est pas résolue, aucun toast ; si elle résout `false`, aucun toast de succès ; si `true`, le toast de succès apparaît. Saisie : si `onAddEcriture` résout `false`, le formulaire reste ouvert et aucun toast de succès.
  - Store : `validerEcriture` et `addEcriture` résolvent `false` et affichent l'erreur quand la mutation est rejetée.
  - `ecritures.repo` : `update` et `remove` lèvent une erreur quand zéro ligne est renvoyée.
  - `Accueil` : la capture du haut porte la classe de révélation une fois chargée (événement `load` simulé) ; après `error`, le masque est retiré.
- À l'écran (aperçu local), vérifier :
  - menus instantanés ;
  - dépliage du journal ;
  - toast de succès après validation ;
  - à 375 px avec `pointer: coarse` réellement émulé (contrôle par `matchMedia("(pointer: coarse)").matches`) : carte salarié (GRH), journal et ses trois actions, bulletins, gestion des activités, croix du menu mobile ;
  - révélation de la page d'accueil ;
  - avec « réduire les animations » émulé : aucune transition (fenêtres et menu mobile compris), et les indicateurs de chargement tournent toujours.

## Risques
- `Collapsible` démonte le contenu fermé : même comportement qu'aujourd'hui.
- `min-h-11` sur tactile peut agrandir des lignes de tableau sur téléphone : vérification visuelle prévue.
- Retirer l'animation des menus ne touche pas leur placement (`side`, `align`).
- Changer le type de retour de trois fonctions du store : `tsc` signale tout appelant incompatible.
