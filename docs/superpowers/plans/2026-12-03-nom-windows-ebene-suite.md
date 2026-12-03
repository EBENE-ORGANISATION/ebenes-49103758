# Application Windows : nom « Ébène Suite » et installateur renommé

**Demande (03/12/2026)** : renommer le fichier publié `EBENE.SERVICES.Setup.X.exe` et le nom visible de l'application Windows (raccourcis, menu Démarrer, « Applications installées »). Nom choisi par l'utilisateur : **Ébène Suite**. Fichier publié : `Ebene-Suite-Setup-X.exe` (comme `Ebene-Suite.apk`).

## Existant (relevé sur le dépôt et sur ce poste)
- `package.json` › `build` : `appId` `com.ebeneservices.app`, `productName` `EBENE SERVICES`, `nsis.shortcutName` `EBENE SERVICES`, installation par utilisateur, `allowToChangeInstallationDirectory: true`, `deleteAppDataOnUninstall: false`. Pas d'`artifactName`.
- `package.json` › `name` : `vite_react_shadcn_ts`. Sur ce poste, les données de l'application (session, stockage local) sont dans `%APPDATA%\vite_react_shadcn_ts` et le cache de mise à jour dans `%LOCALAPPDATA%\vite_react_shadcn_ts-updater` : **ils dépendent de `name`, pas de `productName`**. L'application est installée dans `%LOCALAPPDATA%\Programs\EBENE SERVICES\EBENE SERVICES.exe`.
- `electron/main.cjs` : titre de fenêtre déjà « Ébène Suite » ; mise à jour par electron-updater, fournisseur GitHub, qui lit `latest.yml`.
- `.github/workflows/release.yml` : copie `EBENE SERVICES Setup X.exe` en `EBENE.SERVICES.Setup.X.exe` (GitHub remplace les espaces par des points), régénère `latest.yml` avec ce nom, puis publie l'exe, le blockmap et `latest.yml`.
- Scripts de secours et doc qui citent l'ancien nom : `update.bat`, `fix-release.bat`, `scripts/build-windows.sh`, `docs/WINDOWS_BUILD.md`.
- Gabarits NSIS d'electron-builder 26.18 (`app-builder-lib/templates/nsis`) : les clés de registre (installation et désinstallation) sont dérivées de l'`appId`, inchangé. À la mise à jour, l'installateur relit l'ancien dossier d'installation (`InstallLocation`), désinstalle l'ancienne version en gardant les données (`--updated`), et **renomme** les raccourcis bureau et menu Démarrer s'ils portent l'ancien nom (`oldShortcutName` lu dans le registre).

## Changements
1. **`package.json` › `build`** :
   - `productName` : `Ébène Suite` ; `nsis.shortcutName` : `Ébène Suite` ;
   - `win.executableName` : `EBENE SERVICES` (**inchangé**). Le nom de l'exécutable, du désinstalleur et du dossier d'une installation neuve restent `EBENE SERVICES`. Raisons : (a) à la mise à jour, NSIS ne garde et ne renomme les raccourcis que si l'exécutable de la nouvelle version existe déjà à l'emplacement installé (`installSection.nsh`, `$appExe`) ; un exe renommé ferait supprimer puis recréer les raccourcis ; (b) les épingles de la barre des tâches pointent vers le chemin de l'exe ; (c) le dossier d'installation neuve n'accepte que des noms ASCII (`getWindowsInstallationDirName`), sinon il tomberait sur `vite_react_shadcn_ts`. L'exe n'est pas visible par l'utilisateur ; le Gestionnaire des tâches affiche la description du fichier, qui suit `productName` ;
   - `nsis.artifactName` : `Ebene-Suite-Setup-${version}.${ext}` (sans espace ni accent : GitHub le garde tel quel, et `latest.yml` produit par electron-builder porte déjà ce nom) ;
   - `appId`, `name`, `copyright` inchangés.
