/**
 * EBENE SERVICES — Electron main process (Windows .exe build)
 * ----------------------------------------------------------
 * Charge l'app React (build Vite) dans une BrowserWindow native.
 * - En production : `dist/index.html` (file://)
 * - En dev        : http://localhost:8080 (vite)
 *
 * Sécurité :
 *   - contextIsolation: true
 *   - nodeIntegration: false
 *   - preload via electron/preload.cjs (contextBridge)
 *
 * NB : on utilise l'extension .cjs car package.json déclare "type":"module".
 */
const { app, BrowserWindow, Menu, dialog, shell, ipcMain } = require("electron");
const path = require("path");

// Le dossier de données ne doit jamais suivre le nom affiché.
app.setPath("userData", path.join(app.getPath("appData"), "vite_react_shadcn_ts"));

const fs = require("fs");
const { autoUpdater } = require("electron-updater");
const log = require("electron-log");

const isDev = !app.isPackaged;

let mainWindow = null;

// ─── Auto-update (electron-updater) ──────────────────────────────────────
autoUpdater.logger = log;
autoUpdater.logger.transports.file.level = "info";
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;
// Utilise le provider GitHub natif (API GitHub) plutôt qu'une URL générique
// qui dépend du redirect /releases/latest/download/ (404 fréquents si la
// release n'est pas marquée "Latest" par GitHub).
autoUpdater.setFeedURL({
  provider: "github",
  owner: "EBENE-ORGANISATION",
  repo: "ebenes-49103758",
});

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

// L'application reste souvent ouverte toute la journée : on revérifie
// régulièrement et au retour sur la fenêtre, pas seulement au démarrage.
const UPDATE_INTERVAL_MS = 60 * 60 * 1000;      // toutes les heures
const UPDATE_MIN_GAP_MS = 15 * 60 * 1000;       // au plus une fois / 15 min
let dernierCheck = 0;
let versionTrouvee = null; // une fois trouvée, inutile de redemander (ni de rouvrir la fenêtre)

function verifierMiseAJour() {
  // Le Microsoft Store gère les mises à jour du paquet.
  if (process.windowsStore) return;
  if (isDev || versionTrouvee) return;
  if (Date.now() - dernierCheck < UPDATE_MIN_GAP_MS) return;
  dernierCheck = Date.now();
  autoUpdater.checkForUpdatesAndNotify().catch((err) => {
    log.error("checkForUpdatesAndNotify failed:", err);
  });
}

autoUpdater.on("checking-for-update", () => {
  log.info("Checking for update...");
});
autoUpdater.on("update-available", (info) => {
  log.info("Update available:", info && info.version);
  versionTrouvee = (info && info.version) || "?";
  sendToRenderer("update-available", { version: info && info.version });
  dialog.showMessageBox({
    type: "info",
    title: "Mise à jour disponible",
    message: `Une mise à jour (v${info && info.version}) est disponible.`,
    detail: "Le téléchargement a démarré automatiquement.",
    buttons: ["OK"],
  }).catch((err) => log.error("dialog update-available error:", err));
});
autoUpdater.on("update-not-available", () => {
  log.info("App is up to date");
});
autoUpdater.on("download-progress", (progress) => {
  sendToRenderer("download-progress", { percent: progress && progress.percent });
});
autoUpdater.on("update-downloaded", (info) => {
  log.info("Update downloaded:", info && info.version);
  sendToRenderer("update-downloaded", { version: info && info.version });
  dialog.showMessageBox({
    type: "info",
    title: "Mise à jour prête",
    message: `La mise à jour v${info && info.version} est prête à être installée.`,
    detail: "Redémarrez l'application pour appliquer la mise à jour.",
    buttons: ["Redémarrer maintenant", "Plus tard"],
    defaultId: 0,
  }).then(({ response }) => {
    if (response === 0) autoUpdater.quitAndInstall();
  }).catch((err) => log.error("dialog update-downloaded error:", err));
});
autoUpdater.on("error", (err) => {
  versionTrouvee = null; // téléchargement échoué : la prochaine vérification réessaiera
  const msg = String(err && err.message ? err.message : err);
  // Erreurs silencieuses : hors ligne, repo privé (404), timeout réseau.
  // On log mais on n'affiche RIEN à l'utilisateur pour ces cas normaux.
  const isSilent =
    msg.includes("404") ||
    msg.includes("net::") ||
    msg.includes("ENOTFOUND") ||
    msg.includes("ETIMEDOUT") ||
    msg.includes("ECONNREFUSED") ||
    msg.includes("releases.atom") ||
    msg.includes("latest.yml");
  if (isSilent) {
    log.info("Update check skipped (réseau/accès) :", msg.split("\n")[0]);
    return;
  }
  log.error("Auto-updater error:", err);
  sendToRenderer("update-error", { message: msg });
});

ipcMain.on("install-update", () => {
  try {
    autoUpdater.quitAndInstall();
  } catch (err) {
    log.error("quitAndInstall failed:", err);
  }
});

// ─── Sécurité de navigation ──────────────────────────────────────────────
const HOTES_AUTORISES = new Set([
  "yblucgmxofyelziwlvxu.supabase.co", // connexion (OAuth Supabase)
  "accounts.google.com",              // connexion Google
  "ebnservicess.com",                 // retour de connexion vers le site
  "www.ebnservicess.com",
]);

function navigationAutorisee(url) {
  try {
    const u = new URL(url);
    if (u.protocol === "file:") return true; // l'application elle-même
    if (isDev && u.protocol === "http:" && u.hostname === "localhost") return true;
    return u.protocol === "https:" && HOTES_AUTORISES.has(u.hostname);
  } catch {
    return false;
  }
}

