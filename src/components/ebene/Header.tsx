import { useCabinet } from "@/hooks/data/useCabinet";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Download, Upload, Archive, BarChart3, Check, LogOut, Users, History,
  Shield, Cloud, CloudUpload, CloudOff, Loader2, RefreshCw, FolderOpen,
  Bell, AlertTriangle, AlertCircle, Info, Smartphone, Settings2, Trash2,
  Menu,
} from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ComponentType } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger,
} from "@/components/ui/sheet";
import { useAuth, ROLE_LABELS } from "@/hooks/useAuth";
import { useTenant } from "@/hooks/useTenant";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { SocieteSwitcher } from "@/components/SocieteSwitcher";
import { ActiviteSwitcher } from "@/components/ActiviteSwitcher";
import { EbeneSuiteMark } from "@/components/brand/EbeneSuiteLogo";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
  DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent,
  DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from "@/components/ui/tooltip";
import { listDriveBackups, restoreFromDrive, type DriveFileInfo, type EbeneStoreLike } from "@/lib/googleDrive";
import { toast } from "sonner";
import type { Alerte } from "@/lib/alertes";

interface ActionMenu {
  cle: string;
  icone: ComponentType<{ className?: string }>;
  libelle: string;
  onSelect?: () => void;
  to?: string;
  separe?: boolean;
}

interface HeaderProps {
  onExport: () => void;
  onImport: (file: File) => void;
  onShowRecap: () => void;
  onShowArchives: () => void;
  lastSaved?: Date;
  driveStatus?: "idle" | "syncing" | "success" | "error";
  driveLastBackup?: Date | null;
  driveLastError?: string | null;
  onDriveBackup?: () => Promise<void> | void;
  store?: EbeneStoreLike;
  alertes?: Alerte[];
  onAlerte?: (a: Alerte) => void;
}