2. **`electron/main.cjs`** : en tête, avant tout usage de `app` lié aux chemins, fixer explicitement `app.setPath("userData", path.join(app.getPath("appData"), "vite_react_shadcn_ts"))`, avec un commentaire : le dossier de données ne doit jamais suivre le nom affiché. Garantit que la session et le stockage local survivent même si electron-builder injectait un jour `productName` dans le `package.json` embarqué.
3. **`.github/workflows/release.yml`** : l'étape « Préparer les fichiers de release » ne copie plus et ne régénère plus `latest.yml` : elle vérifie seulement, et échoue sinon : l'exe `dist-electron\Ebene-Suite-Setup-$VERSION.exe` et son `.blockmap` existent ; `latest.yml` porte `version: $VERSION`, cite ce nom dans `files[0].url` et `path`, et son `sha512` est égal au SHA-512 de l'exe encodé en Base64. L'étape d'envoi publie `Ebene-Suite-Setup-$VERSION.exe`, son `.blockmap` et `latest.yml`.
4. **Scripts de secours et doc** :
   - `update.bat` : la publication passe déjà par GitHub Actions (le bloc d'envoi local, lignes 227 et suivantes, n'est plus exécuté) : **supprimer ce bloc mort** et la régénération de `latest.yml` ; mettre le nouveau nom dans les messages. Le `taskkill "EBENE SERVICES.exe"` reste valable (exe inchangé) ;
   - `fix-release.bat` : nouveau nom, plus de copie ; avant envoi, mêmes contrôles que la CI (point 3) ;
   - `scripts/build-windows.sh`, `docs/WINDOWS_BUILD.md` : nouveau nom de fichier.
5. **Version** : `npm version 2.6.7 --no-git-tag-version` avant la recette (le workflow refuse un tag différent de `package.json`).
6. **Notes de version** : la prochaine (`docs/releases/v2.6.7.md`) cite `Ebene-Suite-Setup-2.6.7.exe` et annonce le nouveau nom dans Windows. Les anciennes notes ne changent pas.

## Hors périmètre
- Le dossier d'installation reste `…\Programs\EBENE SERVICES` (postes équipés : relu dans le registre ; installations neuves : `executableName`). Invisible pour l'utilisateur, pas de migration.
- Le libellé dans « Applications installées » garde le format par défaut d'electron-builder : « Ébène Suite 2.6.7 ».
- Android (`appName` déjà « Ébène Suite »), site, mentions légales « © EBENE SERVICES » (la société).

## Risques et parades
- **Perte de session ou de données locales** : écartée par le point 2 et vérifiée en recette (session toujours ouverte après mise à jour).
- **Accent** : seulement dans les noms de raccourcis et le libellé de désinstallation, pas dans les chemins ; vérifié en recette.
- **Mise à jour automatique** : l'application 2.6.6 lit `latest.yml` de la dernière version et télécharge le fichier qui y est nommé ; le nouveau nom n'a pas d'effet. Le téléchargement différentiel (blockmap) peut échouer à cause du changement de nom : electron-updater retombe alors sur le téléchargement complet.
- **Deux applications côte à côte** : écarté par l'`appId` inchangé (même clé de désinstallation) ; vérifié en recette dans « Applications installées ».

## Recette (avant publication, sur ce poste, avec l'accord de l'utilisateur)
1. Construire localement l'installateur 2.6.7 (`npm run electron:build:win -- --publish never`) ; contrôler le nom du fichier et le contenu de `latest.yml`.
2. Sur ce poste (2.6.6 installée), lancer l'installateur **avec les arguments de la mise à jour automatique** : `Ebene-Suite-Setup-2.6.7.exe --updated /S` (ceux de `NsisUpdater.doInstall`). Contrôler : raccourcis bureau et menu Démarrer renommés « Ébène Suite » et qui lancent l'application ; plus d'entrée « EBENE SERVICES » et une seule « Ébène Suite 2.6.7 » dans « Applications installées » ; session toujours ouverte ; `%APPDATA%\vite_react_shadcn_ts` toujours utilisé.
3. Relancer le même installateur **à la main** (double-clic, comme un utilisateur qui télécharge l'exe) : raccourcis « Ébène Suite » présents (recréés), une seule entrée, session conservée.
4. Après publication, sur ce poste revenu en 2.6.6 si besoin : laisser la **vraie mise à jour automatique** passer à 2.6.7 (téléchargement sous le nouveau nom, installation, raccourcis, session). Un canal de test séparé n'existe pas : ce contrôle est fait avant d'annoncer la version.
5. Après publication : vérifier sur la release les trois fichiers et que `latest.yml` cite `Ebene-Suite-Setup-2.6.7.exe` ; vérifier le passage 2.6.7 → version suivante par la mise à jour automatique au prochain lot.
