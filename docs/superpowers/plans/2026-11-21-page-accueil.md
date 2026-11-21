# Page d'accueil publique sur ebnservicess.com — plan

**But** : un visiteur non connecté qui ouvre ebnservicess.com voit une page de présentation d'Ébène Suite au lieu de l'écran de connexion. Une personne connectée arrive directement dans l'application, comme aujourd'hui.

**Décisions de l'utilisateur (21/11/2026)** :
- page d'accueil à la racine, sans déplacer l'application sur un sous-domaine ;
- contact par WhatsApp (mis en avant) et par e-mail ;
- aucun prix, aucune offre pilote, rien sur la facturation de l'application.

## Contraintes constatées dans le code

- `src/App.tsx` utilise un `HashRouter` : la racine est `ebnservicess.com/#/`, protégée par `ProtectedRoute`, qui redirige un visiteur vers `#/auth`.
- Retours de connexion qui arrivent sur la racine :
  - Google en web : `redirectTo: ${origin}/`, donc `?code=…` (PKCE, `detectSessionInUrl: true`, `src/lib/connexionGoogle.ts`) ;
  - mot de passe oublié : `?token_hash=…&type=recovery` ou `#error=…`, capturés avant le rendu par `capturerRetourRecuperation()` (`src/main.tsx`), qui réécrit l'adresse en `#/auth`.
- La même application tourne dans Android (Capacitor) et Windows (Electron). Ces deux versions doivent garder l'écran de connexion : `platform()` dans `src/lib/platform.ts` renvoie `"web" | "android" | "ios" | "electron"`.
- Liens existants à ne pas casser : `/apk`, `/android`, `/windows`, `/telecharger` (`public/_redirects`), `#/auth`, `#/cabinet`, `#/confirmer-appareil`, les liens des e-mails.
- `index.html` : `lang="en"`, et des balises de partage héritées de Lovable (`twitter:site @Lovable`, image hébergée chez gpt-engineer).

## Changements

### 1. Repère « ce navigateur a déjà servi à se connecter » — `src/hooks/useAuth.tsx`
- Dans `AuthProvider`, dès que Supabase livre une session (`getSession` ou `onAuthStateChange`), on écrit `localStorage["ebene:deja-connecte"] = "1"` (try/catch). La déconnexion ne l'efface pas.
- Fonction exportée `navigateurDejaConnecte(): boolean`.

### 1 bis. `src/components/ProtectedRoute.tsx`
- Nouvelle prop facultative `visiteur?: ReactNode`.
- On rend `visiteur` seulement si toutes ces conditions sont vraies :
  - `!loading && !user` ;
  - `platform() === "web"` ;
  - l'application n'est pas installée en PWA (`display-mode: standalone`) ;
  - `location.pathname === "/"` ;
  - `!navigateurDejaConnecte()` ;
  - l'adresse ne contient pas de retour de connexion (`code`, `token_hash`, `error`, `error_description`, `access_token`).
- Sinon, le comportement actuel est inchangé (`/auth`). La déconnexion, un refus de double authentification, une session expirée et les liens des e-mails ouverts sur un navigateur déjà utilisé mènent donc toujours à l'écran de connexion.

### 1 ter. Liens des e-mails (fonctions Edge, à redéployer par l'utilisateur)
- `cabinet-ops/index.ts:458` : invitation d'un compte existant, `${SITE}/` devient `${SITE}/#/auth`. Le lien de récupération des comptes neufs est inchangé.
- `recap-cabinet-hebdo/index.ts:70` : `${site}/` devient `${site}/#/auth`.
- `notification-cabinet/evenements.ts` (`lienPour`) : les chemins sans `#` (`/cabinet`, `/admin/societe`, `/super-admin`) deviennent `/#/cabinet`, `/#/admin/societe`, `/#/super-admin`. Avec le `HashRouter`, les liens actuels ouvrent en fait la racine : c'est un défaut existant, corrigé au passage. Le test Deno de `lienPour` est mis à jour.
- Les e-mails déjà envoyés qui pointent vers la racine mènent un nouveau navigateur à l'accueil. On y trouve « Se connecter » en haut de page, ce qui est acceptable.

### 2. `src/App.tsx`
- La route `/` passe `visiteur={<Accueil />}`.
- `Accueil` est chargé à la demande (`lazy`), pour ne pas alourdir l'application des utilisateurs connectés.

