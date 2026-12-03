import { Building2, Calculator, Home, LayoutDashboard, Package, Receipt, Users, Wallet } from "lucide-react";
import { useState, useMemo, useEffect, useRef, useCallback, lazy, Suspense } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useLocation } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Header } from "@/components/ebene/Header";
import { MoisNav } from "@/components/ebene/MoisNav";
import { Dashboard } from "@/components/ebene/Dashboard";
import { RecapAnnuelModal } from "@/components/ebene/RecapAnnuelModal";
import { ArchivesModal } from "@/components/ebene/ArchivesModal";
import { FacturePreview } from "@/components/ebene/FacturePreview";
import { SupabaseStatus } from "@/components/ebene/SupabaseStatus";
import { UpdateBanner } from "@/components/ebene/UpdateBanner";
import { OfflineBanner } from "@/components/ebene/OfflineBanner";
import { Skeleton } from "@/components/ui/skeleton";
import { useEbeneStoreRemote as useEbeneStore, nettoyerAncienCacheLocalStorage } from "@/hooks/useEbeneStoreRemote";
import { Facture } from "@/types/ebene";
import { tauxPourMois, todayISO, messageErreur } from "@/lib/ebene-utils";
import { toast } from "sonner";
import { enregistrerFichier, TYPE_XLSX } from "@/lib/fichiers";
import { classeurXlsx, feuillesExport, lireTauxClasseur, ErreurClasseur, FEUILLE_TAUX } from "@/lib/exportClasseur";
import { useAuth } from "@/hooks/useAuth";
import { getAlertes, type Alerte } from "@/lib/alertes";
import { useTenant } from "@/hooks/useTenant";
import { useActivites } from "@/hooks/data/useActivites";
import { useActiviteFilter } from "@/hooks/useActiviteFilter";
import { UpdateNotifier } from "@/components/electron/UpdateNotifier";
import { isElectron } from "@/lib/platform";
import { partActivite } from "@/lib/resultatActivites";
import { useMesActivites } from "@/hooks/useMesActivites";

// ── Lazy-loaded : chargé uniquement pour les comptes "employé pur" ───────────
const PortailEmploye = lazy(() =>
  import("@/components/employe/PortailEmploye").then((m) => ({ default: m.PortailEmploye }))
);

// ── Onglets chargés à l'ouverture (Radix démonte les onglets inactifs) ──────
// Évite de télécharger jsPDF / xlsx / modules métier avant le premier affichage.
const Comptabilite = lazy(() => import("@/components/ebene/Comptabilite").then((m) => ({ default: m.Comptabilite })));
const Fiscalite = lazy(() => import("@/components/ebene/Fiscalite").then((m) => ({ default: m.Fiscalite })));
const Factures = lazy(() => import("@/components/ebene/Factures").then((m) => ({ default: m.Factures })));
const GRH = lazy(() => import("@/components/ebene/GRH").then((m) => ({ default: m.GRH })));
const MonPortail = lazy(() => import("@/components/ebene/MonPortail").then((m) => ({ default: m.MonPortail })));
const Stock = lazy(() => import("@/components/ebene/Stock").then((m) => ({ default: m.Stock })));
const Immobilisations = lazy(() => import("@/components/ebene/Immobilisations").then((m) => ({ default: m.Immobilisations })));

const PortalFallback = () => (
  <div className="p-8 space-y-3">
    <Skeleton className="h-8 w-48" />
    <Skeleton className="h-4 w-full" />
    <Skeleton className="h-4 w-3/4" />
    <Skeleton className="h-64 w-full" />
  </div>
);