// Aucune balise <webview> ; permissions du navigateur refusées par défaut.
app.on("web-contents-created", (_event, contents) => {
  contents.on("will-attach-webview", (event) => event.preventDefault());
});

const PERMISSIONS_ACCEPTEES = new Set(["clipboard-sanitized-write", "notifications", "fullscreen"]);

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    title: "Ébène Suite",
    icon: path.join(__dirname, "..", "public", "icons", "icon.ico"),
    backgroundColor: "#3D0000",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Caméra, micro, localisation… : refusés (l'application n'en a pas besoin ;
  // la photo d'une facture passe par le sélecteur de fichiers).
  mainWindow.webContents.session.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(PERMISSIONS_ACCEPTEES.has(permission));
  });

  if (isDev) {
    mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }

  // Liens externes → navigateur par défaut (jamais dans la fenêtre Electron).
  // Seule exception : une fenêtre vierge (impression des codes 2FA), sans
  // accès au pont de l'application. Tout autre type de lien est refusé.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) {
      shell.openExternal(url);
      return { action: "deny" };
    }
    if (url === "" || url === "about:blank") {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
        },
      };
    }
    return { action: "deny" };
  });

  // La fenêtre principale ne quitte pas l'application : seules les pages de
  // connexion (Supabase, Google) et le site Ébène Suite sont admis ; tout autre
  // lien s'ouvre dans le navigateur.
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (navigationAutorisee(url)) return;
    event.preventDefault();
    if (url.startsWith("https://") || url.startsWith("http://")) shell.openExternal(url);
  });

  mainWindow.on("closed", () => { mainWindow = null; });
}

// ─── Menu applicatif (FR) ────────────────────────────────────────────────
function buildMenu() {
  const template = [
    {
      label: "Fichier",
      submenu: [
        {
          label: "Exporter archive…",
          accelerator: "CmdOrCtrl+E",
          click: () => {
            if (mainWindow) {
              // Demande au renderer de déclencher l'export JSON
              mainWindow.webContents.send("menu:export-archive");
            }
          },
        },
        { type: "separator" },
        { label: "Quitter", role: "quit" },
      ],
    },
    {
      label: "Édition",
      submenu: [
        { label: "Annuler", role: "undo" },
        { label: "Rétablir", role: "redo" },
        { type: "separator" },
        { label: "Couper", role: "cut" },
        { label: "Copier", role: "copy" },
        { label: "Coller", role: "paste" },
        { label: "Tout sélectionner", role: "selectAll" },
      ],
    },
    {
      label: "Affichage",
      submenu: [
        { label: "Recharger", role: "reload" },
        { label: "Plein écran", role: "togglefullscreen" },
        { type: "separator" },
        { label: "Zoom +", role: "zoomIn" },
        { label: "Zoom -", role: "zoomOut" },
        { label: "Zoom 100%", role: "resetZoom" },
      ],
    },
    {
      label: "Aide",
      submenu: [
        {
          label: "À propos",
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: "info",
              title: "À propos d’Ébène Suite",
              message: "Ébène Suite",
              detail:
                "Système de gestion d'entreprise — comptabilité, fiscalité, " +
                "factures et social.\n\nVersion " + app.getVersion() +
                "\n© EBENE SERVICES",
              buttons: ["Fermer"],
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ─── IPC handlers (utilisés par preload via contextBridge) ───────────────
ipcMain.handle("dialog:save-file", async (_evt, opts) => {
  if (!mainWindow) return { canceled: true };
  const { defaultPath, filters, data, encoding } = opts || {};
  const result = await dialog.showSaveDialog(mainWindow, {
    title: "Enregistrer le fichier",
    defaultPath: defaultPath || "export",
    filters: filters || [{ name: "Tous les fichiers", extensions: ["*"] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  try {
    // `data` peut être string (texte) ou Uint8Array sérialisé en number[]
    if (data == null) {
      // Pas de données : on renvoie juste le chemin choisi
      return { canceled: false, filePath: result.filePath };
    }
    const buffer = Array.isArray(data)
      ? Buffer.from(data)
      : Buffer.from(String(data), encoding === "utf8" ? "utf8" : "binary");
    fs.writeFileSync(result.filePath, buffer);
    return { canceled: false, filePath: result.filePath };
  } catch (err) {
    return { canceled: true, error: String(err && err.message ? err.message : err) };
  }
});

ipcMain.handle("dialog:open-file", async (_evt, opts) => {
  if (!mainWindow) return { canceled: true };
  const { filters, multiple } = opts || {};
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Ouvrir un fichier",
    properties: multiple ? ["openFile", "multiSelections"] : ["openFile"],
    filters: filters || [{ name: "Tous les fichiers", extensions: ["*"] }],
  });
  if (result.canceled || !result.filePaths.length) return { canceled: true };
  try {
    const files = result.filePaths.map((p) => ({
      path: p,
      name: path.basename(p),
      data: Array.from(fs.readFileSync(p)),
    }));
    return { canceled: false, files };
  } catch (err) {
    return { canceled: true, error: String(err && err.message ? err.message : err) };
  }
});

ipcMain.handle("app:get-version", () => app.getVersion());

// ─── Lifecycle ───────────────────────────────────────────────────────────
app.whenReady().then(() => {
  buildMenu();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  // Vérifie les mises à jour 3s après le démarrage pour ne pas bloquer,
  // puis toutes les heures et quand l'utilisateur revient sur la fenêtre.
  if (!isDev) {
    setTimeout(verifierMiseAJour, 3000);
    setInterval(verifierMiseAJour, UPDATE_INTERVAL_MS);
    app.on("browser-window-focus", verifierMiseAJour);
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