### 3. `src/pages/Accueil.tsx` (nouveau)
Une seule page, avec les composants et le thème déjà présents (Tailwind, `Button`, logo `public/branding/ebene-suite-logo.svg`). Le contenu est celui de la fiche de présentation validée :
- en-tête : logo et bouton « Se connecter » (`#/auth`) ;
- accroche : « La gestion de votre entreprise, aux règles du Togo. », un paragraphe, puis deux boutons : « Demander une démonstration » (WhatsApp) et « Se connecter » ;
- le problème résolu, avec l'exemple de la facture de vente ;
- à qui elle sert (5 profils) ;
- les 9 modules ;
- la mise en route en 6 étapes ;
- les bénéfices ;
- sécurité, et où l'utiliser,
- « Ce qu'il faut savoir aujourd'hui » : il faut une connexion Internet pour enregistrer, et la facturation électronique certifiée de l'OTR n'est pas encore intégrée (comme dans la fiche), avec les liens de téléchargement existants `/apk` et `/windows` ;
- contact :
  - WhatsApp : lien `https://wa.me/<numéro>?text=<message encodé>` ;
  - e-mail : adresse affichée en texte sélectionnable, avec un bouton « Copier » ;
- pied de page.

Le numéro et l'adresse sont deux constantes en tête du fichier, fournies par l'utilisateur.

Textes : clés `accueil.*` dans `src/i18n/locales/fr.ts` et `en.ts`, comme le reste de l'application.

### 4. `index.html`
- `lang="fr"`. Dans `src/i18n/index.ts`, une ligne synchronise `document.documentElement.lang` sur `i18n.on("languageChanged")`, sauf si c'est déjà fait ailleurs.
- Titre « Ébène Suite — gestion d'entreprise pour le Togo » ; description reprise de l'accroche.
- Suppression de `twitter:site @Lovable`.
- `og:image` et `twitter:image` remplacées par une image servie depuis `public/branding/`. `ebene-entete.png` est au format portrait et ne convient pas : on supprime ces balises plutôt que d'en fabriquer une. Les titres et descriptions Open Graph et Twitter sont alignés.

## Tests (Vitest)

`src/components/ProtectedRoute.test.tsx`, avec `useAuth` et `platform` simulés :
1. Web, pas d'utilisateur, `visiteur` fourni : la page d'accueil s'affiche.
2. Web, pas d'utilisateur, sans `visiteur` : redirection vers `/auth`.
3. Android, et Electron, pas d'utilisateur, `visiteur` fourni : redirection vers `/auth`.
4. Web, utilisateur connecté : les enfants s'affichent, pas la page d'accueil.
5. Web, `loading` à vrai : le chargement s'affiche, pas la page d'accueil.
6. Web, pas d'utilisateur, `?code=abc` dans l'adresse : pas de page d'accueil.
7. Web, pas d'utilisateur, `navigateurDejaConnecte()` vrai : redirection vers `/auth` (cas de la déconnexion et de la double authentification refusée).
9. Web, pas d'utilisateur, chemin `/cabinet` : redirection vers `/auth`.
10. `useAuth` : une session livrée par `onAuthStateChange` écrit le repère, même si la garde n'est pas montée.
8. Web, PWA installée (`display-mode: standalone`), pas d'utilisateur : redirection vers `/auth`.

`src/pages/Accueil.test.tsx` :
- le lien WhatsApp commence par `https://wa.me/` et contient le message encodé ;
- « Se connecter » pointe vers `#/auth` ;
- aucun texte ne contient « FCFA », « prix », « tarif » ou « abonnement ».

Les suites doivent passer : `npx.cmd vitest run`, `npx.cmd tsc --noEmit -p tsconfig.app.json`, et `npx.cmd eslint` sur les fichiers modifiés.

## Vérification à l'écran (`preview_start`)
- Racine sans session : la page d'accueil s'affiche, à 375 px et à 1280 px, en clair et en sombre.
- « Se connecter » ouvre l'écran de connexion ; après connexion, on arrive dans l'application.
- `#/cabinet` sans session : redirection vers `#/auth`, comme avant.
- Déconnexion depuis l'application : arrivée sur `#/auth`.
- Retours avec le vrai routeur, en local : `/?token_hash=faux&type=recovery` et `/#error=otp_expired` doivent mener à `#/auth` avec le message d'erreur, et `/?code=faux` ne doit pas afficher l'accueil.
- Mode sombre : forcer la classe `.dark` pour la vérification.
- Retours réels Google et « mot de passe oublié » : je ne peux pas me connecter à votre place. L'utilisateur les vérifie après la mise en ligne, et le compte rendu le signale.

## Hors périmètre
- Sous-domaine `app.`, nom de domaine définitif, référencement avancé (rendu côté serveur), formulaire de contact avec base de données, statistiques de visite.

## Déploiement
Commit sur `main`. La mise en ligne passe par le circuit habituel (Cloudflare Pages), et je ne pousse que sur le mot « pousse ». Il n'y a ni migration ni fonction Edge.