export const Header = ({
  onExport, onImport, onShowRecap, onShowArchives,
  lastSaved, driveStatus = "idle", driveLastBackup = null,
  driveLastError = null, onDriveBackup, store, alertes = [], onAlerte,
}: HeaderProps) => {
  const { cabinet } = useCabinet();
  const { t } = useTranslation();
  const fileRef = useRef<HTMLInputElement>(null);
  const [savedAgo, setSavedAgo] = useState("à l'instant");
  const { user, nomAgent, roles, isAdmin, isSuperAdmin, isChefCompta, isChefGrh, signOut } = useAuth();
  const { canFeature } = useAuth();
  const { currentSociete, societeConfig } = useTenant();

  const inMasterMode = !currentSociete;
  const logoSrc = inMasterMode ? null : (societeConfig?.logo_url || null);
  const nomSociete = inMasterMode ? "Ébène Suite" : (currentSociete?.nom || "Ébène Suite");
  const sousTitre = currentSociete
    ? (societeConfig?.rccm || societeConfig?.nif || "Système de Gestion")
    : "Console de gestion globale";

  const showAlertes = canFeature("alertes");
  const showRecap = canFeature("recap_annuel");
  const showArchives = canFeature("archives");
  const showJsonIO = canFeature("json_io");
  const showUsersAdmin = isAdmin && canFeature("users_admin");
  const showAuditLog = isAdmin && canFeature("audit_log");
  const showCorbeille = isAdmin || isChefCompta || isChefGrh;
  const showParamSociete = isAdmin;

  const estMobile = useIsMobile();
  const navigate = useNavigate();
  const [menuMobileOuvert, setMenuMobileOuvert] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyFiles, setHistoryFiles] = useState<DriveFileInfo[]>([]);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  // Statut sauvegarde
  const saveStatus = (() => {
    if (driveStatus === "syncing") return {
      icon: <Loader2 className="size-3 animate-spin text-primary" />,
      label: "Synchronisation…",
      color: "text-primary",
    };
    if (driveStatus === "error") return {
      icon: <CloudOff className="size-3 text-destructive" />,
      label: "Erreur Drive",
      color: "text-destructive",
    };
    if (driveStatus === "success") return {
      icon: <Cloud className="size-3 text-success" />,
      label: "Drive synchronisé",
      color: "text-success",
    };
    return {
      icon: <Check className="size-3 text-success" />,
      label: lastSaved ? `Sauvegardé ${savedAgo}` : "À jour",
      color: "text-success",
    };
  })();

  const openHistory = async () => {
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      const files = await listDriveBackups();
      setHistoryFiles(files);
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleRestore = async (fileId: string) => {
    if (!store) { toast.error("Restauration impossible : store indisponible"); return; }
    if (!confirm(
      "Restaurer cette sauvegarde ?\n\nSeuls les taux fiscaux sont restaurés automatiquement. " +
      "Les autres données (factures, employés, stock…) restent celles de la base actuelle et ne sont pas modifiées."
    )) return;
    setRestoringId(fileId);
    try {
      const ok = await restoreFromDrive(fileId, store);
      if (ok) setHistoryOpen(false);
    } finally {
      setRestoringId(null);
    }
  };

  useEffect(() => {
    if (!lastSaved) return;
    const tick = () => {
      const sec = Math.floor((Date.now() - lastSaved.getTime()) / 1000);
      if (sec < 5) setSavedAgo("à l'instant");
      else if (sec < 60) setSavedAgo(`il y a ${sec}s`);
      else if (sec < 3600) setSavedAgo(`il y a ${Math.floor(sec / 60)} min`);
      else setSavedAgo(`il y a ${Math.floor(sec / 3600)} h`);
    };
    tick();
    const id = setInterval(tick, 5000);
    return () => clearInterval(id);
  }, [lastSaved]);

  // Actions secondaires du menu (menu déroulant sur ordinateur, panneau sur téléphone)
  const sid = currentSociete ? `?sid=${currentSociete.id}` : "";
  const actions: ActionMenu[] = [
    cabinet && { cle: "cabinet", icone: Users, libelle: t("cabinet.titre"), to: `/cabinet${sid}` },
    showRecap && { cle: "recap", icone: BarChart3, libelle: "Récap Annuel", onSelect: onShowRecap },
    showArchives && { cle: "archives", icone: Archive, libelle: "Archives", onSelect: onShowArchives },
    showJsonIO && { cle: "export", icone: Download, libelle: "Exporter Excel", onSelect: onExport, separe: true },
    showJsonIO && { cle: "import", icone: Upload, libelle: "Importer Excel", onSelect: () => fileRef.current?.click() },
    onDriveBackup && { cle: "drive", icone: CloudUpload, libelle: "Sauvegarder Drive", onSelect: () => void onDriveBackup(), separe: true },
    onDriveBackup && { cle: "historique", icone: FolderOpen, libelle: "Historique Drive", onSelect: () => void openHistory() },
    showCorbeille && { cle: "corbeille", icone: Trash2, libelle: "Corbeille", to: `/corbeille${sid}`, separe: true },
    showUsersAdmin && { cle: "users", icone: Users, libelle: "Utilisateurs", to: `/admin/users${sid}` },
    showAuditLog && { cle: "audit", icone: History, libelle: "Audit", to: `/admin/audit${sid}` },
    showParamSociete && { cle: "parametres", icone: Settings2, libelle: "Paramètres société", to: `/admin/societe${sid}` },
    {
      cle: "suppression", icone: Trash2, libelle: t("common.supprimer_compte"), separe: true,
      onSelect: () => window.open("https://ebnservicess.com/confidentialite#section-11", "_blank", "noopener"),
    },
  ].filter(Boolean) as ActionMenu[];

  const actionsSecondaires = actions.map(({ cle, icone: Icone, libelle, onSelect, to, separe }) => (
    <Fragment key={cle}>
      {separe && <DropdownMenuSeparator />}
      {to ? (
        <DropdownMenuItem asChild>
          <Link to={to}>
            <Icone className="size-4 mr-2" /> {libelle}
          </Link>
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem onClick={onSelect}>
          <Icone className="size-4 mr-2" /> {libelle}
        </DropdownMenuItem>
      )}
    </Fragment>
  ));

  // Téléphone : panneau latéral (fermeture par la croix, en touchant à côté ou
  // avec le bouton retour) au lieu d'un menu déroulant contenant d'autres menus.
  const choisir = (action: ActionMenu) => {
    setMenuMobileOuvert(false);
    if (action.to) navigate(action.to);
    else action.onSelect?.();
  };
  const ligneMenu = "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm hover:bg-accent active:bg-accent";

  const menuMobile = (
    <Sheet open={menuMobileOuvert} onOpenChange={setMenuMobileOuvert}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Menu"
          className="h-10 w-10 [@media(pointer:coarse)]:size-11 p-0 text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground border border-primary-foreground/20"
        >
          <Menu className="size-5" />
        </Button>
      </SheetTrigger>
      {/* Panneau compact ancré en haut à droite : hauteur selon le contenu */}
      <SheetContent
        side="right"
        className="top-2 bottom-auto right-2 flex h-auto max-h-[calc(100dvh-1rem)] w-[min(16rem,80vw)] flex-col gap-0 overflow-y-auto rounded-xl border p-0 shadow-xl"
      >
        <SheetHeader className="space-y-0.5 border-b px-3 py-2.5 pr-12 text-left">
          <SheetTitle className="text-sm">Menu</SheetTitle>
          {nomAgent && <p className="truncate text-sm font-semibold text-foreground">{nomAgent}</p>}
          <SheetDescription className="truncate text-xs">{user?.email}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-2 border-b p-2.5 empty:hidden">
          <SocieteSwitcher />
          <ActiviteSwitcher />
        </div>
        <nav className="flex flex-col p-1.5">
          {actions.map((action) => (
            <Fragment key={action.cle}>
              {action.separe && <div className="my-1 h-px bg-border" />}
              <button type="button" className={ligneMenu} onClick={() => choisir(action)}>
                <action.icone className="size-4 shrink-0 text-muted-foreground" /> {action.libelle}
              </button>
            </Fragment>
          ))}
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            className={`${ligneMenu} text-destructive`}
            onClick={() => { setMenuMobileOuvert(false); void signOut(); }}
          >
            <LogOut className="size-4 shrink-0" /> Déconnexion
          </button>
        </nav>
      </SheetContent>
    </Sheet>
  );

  return (
    <TooltipProvider>
      <header className="header-gradient text-primary-foreground shadow-lg no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between h-16 sm:h-20 gap-3">

            {/* ── ZONE GAUCHE : Logo + Identité ──────────────────────────── */}
            <div className="flex items-center gap-3 min-w-0">
              {/* Logo */}
              <div className="shrink-0">
                {logoSrc ? (
                  <div className="bg-primary-foreground/95 rounded-xl p-1.5 shadow-lg ring-1 ring-primary-foreground/30">
                    <img
                      src={logoSrc}
                      alt={nomSociete}
                      className="h-10 sm:h-12 w-auto object-contain"
                    />
                  </div>
                ) : (
                  <div className="bg-primary-foreground/15 border border-primary-foreground/30 rounded-xl h-10 sm:h-12 w-10 sm:w-12 flex items-center justify-center shadow-inner">
                    <EbeneSuiteMark tone="inverse" className="h-6 sm:h-7" />
                  </div>
                )}
              </div>

              {/* Nom + sous-titre */}
              <div className="min-w-0">
                <h1 className="font-bold text-base sm:text-lg leading-tight truncate tracking-tight">
                  {nomSociete}
                </h1>
                <p className="text-[11px] text-primary-foreground/70 truncate hidden sm:block">
                  {sousTitre}
                </p>
              </div>
            </div>

            {/* ── ZONE CENTRE : Statut + Rôles (desktop uniquement) ──────── */}
            <div className="hidden lg:flex items-center gap-2 shrink-0">
              {/* Indicateur sauvegarde avec tooltip */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className={`flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-primary-foreground/10 border border-primary-foreground/20 cursor-default ${saveStatus.color}`}>
                    {saveStatus.icon}
                    <span className="font-medium">{saveStatus.label}</span>
                  </div>
                </TooltipTrigger>
                <TooltipContent side="bottom" className="text-xs">
                  {driveStatus === "error" && driveLastError
                    ? `Erreur Drive : ${driveLastError}`
                    : driveLastBackup
                    ? `Dernière sauvegarde Drive : ${driveLastBackup.toLocaleTimeString("fr-FR")}`
                    : lastSaved
                    ? `Dernière sauvegarde : ${lastSaved.toLocaleTimeString("fr-FR")}`
                    : "Aucune sauvegarde récente"}
                </TooltipContent>
              </Tooltip>

              {/* Rôles (2 max) */}
              {roles.slice(0, 2).map((r) => (
                <Badge
                  key={r}
                  variant="secondary"
                  className="text-[10px] bg-primary-foreground/15 text-primary-foreground border-primary-foreground/20"
                >
                  {ROLE_LABELS[r]}
                </Badge>
              ))}
            </div>

            {/* ── ZONE DROITE : Actions ───────────────────────────────────── */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Alertes */}
              {showAlertes && <AlertesBell alertes={alertes} onAlerte={onAlerte} />}

              {/* Sélecteur société */}
              <div className="hidden sm:block">
                <SocieteSwitcher />
              </div>

              {/* Sélecteur d'activité (masqué si <2 activités) */}
              <div className="hidden sm:block">
                <ActiviteSwitcher />
              </div>

              {/* Langue */}
              <div className="hidden md:block">
                <LanguageSwitcher />
              </div>

              {/* PWA */}
              <InstallPWAButton />

              {/* Super Admin */}
              {isSuperAdmin && (
                <Button
                  asChild
                  variant="default"
                  size="sm"
                  className="hidden sm:flex gap-1.5 bg-primary-foreground/20 hover:bg-primary-foreground/30 text-primary-foreground border border-primary-foreground/30"
                >
                  <Link to={`/super-admin${sid}`}>
                    <Shield className="size-3.5" />
                    <span className="hidden lg:inline">Super Admin</span>
                  </Link>
                </Button>
              )}

              {/* Menu actions secondaires */}
              {estMobile ? menuMobile : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-1.5 text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground border border-primary-foreground/20"
                  >
                    <Menu className="size-4" />
                    <span className="hidden sm:inline text-xs">Menu</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel className="font-normal">
                    {nomAgent && <div className="truncate text-sm font-semibold">{nomAgent}</div>}
                    <div className="truncate text-xs text-muted-foreground">{user?.email}</div>
                  </DropdownMenuLabel>
                  {actionsSecondaires}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => signOut()}
                    className="text-destructive focus:text-destructive"
                  >
                    <LogOut className="size-4 mr-2" /> Déconnexion
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              )}
            </div>
          </div>
        </div>

        {/* Input fichier caché */}
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImport(f);
            e.target.value = "";
          }}
        />

        {/* Modal historique Drive */}
        <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <FolderOpen className="size-5" /> Historique Google Drive
              </DialogTitle>
              <DialogDescription>
                Les 10 dernières sauvegardes. « Restaurer » ne reprend que les taux fiscaux ; factures, employés et stock restent ceux de la base.
              </DialogDescription>
            </DialogHeader>
            {historyLoading ? (
              <div className="flex items-center justify-center py-8 text-muted-foreground">
                <Loader2 className="size-5 animate-spin mr-2" /> Chargement…
              </div>
            ) : historyFiles.length === 0 ? (
              <div className="py-8 text-center text-muted-foreground text-sm">
                Aucune sauvegarde trouvée.
              </div>
            ) : (
              <div className="max-h-96 overflow-y-auto divide-y">
                {historyFiles.map((f) => (
                  <div key={f.id} className="flex items-center justify-between py-3 gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-sm truncate">{f.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {new Date(f.modifiedTime).toLocaleString("fr-FR", {
                          day: "2-digit", month: "2-digit", year: "numeric",
                          hour: "2-digit", minute: "2-digit",
                        })}
                        {f.size && ` · ${(parseInt(f.size, 10) / 1024).toFixed(1)} Ko`}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      disabled={restoringId === f.id || !store}
                      onClick={() => void handleRestore(f.id)}
                    >
                      {restoringId === f.id
                        ? <Loader2 className="size-4 animate-spin" />
                        : <RefreshCw className="size-4" />}
                      <span className="ml-1.5">Restaurer</span>
                    </Button>
                  </div>
                ))}
              </div>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setHistoryOpen(false)}>Fermer</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </header>
    </TooltipProvider>
  );
};

