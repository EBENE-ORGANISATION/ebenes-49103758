# Publication Google Play et Microsoft Store — plan

**But :** produire, à chaque release, un AAB pour Google Play et un paquet AppX pour le Microsoft Store, sans casser les canaux actuels (APK du site, installateur NSIS avec mise à jour automatique).

**Hors périmètre :** envoi automatique vers les consoles (API Play / Partner Center). Les envois se font à la main par l'utilisateur ; à revoir quand tout tourne.

## Contraintes

- Les canaux actuels restent identiques : `Ebene-Suite.apk`, `Ebene-Suite-Setup-<v>.exe`, `latest.yml`, liens `/apk` et `/android`.
- Google Play interdit à une app installée depuis Play de se mettre à jour hors Play : la bannière `AndroidUpdateChecker` doit être absente de l'AAB.
- Le Microsoft Store met à jour lui-même : `electron-updater` ne doit pas tourner dans le paquet Store.
- Même clé de signature Android (`ebenes-release.jks`, secrets `ANDROID_KEYSTORE_*`) : les téléphones qui ont l'APK pourront passer sur la version Play.
- Aucun secret nouveau dans le dépôt. Les valeurs d'identité Store (non secrètes) viennent de Partner Center.

## Tâche 1 — Canal de distribution côté web (Android)

**Fichiers :** `src/components/AndroidUpdateChecker.tsx`, `src/vite-env.d.ts` (si typage nécessaire), test `src/components/AndroidUpdateChecker.test.tsx` (nouveau ou existant).

- Variable de build `VITE_CANAL` ; valeur `play` pour l'AAB, absente sinon.
- `src/App.tsx` : `<AndroidUpdateChecker />` n'est monté que si `import.meta.env.VITE_CANAL !== "play"` (aucun minuteur, aucun écouteur, aucune requête dans l'AAB).
- Test (`src/App.test.tsx` ou test ciblé du montage) : Android simulé, minuteurs avancés d'au moins 5 s ; avec `VITE_CANAL=play` (`vi.stubEnv`) aucun appel `fetch` vers `api.github.com` (assertion ciblée sur l'URL : `AuthProvider` fait ses propres requêtes) ; sans la variable, une release plus récente fait apparaître la bannière.

## Tâche 2 — AAB signé dans la CI

**Fichier :** `.github/workflows/release.yml`, **nouveau job `android-play`** (`needs: prepare`), indépendant : le job `publish` continue d'attendre seulement `windows` et `android`, donc un échec Play ne bloque jamais l'APK ni l'EXE. Il reprend les étapes de préparation du job `android` (Node, Java, SDK, cache, `npm install`), puis :
1. `VITE_CANAL=play npm run build`, puis `npx cap sync android`.
2. `./gradlew bundleRelease -PappVersionCode=$CODE -PappVersionName=$VERSION` (même calcul de `CODE`, mêmes 3 tentatives).
3. Signature de `android/app/build/outputs/bundle/release/app-release.aab` avec `jarsigner` (JDK déjà installé), mêmes secrets, alg. `SHA256withRSA` / `SHA-256` ; `jarsigner -verify -verbose -certs` doit trouver un signataire dont l'empreinte SHA-256 est égale à celle du certificat du keystore (`keytool -list`), sinon échec ; keystore temporaire supprimé par un `trap … EXIT` (même en cas d'échec).
4. Envoi dans la release : `Ebene-Suite-Play.aab` (`--clobber`). Si la release est déjà publiée quand ce job finit, l'envoi s'y ajoute simplement.

**versionCode :** dans les jobs `android` et `android-play`, la CI échoue si la version mineure ou le correctif dépasse 99 (sinon `2.6.100` et `2.7.0` donneraient le même code).

## Tâche 3 — Électron : pas d'auto-update dans le paquet Store

**Fichier :** `electron/main.cjs`.

- Electron expose `process.windowsStore === true` dans un paquet AppX. Dans ce cas, aucune initialisation d'`electron-updater` : ni `setFeedURL`, ni vérification au démarrage, périodique ou au retour au premier plan (lignes ~29-123 et ~344), ni action « installer la mise à jour ». Le chemin NSIS reste identique.
- Le dossier de données reste fixé par `app.setPath("userData", …)`. Dans un AppX, Windows virtualise `AppData` : l'app Store repartira de réglages locaux vierges (session à rouvrir), ce qui est acceptable ; les données métier sont en ligne.
- Vérification : `node --check electron/main.cjs` ; lecture du diff.

## Tâche 4 — Paquet AppX dans la CI

**Fichiers :** `package.json` (bloc `build`), `public/icons/appx/` (nouvelles images), `.github/workflows/release.yml` job `windows`.

- `build.appx` : `identityName`, `publisher` (`CN=…`), `publisherDisplayName` (« EBENE SERVICES »), `applicationId` (« EbeneSuite »), `displayName` (« Ébène Suite »), `languages` `["fr-FR","en-US"]`, `artifactName` `Ebene-Suite-Store-${version}.${ext}`. Les trois premières valeurs sont recopiées de Partner Center (Identité du produit) **après** réservation du nom par l'utilisateur.
- Images générées depuis `public/icons/icon.png` (512×512) : `StoreLogo.png` 50×50, `Square44x44Logo.png`, `Square150x150Logo.png`, `Wide310x150Logo.png` (icône centrée sur fond uni de la marque), dans `public/icons/appx/` (= `buildResources/appx`).
- CI : **nouveau job `windows-store`** (`needs: prepare`, hors des `needs` de `publish`) : `npm install`, `npx vite build`, `npx electron-builder --win appx --publish never`, contrôle que `dist-electron/Ebene-Suite-Store-<v>.appx` existe, extraction de `AppxManifest.xml` depuis le `.appx` (c'est un zip ; le dossier temporaire d'electron-builder est effacé) (Identity Name/Publisher, PublisherDisplayName identiques aux valeurs Partner Center), envoi dans la release. Le paquet n'est pas signé : le Store le signe.
- `latest.yml` et l'installateur NSIS ne changent pas (le contrôle existant les vérifie toujours).