const Index = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const now = new Date();
  const [annee, setAnnee] = useState(now.getFullYear());
  const [mois, setMois] = useState(now.getMonth() + 1);
  const [showRecap, setShowRecap] = useState(false);
  const [showArchives, setShowArchives] = useState(false);
  const [previewFacture, setPreviewFacture] = useState<Facture | null>(null);
  const { perms, can, isEmployeOnly, isEmploye, isAdmin } = useAuth();
  const { societeConfig, currentSociete, isSuperAdmin, societes } = useTenant();

  const effectiveSocieteId = currentSociete?.id ?? null;
  const qc = useQueryClient();

  // ─── Compartiment d'activité courant ──────────────────────────────────────
  const { activites } = useActivites(effectiveSocieteId);
  const { currentActiviteId, setActiviteId } = useActiviteFilter();
  // Utilisateur limité à certaines activités (droits appliqués par la base) :
  // une seule autorisée → le filtre y est verrouillé ; sinon, pas d'activité interdite
  const mesActivites = useMesActivites(effectiveSocieteId);
  useEffect(() => {
    if (!mesActivites) return;
    const autorisee = currentActiviteId && mesActivites.includes(currentActiviteId);
    if (!autorisee && (mesActivites.length === 1 || currentActiviteId)) setActiviteId(mesActivites[0]);
  }, [mesActivites, currentActiviteId, setActiviteId]);
  // On ne retient l'activité de l'URL que si elle appartient à la société.
  const validActiviteId = useMemo(
    () => (activites.some((a) => a.id === currentActiviteId) ? currentActiviteId : null),
    [activites, currentActiviteId],
  );

  // ─── Purge globale du cache React Query au changement de société ──────────
  // • Quand l'ID change (null → A, A → B, B → A) : supprime le cache de
  //   l'ancienne société pour éviter tout affichage de données croisées.
  // • Premier montage avec un ID valide : invalide tout le cache de cette
  //   société pour forcer un rechargement propre depuis Supabase.
  const prevSidRef = useRef<string | null | undefined>(undefined); // undefined = pas encore initialisé
  useEffect(() => {
    const prev = prevSidRef.current;
    const current = effectiveSocieteId;

    if (prev === undefined) {
      // Premier rendu avec une société : invalide pour forcer un fetch frais
      if (current) {
        qc.invalidateQueries({
          predicate: (query) => {
            const key = query.queryKey;
            return Array.isArray(key) && key[1] === current;
          },
        });
      }
    } else if (prev !== null && prev !== current) {
      // Changement de société : efface entièrement le cache de l'ancienne
      qc.removeQueries({
        predicate: (query) => {
          const key = query.queryKey;
          return Array.isArray(key) && key[1] === prev;
        },
      });
    }

    prevSidRef.current = current;
  }, [effectiveSocieteId, qc]);

  const store = useEbeneStore(effectiveSocieteId, {
    activiteId: validActiviteId,
  });
  useEffect(() => {
    if (currentSociete?.id) {
      nettoyerAncienCacheLocalStorage(currentSociete.id);
    }
  }, [currentSociete?.id]);
  const data = store.getMois(annee, mois);
  const taux = tauxPourMois(store.tauxHistorique, annee, mois);

  // Employés effectivement intégrés à la paie (validés ou créés avant le
  // workflow de validation — donc statutValidation absent). Les employés
  // 'en_validation' ou 'rejete' sont visibles uniquement côté GRH.
  // Activité affichée : seuls ses employés (paie, GRH, masse salariale)
  const employesActivite = useMemo(
    () => (validActiviteId ? store.employes.filter((e) => partActivite(e, validActiviteId) > 0) : store.employes),
    [store.employes, validActiviteId],
  );
  const employesPaie = useMemo(
    () =>
      employesActivite.filter(
        (e) => !e.statutValidation || e.statutValidation === "valide"
      ),
    [employesActivite]
  );

  // Toute la société, quelle que soit l'activité affichée : alertes (caisse,
  // échéances) et fiscalité (déclarations) sont communes.
  const employesSociete = useMemo(
    () => store.employes.filter((e) => !e.statutValidation || e.statutValidation === "valide"),
    [store.employes],
  );
  const dataSociete = store.donneesConsolidees[`${annee}-${mois}`] ?? data;

  const alertes = useMemo(
    () =>
      getAlertes({
        donneesMensuelles: store.donneesConsolidees,
        employes: employesSociete,
        articles: store.articles,
        activites,
      }),
    [store.donneesConsolidees, employesSociete, store.articles, activites]
  );

  // (La redirection des comptes 'employe' purs vers le portail se fait plus bas,
  //  après le dernier hook — voir juste avant le return principal.)
  const exportExcel = async () => {
    try {
      const XLSX = await import("xlsx");
      const feuilles = feuillesExport(
        {
          donneesMensuelles: store.donneesMensuelles,
          employes: store.employes,
          paramsAnnuels: store.paramsAnnuels,
          tauxHistorique: store.tauxHistorique,
          articles: store.articles,
          fournisseurs: store.fournisseurs,
          categoriesStock: store.categoriesStock,
          sanctions: store.sanctions,
          immobilisations: store.immobilisations,
        },
        { societe: currentSociete?.nom ?? "", activites, maintenant: new Date() },
      );
      const societe = (currentSociete?.nom ?? "Societe").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
      await enregistrerFichier(t("index_page.archive_filename", { societe, date: todayISO() }), classeurXlsx(XLSX, feuilles), TYPE_XLSX);
      toast.success(t("index_page.archive_exported"));
    } catch (e) {
      toast.error(messageErreur(e, t("index_page.export_failed")));
    }
  };

  const importExcel = async (file: File) => {
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
      const ws = wb.Sheets[FEUILLE_TAUX];
      if (!ws) throw new ErreurClasseur(t("index_page.import_no_sheet", { onglet: FEUILLE_TAUX }));
      const tauxHistorique = lireTauxClasseur(XLSX.utils.sheet_to_json<Record<string, unknown>>(ws));
      if (!tauxHistorique.length) throw new ErreurClasseur(t("index_page.import_no_sheet", { onglet: FEUILLE_TAUX }));
      if (!confirm(t("index_page.confirm_import", { n: tauxHistorique.length }))) return;
      // importerDonnees indique lui-même ce qui a été importé (import partiel)
      store.importerDonnees({ tauxHistorique });
    } catch (e) {
      toast.error(e instanceof ErreurClasseur ? e.message : t("index_page.import_invalid"));
    }
  };

  // Messages des paramètres fiscaux.
  const tp = (k: string) => t(`index_page.perms.${k}`);

  // Niveaux par module
  const lvlCompta = perms.compta;
  const lvlFact = perms.factures;
  const lvlStock = perms.stock;
  const lvlImmo = perms.immobilisations;
  const lvlFisc = perms.fiscalite;
  const lvlParamSoc = perms.parametres_sociaux;
  const lvlGrh = perms.grh;

  // Helpers permissions
  const comptaWrite = can("compta", "write");
  const comptaValidate = can("compta", "validate");
  // Pièces déjà en comptabilité (dotations et cessions passées une seule fois)
  // Pièces encore en brouillon (ex. acquisition d'immobilisation pas encore validée)
  const piecesBrouillon = useMemo(
    () => new Set(Object.values(store.donneesConsolidees).flatMap((m) => (m?.ecritures ?? []).filter((e) => e.statut === "brouillon").map((e) => e.numeroPiece))),
    [store.donneesConsolidees],
  );
  const piecesComptables = useMemo(
    () => new Set(Object.values(store.donneesConsolidees).flatMap((m) => (m?.ecritures ?? []).map((e) => e.numeroPiece))),
    [store.donneesConsolidees],
  );
  const factWrite = can("factures", "write");
  const factValidate = can("factures", "validate");
  const stockWrite = can("stock", "write");
  const stockValidate = can("stock", "validate");
  const immoWrite = can("immobilisations", "write");
  const immoValidate = can("immobilisations", "validate");
  const fiscWrite = can("fiscalite", "write");
  const grhWrite = can("grh", "write");
  const grhValidate = can("grh", "validate");

  // Visibilité des onglets
  // Module guards : si une société est sélectionnée, on respecte ses
  // modules activés. Sans config (pas de société courante), on garde le
  // comportement historique (tout autorisé selon les permissions).
  const cfg = societeConfig;
  const modOk = (key: keyof NonNullable<typeof cfg>): boolean =>
    cfg ? Boolean(cfg[key]) : true;
  const showDashboard = can("dashboard", "read");
  const showCompta = lvlCompta !== "none";
  const showCommercial = lvlFact !== "none";
  const showStock = lvlStock !== "none" && modOk("module_stock");
  const showImmo = lvlImmo !== "none" && modOk("module_immobilisations");
  const showFisc = (lvlFisc !== "none" || lvlParamSoc !== "none") && modOk("module_fiscalite");
  const showGrh = lvlGrh !== "none" && modOk("module_grh");
  const showPortail = showGrh || (isEmploye && !isEmployeOnly);

  const visibleTabs = [
    showDashboard, showCompta, showFisc, showCommercial, showStock, showImmo, showGrh, showPortail,
  ].filter(Boolean).length;
  const defaultTab = showDashboard
    ? "dashboard"
    : showCompta ? "compta"
    : showCommercial ? "commercial"
    : showStock ? "stock"
    : showImmo ? "immo"
    : showGrh ? "grh"
    : showFisc ? "fisc"
    : "compta";
  const gridCols = visibleTabs >= 8 ? "lg:grid-cols-8"
    : visibleTabs === 7 ? "lg:grid-cols-7"
    : visibleTabs === 6 ? "lg:grid-cols-6"
    : visibleTabs === 5 ? "lg:grid-cols-5"
    : visibleTabs === 4 ? "lg:grid-cols-4"
    : visibleTabs === 3 ? "lg:grid-cols-3"
    : visibleTabs === 2 ? "lg:grid-cols-2"
    : "lg:grid-cols-1";

  // ── Onglet actif piloté par les search params React Router ──────────────
  // useLocation() est réactif : se met à jour automatiquement sur Back/Forward.
  // useNavigate() pousse une vraie entrée dans la pile React Router (= Back fonctionne).
  const searchParams = new URLSearchParams(location.search);
  const tabFromUrl = searchParams.get("tab");
  const effectiveTab = tabFromUrl || defaultTab;

  // Stable entre les rendus : évite de réinstaller l'écouteur clavier à chaque rendu
  const handleTabChange = useCallback((value: string) => {
    const params = new URLSearchParams(location.search);
    params.set("tab", value);
    navigate({ search: params.toString() });
  }, [location.search, navigate]);

  const ouvrirAlerte = (a: Alerte) => {
    const tab = {
      facture: showCommercial && "commercial",
      fiscal: showFisc && "fisc",
      rh: showGrh && "grh",
      stock: showStock && "stock",
      tresorerie: showCompta && "compta",
    }[a.categorie];
    if (!tab) return;

    handleTabChange(tab);
    if (a.categorie !== "facture") return;
    if (a.date) {
      const [anneeFacture, moisFacture] = a.date.split("-");
      setAnnee(Number(anneeFacture));
      setMois(Number(moisFacture));
    }
    const facture = Object.values(store.donneesMensuelles)
      .flatMap((m) => m.factures ?? [])
      .find((f) => String(f.id) === a.factureId);
    setPreviewFacture(facture ?? null);
  };

  // P7 — Raccourcis clavier globaux (Ctrl+1..8 → changer d'onglet)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignorer si focus dans un input/textarea/select
      const tag = (e.target as HTMLElement).tagName;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;

      if (e.ctrlKey && !e.shiftKey && !e.altKey) {
        const num = parseInt(e.key, 10);
        if (num >= 1 && num <= 8) {
          e.preventDefault();
          const tabOrder = [
            showDashboard  && "dashboard",
            showCompta     && "compta",
            showFisc       && "fisc",
            showCommercial && "commercial",
            showStock      && "stock",
            showImmo       && "immo",
            showGrh        && "grh",
            showPortail    && "portail",
          ].filter(Boolean) as string[];
          const tab = tabOrder[num - 1];
          if (tab) handleTabChange(tab);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showDashboard, showCompta, showFisc, showCommercial, showStock, showImmo, showGrh, showPortail, handleTabChange]);

  // Compte 'employe' pur → portail self-service uniquement.
  // Placé après TOUS les hooks : les rôles arrivent après le premier rendu,
  // isEmployeOnly peut donc passer de false à true sans changer l'ordre des hooks.
  if (isEmployeOnly) {
    return (
      <Suspense fallback={<PortalFallback />}>
        <PortailEmploye />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Header
        onExport={() => void exportExcel()}
        onImport={(f) => void importExcel(f)}
        onShowRecap={() => setShowRecap(true)}
        onShowArchives={() => setShowArchives(true)}
        lastSaved={store.lastSaved}
        alertes={alertes}
        onAlerte={ouvrirAlerte}
      />

      <main className="max-w-7xl mx-auto px-3 sm:px-6 py-3 sm:py-6 space-y-3 sm:space-y-5">
        <MoisNav
          mois={mois}
          annee={annee}
          annees={store.anneesDisponibles}
          onMois={setMois}
          onAnnee={setAnnee}
        />

        <div className="card-elevated p-3 sm:p-6 no-print">
          <Tabs value={effectiveTab} onValueChange={handleTabChange} className="w-full">
            <TabsList className={`tabs-scroll justify-start lg:grid ${gridCols} w-full mb-4 sm:mb-5 h-auto`}>
              {showDashboard && (
                <TabsTrigger value="dashboard" className="py-2.5 text-sm font-semibold">
                  <LayoutDashboard className="size-4 shrink-0 mr-1" aria-hidden="true" /> {t("tabs.dashboard")}
                </TabsTrigger>
              )}
              {showCompta && (
                <TabsTrigger value="compta" className="py-2.5 text-sm font-semibold">
                  <Wallet className="size-4 shrink-0 mr-1" aria-hidden="true" /> {t("tabs.accounting")}
                </TabsTrigger>
              )}
              {showFisc && (
                <TabsTrigger value="fisc" className="py-2.5 text-sm font-semibold">
                  <Calculator className="size-4 shrink-0 mr-1" aria-hidden="true" /> {t("tabs.tax")}
                </TabsTrigger>
              )}
              {showCommercial && (
                <TabsTrigger value="commercial" className="py-2.5 text-sm font-semibold">
                  <Receipt className="size-4 shrink-0 mr-1" aria-hidden="true" /> Commercial
                </TabsTrigger>
              )}
              {showStock && (
                <TabsTrigger value="stock" className="py-2.5 text-sm font-semibold">
                  <Package className="size-4 shrink-0 mr-1" aria-hidden="true" /> {t("tabs.stock")}
                </TabsTrigger>
              )}
              {showImmo && (
                <TabsTrigger value="immo" className="py-2.5 text-sm font-semibold">
                  <Building2 className="size-4 shrink-0 mr-1" aria-hidden="true" /> {t("tabs.fixed_assets")}
                </TabsTrigger>
              )}
              {showGrh && (
                <TabsTrigger value="grh" className="py-2.5 text-sm font-semibold">
                  <Users className="size-4 shrink-0 mr-1" aria-hidden="true" /> {t("tabs.hr")}
                </TabsTrigger>
              )}
              {showPortail && (
                <TabsTrigger value="portail" className="py-2.5 text-sm font-semibold">
                  <Home className="size-4 shrink-0 mr-1" aria-hidden="true" /> Mon Portail
                </TabsTrigger>
              )}
            </TabsList>

            <Suspense fallback={<PortalFallback />}>
            {showDashboard && (
              <TabsContent value="dashboard">
                <Dashboard
                  donneesMensuelles={store.donneesMensuelles}
                  employes={employesPaie}
                  tauxHistorique={store.tauxHistorique}
                  annee={annee}
                  mois={mois}
                  activites={activites.filter((a) => a.actif)}
                  activiteFiltre={validActiviteId}
                  donneesSociete={store.donneesConsolidees}
                />
              </TabsContent>
            )}

            {showCompta && (
            <TabsContent value="compta">
              <Comptabilite
                data={data}
                piecesExistantes={piecesComptables}
                annee={annee}
                mois={mois}
                employes={employesPaie}
                taux={taux}
                donneesMensuelles={store.donneesMensuelles}
                donneesSociete={store.donneesConsolidees}
                employesSociete={employesSociete}
                immobilisationsSociete={store.immobilisationsSociete}
                articlesSociete={store.articlesSociete}
                onAdd={comptaWrite
                  ? (t) => store.addTransaction(annee, mois, t)
                  : undefined}
                onRemove={comptaValidate
                  ? (id) => store.removeTransaction(annee, mois, id)
                  : undefined}
                isChefCompta={comptaValidate}
                onValider={(id) => store.validerTransaction(annee, mois, id)}
                onRejeter={(id, motif) => store.rejeterTransaction(annee, mois, id, motif)}
                onAddEcriture={comptaWrite
                  ? (e) => store.addEcriture(annee, mois, e)
                  : undefined}
                onValiderEcriture={comptaValidate
                  ? (id) => store.validerEcriture(annee, mois, id)
                  : undefined}
                onRejeterEcriture={comptaValidate
                  ? (id, motif) => store.rejeterEcriture(annee, mois, id, motif)
                  : undefined}
                onRemoveEcriture={comptaValidate
                  ? (id) => store.removeEcriture(annee, mois, id)
                  : undefined}
              />
            </TabsContent>
            )}

            {showFisc && (
            <TabsContent value="fisc">
              <Fiscalite
                data={dataSociete}
                employes={employesSociete}
                vueActivite={!!validActiviteId}
                onReverser={comptaWrite ? store.reverserCotisations : undefined}
                annee={annee}
                mois={mois}
                paramsAnnee={store.getParamAnnuel(annee)}
                onUpdateParams={fiscWrite
                  ? (p) => store.setParamAnnuel(annee, p)
                  : () => toast.error(tp("fisc_params"))}
                donneesMensuelles={store.donneesConsolidees}
                tauxHistorique={store.tauxHistorique}
                onAjouterTaux={fiscWrite ? store.ajouterTaux : async () => { toast.error(tp("fisc_taux_modify")); return false; }}
                onSupprimerTaux={fiscWrite ? store.supprimerTaux : () => toast.error(tp("fisc_taux_delete"))}
              />
            </TabsContent>
            )}

            {showCommercial && (
            <TabsContent value="commercial">
              <Factures
                annee={annee}
                articles={store.articles}
                donneesMensuelles={store.donneesMensuelles}
                data={data}
                onAdd={factWrite
                  ? (f) => store.addFacture(annee, mois, f)
                  : undefined}
                onRemove={factValidate
                  ? (id) => store.removeFacture(annee, mois, id)
                  : undefined}
                onAnnuler={factValidate
                  ? (id) => store.annulerFacture(annee, mois, id)
                  : undefined}
                onMarquerPayee={factWrite
                  ? (id, compte) => store.marquerPayee(annee, mois, id, compte)
                  : undefined}
                onConvertir={factWrite
                  ? (id, num) => store.convertirProforma(annee, mois, id, num)
                  : undefined}
                onPreview={setPreviewFacture}
                isChefCompta={factValidate}
                onValider={(id) => store.validerFacture(annee, mois, id)}
                onRejeter={(id, motif) => store.rejeterFacture(annee, mois, id, motif)}
                onUpdateFacture={factWrite
                  ? (id, patch) => store.updateFacture(annee, mois, id, patch)
                  : undefined}
                onAddDevis={factWrite
                  ? (d) => store.addDevis(annee, mois, d)
                  : undefined}
                onRemoveDevis={factValidate
                  ? (id) => store.removeDevis(annee, mois, id)
                  : undefined}
                onConvertirDevis={factWrite
                  ? (id, num) => store.convertirDevisEnFacture(annee, mois, id, num)
                  : undefined}
                onUpdateDevis={factWrite
                  ? (id, patch) => store.updateDevis(annee, mois, id, patch)
                  : undefined}
              />
            </TabsContent>
            )}

            {showStock && (
            <TabsContent value="stock">
              <Stock
                data={data}
                annee={annee}
                mois={mois}
                articles={store.articles}
                fournisseurs={store.fournisseurs}
                categories={store.categoriesStock}
                onAddArticle={stockWrite ? store.addArticle : undefined}
                onUpdateArticle={stockWrite ? store.updateArticle : undefined}
                onRemoveArticle={stockValidate ? store.removeArticle : undefined}
                onAddFournisseur={stockWrite ? store.addFournisseur : undefined}
                onUpdateFournisseur={stockWrite ? store.updateFournisseur : undefined}
                onRemoveFournisseur={stockValidate ? store.removeFournisseur : undefined}
                onAddCategorie={stockWrite ? store.addCategorieStock : undefined}
                onRemoveCategorie={stockValidate ? store.removeCategorieStock : undefined}
                onConstaterStock={stockValidate && comptaWrite ? store.constaterStock : undefined}
                onTransferer={stockWrite ? store.transfererStock : undefined}
                onValiderInventaire={stockWrite ? store.validerInventaire : undefined}
                onAddEntreeAchat={stockWrite ? store.addEntreeStockAchat : undefined}
                onAddMouvement={stockWrite ? async (a, m, mv) => (await store.addMouvementStock(a, m, mv)) === "ok" : undefined}
                onRemoveMouvement={isAdmin ? store.removeMouvementStock : undefined}
                isChefCompta={stockValidate}
              />
            </TabsContent>
            )}

            {showGrh && (
            <TabsContent value="grh">
              <GRH
                key={currentSociete?.id}
                employes={employesActivite}
                data={data}
                annee={annee}
                mois={mois}
                allAbsences={Object.values(store.donneesMensuelles).flatMap((m) => m.absences || [])}
                sanctions={store.sanctions}
                isChefGrh={grhValidate}
                onAddEmploye={grhWrite ? store.addEmploye : undefined}
                onUpdateEmploye={grhWrite ? store.updateEmploye : undefined}
                onRemoveEmploye={grhValidate ? store.removeEmploye : undefined}
                onValiderEmploye={grhValidate ? store.validerEmploye : undefined}
                onRejeterEmploye={grhValidate ? store.rejeterEmploye : undefined}
                onAddPrime={grhWrite ? (eid, p) => store.addPrime(annee, mois, eid, p) : undefined}
                onRemovePrime={grhValidate ? (eid, pid) => store.removePrime(annee, mois, eid, pid) : undefined}
                onAddAbsence={grhWrite ? (a) => store.addAbsence(annee, mois, a) : undefined}
                onRemoveAbsence={grhValidate ? (id) => store.removeAbsence(annee, mois, id) : undefined}
                onSetHeuresSup={grhWrite ? (eid, hs) => store.setHeuresSup(annee, mois, eid, hs) : undefined}
                onSetRetenue={grhWrite ? (eid, m) => store.setRetenue(annee, mois, eid, m) : undefined}
                onAddSanction={grhWrite ? store.addSanction : undefined}
                onRemoveSanction={grhValidate ? store.removeSanction : undefined}
                onValiderPrime={(eid, pid) => store.validerPrime(annee, mois, eid, pid)}
                onRejeterPrime={(eid, pid, motif) => store.rejeterPrime(annee, mois, eid, pid, motif)}
                onValiderAbsence={(id) => store.validerAbsence(annee, mois, id)}
                onRejeterAbsence={(id, motif) => store.rejeterAbsence(annee, mois, id, motif)}
                onValiderHeuresSup={(eid) => store.validerHeuresSup(annee, mois, eid)}
                onRejeterHeuresSup={(eid, motif) => store.rejeterHeuresSup(annee, mois, eid, motif)}
                onValiderSanction={(id) => store.validerSanction(id)}
                onRejeterSanction={(id, motif) => store.rejeterSanction(id, motif)}
                employesCorbeille={store.employesCorbeille}
                onRestoreEmploye={grhValidate ? store.restoreEmploye : undefined}
                onPurgeEmploye={grhValidate ? store.purgeEmploye : undefined}
              />
            </TabsContent>
            )}

            {showPortail && (
            <TabsContent value="portail">
              <MonPortail />
            </TabsContent>
            )}

            {showImmo && (
            <TabsContent value="immo">
              <Immobilisations
                annee={annee}
                immobilisations={store.immobilisations}
                onAdd={immoWrite
                  ? store.addImmobilisation
                  : undefined}
                onRemove={immoValidate
                  ? store.removeImmobilisation
                  : undefined}
                onCeder={immoWrite ? store.cederImmobilisation : undefined}
                canEdit={immoWrite}
                onAddEcriture={comptaWrite
                  ? (a, m, e) => store.addEcriture(a, m, e)
                  : undefined}
                moisDotation={12}
                piecesExistantes={piecesComptables}
                piecesBrouillon={piecesBrouillon}
                ecrituresValidees={comptaValidate}
              />
            </TabsContent>
            )}
            </Suspense>
          </Tabs>
        </div>

        <footer className="text-center text-xs text-muted-foreground py-4 no-print">
          <SupabaseStatus />
          {t("index_page.footer_regulier")}
        </footer>
      </main>

      <RecapAnnuelModal
        open={showRecap}
        onOpenChange={setShowRecap}
        annee={annee}
        donneesMensuelles={store.donneesMensuelles}
        immobilisations={store.immobilisations}
        tauxHistorique={store.tauxHistorique}
      />
      <ArchivesModal
        open={showArchives}
        onOpenChange={setShowArchives}
        donneesMensuelles={store.donneesMensuelles}
        onJump={(a, m) => {
          setAnnee(a);
          setMois(m);
        }}
      />
      <FacturePreview facture={previewFacture} onClose={() => setPreviewFacture(null)} />
      {isElectron() && <UpdateNotifier />}
      <UpdateBanner />
      <OfflineBanner />
    </div>
  );
};

export default Index;