// ── Cloche alertes ────────────────────────────────────────────────────────────
const AlertesBell = ({ alertes, onAlerte }: { alertes: Alerte[]; onAlerte?: (a: Alerte) => void }) => {
  const count = alertes.length;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative size-9 text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground"
          aria-label={`${count} alerte${count > 1 ? "s" : ""}`}
        >
          <Bell className="size-4" />
          {count > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-destructive text-destructive-foreground text-[9px] font-bold flex items-center justify-center ring-2 ring-background">
              {count > 99 ? "99+" : count}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-h-96 overflow-y-auto">
        <DropdownMenuLabel className="flex items-center justify-between">
          <span>Alertes</span>
          <span className="text-xs text-muted-foreground font-normal">{count} active{count > 1 ? "s" : ""}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {count === 0 ? (
          <div className="px-3 py-6 text-center text-sm text-muted-foreground">Aucune alerte</div>
        ) : (
          alertes.map((a) => {
            const Icon = a.severite === "danger" ? AlertCircle : a.severite === "warning" ? AlertTriangle : Info;
            const tone = a.severite === "danger" ? "text-destructive" : a.severite === "warning" ? "text-warning" : "text-primary";
            return (
              <DropdownMenuItem
                key={a.id}
                className="flex items-start gap-2 py-2 cursor-pointer focus:bg-muted"
                onSelect={() => onAlerte?.(a)}
              >
                <Icon className={`size-4 mt-0.5 shrink-0 ${tone}`} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium truncate">{a.titre}</div>
                  <div className="text-xs text-muted-foreground whitespace-normal">{a.description}</div>
                </div>
              </DropdownMenuItem>
            );
          })
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

// ── Bouton PWA ────────────────────────────────────────────────────────────────
type BIPEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const InstallPWAButton = () => {
  const [deferred, setDeferred] = useState<BIPEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined" && (window as unknown as { Capacitor?: unknown }).Capacitor) return;
    const onPrompt = (e: Event) => { e.preventDefault(); setDeferred(e as BIPEvent); };
    const onInstalled = () => { setInstalled(true); setDeferred(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (installed || !deferred) return null;

  const handleInstall = async () => {
    try {
      await deferred.prompt();
      const { outcome } = await deferred.userChoice;
      if (outcome === "accepted") toast.success("Application installée");
      setDeferred(null);
    } catch { /* ignore */ }
  };

  return (
    <Button
      onClick={handleInstall}
      variant="ghost"
      size="icon"
      className="size-9 text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground"
      title="Installer l'application"
    >
      <Smartphone className="size-4" />
    </Button>
  );
};