## Tâche 5 — Demande de suppression de compte

**Fichiers :** `public/suppression-compte.html` (gabarit de `public/confidentialite.html`), le menu du compte dans l'en-tête (`src/components/ebene/Header.tsx`), `fr.ts` / `en.ts`.

Google exige une adresse web de demande de suppression, et, si un compte peut être créé depuis l'app, un chemin dans l'app. La connexion Google peut créer un compte pour une adresse inconnue si l'inscription est ouverte dans Supabase (à vérifier par l'utilisateur : Authentication → Sign In / Providers → « Allow new users to sign up »). Pour couvrir les deux cas sans nouvelle logique :
- la page reprend la procédure par e-mail déjà décrite dans `confidentialite.html` (§ droits) : qui contacter (son administrateur ; EBENE SERVICES quand le compte relève de plusieurs sociétés ou n'a pas d'administrateur, car `admin-users` refuse l'auto-suppression et limite l'admin à son périmètre), ce qui est supprimé, ce qui est conservé pour obligations légales, délai ;
- une entrée « Supprimer mon compte » ouvre cette page (navigateur externe sur Android), dans le menu du compte **bureau et mobile** de `Header.tsx` et dans le portail employé (`Index.tsx`, qui n'utilise pas `Header`) ;
- **sauvegardes Drive** : `admin-users` ne supprime que l'utilisateur, alors que `drive-backup` range les sauvegardes sous l'UUID du compte. La procédure (page + consigne interne) inclut l'effacement du dossier de sauvegardes du compte, avec le délai annoncé ; vérification sur un compte de test qui a des sauvegardes avant de publier la page ;
- l'URL HTTPS publiée est renseignée dans Play Console ; si l'inscription est ouverte, vérifier le parcours d'un compte Google sans société (accès au lien de suppression).
Lien vers la page ajouté dans `confidentialite.html`.

## Ce que fait l'utilisateur (guidé, jamais à sa place)

1. **Google Play** : numéro D-U-N-S ; compte développeur Organisation (25 $) ; création de l'app « Ébène Suite » ; Play App Signing en choisissant « utiliser une clé existante » : export chiffré de `ebenes-release.jks` avec l'outil PEPK de Google (mot de passe saisi par l'utilisateur) ; fiche, classification, sécurité des données, confidentialité, compte de démonstration TEST ; envoi de `Ebene-Suite-Play.aab` en test interne puis production.
2. **Microsoft Store** : compte Partner Center Entreprise ; réservation du nom « Ébène Suite » ; me transmettre les valeurs d'identité du produit (tâche 4) ; envoi du `.appx`, fiche, politique de confidentialité.
3. Pousser les commits et le tag de release.

## Ordre et validation

- Tâches 1, 2, 3, 5 tout de suite ; tâche 4 dès que l'identité Store est connue (sinon la CI construirait un paquet refusé par le Store).
- `npm test`, `npm run lint`, `npm run build` ; `node --check electron/main.cjs`.
- La prochaine release normale (version patch) prouve en CI : APK, EXE, `latest.yml` (chemin inchangé) ; AAB signé et AppX dans leurs jobs séparés. Vérification locale de l'AAB : signataire présent et empreinte SHA-256 identique à celle de l'APK (`apksigner verify --print-certs`).
- Après l'inscription Play : vérifier dans Play Console (Intégrité de l'app → Signature) que le certificat **de signature d'application** a la même empreinte SHA-256 que l'APK du site ; puis, sur un téléphone qui a l'APK **de la release précédente**, installer la version Play depuis le test interne et vérifier que c'est une mise à jour et que la session est conservée. (L'AAB et l'APK d'une même release ont le même versionCode : Play ne propose la mise à jour qu'aux téléphones restés sur une version antérieure, ils la reçoivent à la release suivante.)
- Vérifier que les releases GitHub ne sont pas immuables (réglage du dépôt) : sinon les jobs Store, qui finissent parfois après `publish`, ne pourraient plus y ajouter leurs fichiers ; dans ce cas ils déposent leurs paquets comme artefacts Actions.
- Après le premier AppX : installer depuis le Store, vérifier dans le journal `electron-log` qu'aucune vérification de mise à jour n'est lancée ; sur un autre poste, vérifier qu'une mise à jour NSIS fonctionne toujours.

## Risques à surveiller

1. AAB construit sans `VITE_CANAL=play` → bannière présente sur Play ; le job `android-play` construit lui-même le web avec la variable, et le test de la tâche 1 porte sur le comportement.
2. Clé différente entre APK et AAB → mise à jour impossible pour les téléphones existants ; contrôle d'empreinte ci-dessus.
3. `process.windowsStore` faux dans le paquet → l'app Store tenterait de télécharger l'EXE ; contrôle sur le premier paquet installé depuis le Store (journal `electron-log`).
4. Images AppX manquantes → electron-builder met les icônes Electron par défaut ; contrôle visuel du paquet.
5. versionCode : les versions Play doivent toujours augmenter ; le schéma `MA*10000+MI*100+PA` le garantit tant qu'on ne republie pas un numéro.
