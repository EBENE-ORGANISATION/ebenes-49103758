import { useMemo, useState } from "react";
import { ecritureTresorerieAutonome } from "@/lib/ecrituresTresorerie";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  Area,
  AreaChart,
  Cell,
} from "recharts";
import {
  TrendingUp,
  Wallet,
  FileWarning,
  Banknote,
  AlertCircle,
  AlertTriangle,
  Info,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { useTranslation } from "react-i18next";
import type {
  DonneesMensuelles,
  Employe,
  TauxFiscaux,
  MoisData,
  Activite,
} from "@/types/ebene";
import { formatMontant, formatSolde, moisKey, tauxPourMois, transactionComptabilisee, tvaDepuisTransactions } from "@/lib/ebene-utils";
import { fiscaliteDepuisEcritures } from "@/lib/etatsFinanciers";
import { calculerPaie } from "@/lib/paie";
import { TAUX_DEFAUT } from "@/types/ebene";
import { TresorerieCard } from "./TresorerieCard";
import { caHTMois, embaucheAvantFinMois, facturesEnAttenteFinMois, tresorerieFinMois } from "@/lib/tableauDeBord";
import { partActivite, resultatParActivite } from "@/lib/resultatActivites";

interface DashboardProps {
  donneesMensuelles: DonneesMensuelles;
  employes: Employe[];
  tauxHistorique: TauxFiscaux[];
  annee: number;
  mois: number;
  /** Activités actives de la société (pour la répartition consolidée). */
  activites?: Activite[];
  /** Activité filtrée courante (null = vue consolidée). */
  activiteFiltre?: string | null;
  /** Données de toute la société : banques et caisses sont communes aux activités. */
  donneesSociete?: DonneesMensuelles;
}

/**
 * Restreint une MoisData à une activité donnée. `aid = null` cible les lignes
 * sans activité (non rattachées). Utilisé pour la répartition par activité.
 */
const filterMoisByActivite = (m: MoisData, aid: string | null): MoisData => {
  const match = (row: { activiteId?: string | null }) =>
    aid === null ? !row.activiteId : row.activiteId === aid;
  return {
    ...m,
    transactions: m.transactions.filter(match),
    factures: m.factures.filter(match),
    ecritures: (m.ecritures || []).filter(match),
  };
};

const MOIS_VIDE: MoisData = {
  transactions: [], factures: [], absences: [], primes: {}, heuresSup: {},
  retenues: {}, mouvementsStock: [], devis: [], ecritures: [],
};

const MOIS_COURTS = [
  "Jan", "Fév", "Mar", "Avr", "Mai", "Juin",
  "Juil", "Août", "Sep", "Oct", "Nov", "Déc",
];

// ── Helpers consolidés (transactions + écritures SYSCOHADA) : src/lib/tableauDeBord.ts

const sumTvaCollectee = (m: MoisData): number => {
  // Depuis écritures validées (comptes 4431/4432) — fallback sur factures payées
  const fromEcritures = (m.ecritures || [])
    .filter((e) => e.statut === "valide")
    .reduce((total, e) => {
      const lignes = Array.isArray(e.lignes) ? e.lignes : [];
      return total + lignes
        .filter((l) => l.compte.startsWith("4431") || l.compte.startsWith("4432"))
        .reduce((s, l) => s + Math.max(0, l.credit - l.debit), 0);
    }, 0);
  if (fromEcritures > 0) return fromEcritures;
  return m.factures
    .filter((f) => f.statut === "payee" && f.avecTva)
    .reduce((s, f) => s + f.totalTva, 0);
};

// ── Mode unité ───────────────────────────────────────────────────────────────
type UnitMode = "F" | "kF" | "100kF";
const UNIT_DIV: Record<UnitMode, number> = { F: 1, kF: 1_000, "100kF": 100_000 };
const UNIT_SUFFIX: Record<UnitMode, string> = { F: "F", kF: "k F", "100kF": "×100k F" };

const formatUnit = (n: number, mode: UnitMode): string => {
  // Montant signé : une trésorerie ou un solde négatif garde son « − »
  if (mode === "F") return formatSolde(n);
  const v = n / UNIT_DIV[mode];
  const abs = Math.abs(v);
  const formatted = abs.toLocaleString("fr-FR", {
    minimumFractionDigits: abs >= 100 ? 0 : 1,
    maximumFractionDigits: abs >= 100 ? 0 : 1,
  });
  return `${v < 0 ? "-" : ""}${formatted} ${UNIT_SUFFIX[mode]}`;
};

// ── Calcul tendance (%) ───────────────────────────────────────────────────────
const calcTendance = (actuel: number, precedent: number): number | null => {
  if (precedent === 0) return null;
  return ((actuel - precedent) / precedent) * 100;
};

// ── Tone styles (module-level pour partage entre composants) ─────────────────
type Tone = "primary" | "success" | "warning" | "destructive" | "muted";
const TONE_BG: Record<Tone, string> = {
  primary:     "bg-primary/10 text-primary",
  success:     "bg-success/15 text-success",
  warning:     "bg-warning/15 text-warning",
  destructive: "bg-destructive/15 text-destructive",
  muted:       "bg-muted text-muted-foreground",
};

// ── Composant principal ───────────────────────────────────────────────────────
export const Dashboard = ({
  donneesMensuelles,
  employes,
  tauxHistorique,
  annee,
  mois,
  activites = [],
  activiteFiltre = null,
  donneesSociete,
}: DashboardProps) => {
  const donneesTreso = donneesSociete ?? donneesMensuelles;
  const { t } = useTranslation();

  const [unit, setUnit] = useState<UnitMode>(() => {
    try {
      const saved = localStorage.getItem("ebene:dashboard:unit");
      if (saved === "F" || saved === "kF" || saved === "100kF") return saved;
    } catch { /* ignore */ }
    return "F";
  });

  const setUnitPersist = (u: UnitMode) => {
    setUnit(u);
    try { localStorage.setItem("ebene:dashboard:unit", u); } catch { /* ignore */ }
  };

  const fmt = (n: number) => formatUnit(n, unit);

  const moisCourant  = donneesMensuelles[moisKey(annee, mois)];
  const moisPrecKey  = mois === 1 ? moisKey(annee - 1, 12) : moisKey(annee, mois - 1);
  const moisPrecedent = donneesMensuelles[moisPrecKey];
  const taux = tauxPourMois(tauxHistorique, annee, mois) || TAUX_DEFAUT;

  // ── KPIs ─────────────────────────────────────────────────────────────────
  const kpis = useMemo(() => {
    const m: MoisData  = moisCourant  ?? { transactions: [], factures: [], primes: {}, ecritures: [] };
    const mp: MoisData = moisPrecedent ?? { transactions: [], factures: [], primes: {}, ecritures: [] };

    const ca         = caHTMois(m, taux.tva);
    const caPrecedent = caHTMois(mp, taux.tva);
    const tendanceCA = calcTendance(ca, caPrecedent);

    // Brut du mois calculé comme les bulletins (ancienneté, primes et HS
    // validées, congés sans solde déduits)
    const masseSalariale = employes
      .filter((e) => embaucheAvantFinMois(e, annee, mois))
      .reduce((s, e) => {
        const p = calculerPaie(e, m, annee, mois, taux);
        return s + (p.brut - p.deductionSansSolde) * partActivite(e, activiteFiltre);
      }, 0);

    // Impayées à ce jour, y compris celles émises les mois précédents
    const facturesImpayees = facturesEnAttenteFinMois(donneesMensuelles, annee, mois);
    const montantImpaye    = facturesImpayees.reduce((s, f) => s + f.totalTtc, 0);

    // Trésorerie (classe 5) à la fin du mois affiché et à la fin du mois précédent
    const tresorerie = tresorerieFinMois(donneesTreso, annee, mois);
    const [aPrec, mPrec] = mois === 1 ? [annee - 1, 12] : [annee, mois - 1];
    const tresoreriePrecedente = tresorerieFinMois(donneesTreso, aPrec, mPrec);
    const tendanceTresorerie = calcTendance(tresorerie, tresoreriePrecedente);

    return {
      ca, caPrecedent, tendanceCA,
      masseSalariale,
      facturesImpayees: facturesImpayees.length,
      montantImpaye,
      tresorerie, tresoreriePrecedente, tendanceTresorerie,
    };
  }, [moisCourant, moisPrecedent, taux, employes, donneesMensuelles, donneesTreso, annee, mois, activiteFiltre]);

  // ── Sparkline trésorerie 6 mois ──────────────────────────────────────────
  const sparklineTresorerie = useMemo(() => {
    const out: { v: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(annee, mois - 1 - i, 1);
      out.push({ v: tresorerieFinMois(donneesTreso, d.getFullYear(), d.getMonth() + 1) });
    }
    return out;
  }, [donneesTreso, annee, mois]);

  // ── Série CA 12 mois ─────────────────────────────────────────────────────
  const serieCA = useMemo(() => {
    const out: { label: string; ca: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const d  = new Date(annee, mois - 1 - i, 1);
      const a  = d.getFullYear();
      const mo = d.getMonth() + 1;
      const mm = donneesMensuelles[moisKey(a, mo)];
      out.push({
        label: `${MOIS_COURTS[d.getMonth()]} ${String(a).slice(2)}`,
        ca: mm ? caHTMois(mm, tauxPourMois(tauxHistorique, a, mo).tva) : 0,
      });
    }
    return out;
  }, [donneesMensuelles, annee, mois, tauxHistorique]);

  const moyenneCA = useMemo(() => {
    const vals = serieCA.map((d) => d.ca).filter((v) => v > 0);
    return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  }, [serieCA]);

  const picCA = useMemo(
    () => serieCA.reduce((max, d) => (d.ca > max.ca ? d : max), serieCA[0]),
    [serieCA],
  );

  // ── Série charges fiscales 12 mois ───────────────────────────────────────
  const serieFiscale = useMemo(() => {
    const out: { label: string; TVA: number; CNSS: number; IRPP: number; total: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const d    = new Date(annee, mois - 1 - i, 1);
      const a    = d.getFullYear();
      const mo   = d.getMonth() + 1;
      const mm   = donneesMensuelles[moisKey(a, mo)] ?? MOIS_VIDE;
      const tva  = sumTvaCollectee(mm);
      // CNSS/AMU (parts salariale + patronale) et IRPP calculés comme sur les
      // bulletins, avec les taux du mois, pour les employés déjà embauchés.
      const tauxMois = tauxPourMois(tauxHistorique, a, mo) || TAUX_DEFAUT;
      let cnss = 0;
      let irpp = 0;
      for (const e of employes) {
        if (!embaucheAvantFinMois(e, a, mo)) continue;
        const p = calculerPaie(e, mm, a, mo, tauxMois);
        cnss += p.cnssSal + p.amuSal + p.cnssEmp + p.amuEmp;
        irpp += p.irpp;
      }
      out.push({
        label: `${MOIS_COURTS[d.getMonth()]} ${String(a).slice(2)}`,
        TVA:   Math.round(tva),
        CNSS:  Math.round(cnss),
        IRPP:  Math.round(irpp),
        total: Math.round(tva + cnss + irpp),
      });
    }
    return out;
  }, [donneesMensuelles, employes, tauxHistorique, annee, mois]);

  // ── Alertes internes dashboard ───────────────────────────────────────────
  const alertesDash = useMemo(() => {
    const a: { type: "danger" | "warning" | "info"; msg: string }[] = [];
    if (kpis.tresorerie < 0)
      a.push({ type: "danger", msg: `Trésorerie négative : ${formatSolde(kpis.tresorerie)}` });
    if (kpis.montantImpaye > 0)
      a.push({
        type: "warning",
        msg: `${kpis.facturesImpayees} facture${kpis.facturesImpayees > 1 ? "s" : ""} impayée${kpis.facturesImpayees > 1 ? "s" : ""} — ${formatMontant(kpis.montantImpaye)} en attente`,
      });
    const now = new Date();
    if (
      now.getDate() >= 10 && now.getDate() <= 15
      && now.getFullYear() === annee
      && now.getMonth() + 1 === mois
    )
      a.push({
        type: "info",
        msg: `Déclaration TVA à déposer avant le 15/${String(mois).padStart(2, "0")}/${annee}`,
      });
    return a;
  }, [kpis, annee, mois]);

  // ── Répartition par activité (vue consolidée uniquement) ──────────────────
  const showRepartition = !activiteFiltre && activites.length >= 2;
  // Résultat du mois par activité (écritures validées) : produits et charges
  // sans activité répartis au prorata du CA, employés partagés selon leurs parts
  const resultatActivites = useMemo(() => {
    if (!showRepartition || !moisCourant) return null;
    return resultatParActivite(moisCourant.ecritures || [], activites.map((a) => a.id), employes);
  }, [showRepartition, moisCourant, activites, employes]);
  const repartition = useMemo(() => {
    if (!resultatActivites) return [];
    return resultatActivites.lignes
      .map((l) => {
        const a = activites.find((x) => x.id === l.activiteId)!;
        return { ...l, id: a.id, nom: a.nom, couleur: a.couleur };
      })
      .filter((r) => r.ca !== 0 || r.charges !== 0 || r.produits !== 0)
      .sort((x, y) => y.ca - x.ca);
  }, [resultatActivites, activites]);

  const totalRepartitionCA = useMemo(
    () => repartition.reduce((s, r) => s + r.ca, 0),
    [repartition],
  );

  return (
    <div className="space-y-5">

      {/* ── Sélecteur unité ────────────────────────────────────────────────── */}
      <div className="flex items-center justify-end gap-3">
        <Label htmlFor="unit-select" className="text-xs text-muted-foreground">
          {t("dashboard.unit")} :
        </Label>
        <Select value={unit} onValueChange={(v) => setUnitPersist(v as UnitMode)}>
          <SelectTrigger id="unit-select" className="h-8 w-48 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="F">{t("dashboard.unit_franc")}</SelectItem>
            <SelectItem value="kF">{t("dashboard.unit_thousand")}</SelectItem>
            <SelectItem value="100kF">{t("dashboard.unit_hundred_thousand")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* ── D7 : Alertes actives ───────────────────────────────────────────── */}
      {alertesDash.length > 0 && (
        <div className="space-y-2">
          {alertesDash.map((a, i) => {
            const Icon =
              a.type === "danger" ? AlertCircle
              : a.type === "warning" ? AlertTriangle
              : Info;
            const cls =
              a.type === "danger"
                ? "bg-destructive/10 border-destructive/30 text-destructive"
                : a.type === "warning"
                ? "bg-warning/10 border-warning/30 text-warning"
                : "bg-primary/10 border-primary/30 text-primary";
            return (
              <div
                key={i}
                className={`flex items-center gap-2.5 px-4 py-2.5 rounded-lg border text-sm font-medium ${cls}`}
              >
                <Icon className="size-4 shrink-0" />
                <span>{a.msg}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* ── D1 / D2 / D3 : KPI Cards ─────────────────────────────────────── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">

        {/* D1 : CA Mois avec tendance */}
        <KpiCard
          icon={<TrendingUp className="size-5" />}
          label={t("dashboard.revenue_month")}
          value={fmt(kpis.ca)}
          tendance={kpis.tendanceCA}
          comparaison={kpis.caPrecedent > 0 ? `vs ${fmt(kpis.caPrecedent)} mois préc.` : undefined}
        />

        {/* Masse salariale */}
        <KpiCard
          icon={<Wallet className="size-5" />}
          label={t("dashboard.payroll")}
          value={fmt(kpis.masseSalariale)}
        />

        {/* D3 : Factures impayées avec montant total */}
        <KpiCard
          icon={<FileWarning className="size-5" />}
          label={t("dashboard.unpaid_invoices")}
          value={String(kpis.facturesImpayees)}
          comparaison={kpis.montantImpaye > 0 ? `${fmt(kpis.montantImpaye)} en attente` : undefined}
          pastille={kpis.facturesImpayees > 0 ? "warning" : "muted"}
        />

        {/* D2 : Trésorerie avec sparkline 6 mois */}
        <KpiCardSparkline
          icon={<Banknote className="size-5" />}
          label={activiteFiltre ? `${t("dashboard.treasury")} (toute la société)` : t("dashboard.treasury")}
          value={fmt(kpis.tresorerie)}
          tendance={kpis.tendanceTresorerie}
          tone={kpis.tresorerie >= 0 ? "success" : "destructive"}
          pastille={kpis.tresorerie < 0 ? "destructive" : "muted"}
          sparkData={sparklineTresorerie}
        />
      </div>

      {/* ── Répartition par activité (consolidé, ≥2 activités) ─────────────── */}
      {showRepartition && repartition.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <CardTitle className="text-base">
                Répartition par activité — {MOIS_COURTS[mois - 1]} {annee}
              </CardTitle>
              <span className="text-xs text-muted-foreground">
                CA total : {fmt(totalRepartitionCA)}
              </span>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Barres CA par activité */}
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={repartition}
                  layout="vertical"
                  margin={{ top: 4, right: 16, bottom: 0, left: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 10 }}
                    stroke="hsl(var(--muted-foreground))"
                    tickFormatter={(v) => fmt(Number(v))}
                  />
                  <YAxis
                    type="category"
                    dataKey="nom"
                    tick={{ fontSize: 11 }}
                    stroke="hsl(var(--muted-foreground))"
                    width={96}
                  />
                  <Tooltip
                    cursor={{ fill: "hsl(var(--muted))", opacity: 0.3 }}
                    contentStyle={{
                      background: "hsl(var(--popover))",
                      border: "1px solid hsl(var(--border))",
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    formatter={(v: number) => [fmt(v), "CA"]}
                  />
                  <Bar dataKey="ca" radius={[0, 3, 3, 0]}>
                    {repartition.map((r) => (
                      <Cell key={r.id} fill={r.couleur} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Tableau détaillé */}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground border-b">
                    <th className="text-left font-medium py-1.5 pr-3">Activité</th>
                    <th className="text-right font-medium py-1.5 px-3">CA HT</th>
                    <th className="text-right font-medium py-1.5 px-3">Charges directes</th>
                    <th className="text-right font-medium py-1.5 px-3" title="Effet sur le résultat des produits et charges sans activité, répartis au prorata du CA">Opérations communes</th>
                    <th className="text-right font-medium py-1.5 px-3">Résultat</th>
                    <th className="text-right font-medium py-1.5 pl-3 hidden sm:table-cell">% CA</th>
                  </tr>
                </thead>
                <tbody>
                  {repartition.map((r) => (
                    <tr key={r.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="size-2.5 rounded-full shrink-0" style={{ backgroundColor: r.couleur }} />
                          <span className="truncate">{r.nom}</span>
                        </span>
                      </td>
                      <td className="text-right tabular-nums py-2 px-3">{fmt(r.ca)}</td>
                      <td className="text-right tabular-nums py-2 px-3 text-muted-foreground">{fmt(r.charges - (r.produits - r.ca))}</td>
                      <td className="text-right tabular-nums py-2 px-3 text-muted-foreground">{r.communs > 0 ? fmt(-r.communs) : r.communs < 0 ? `+${fmt(-r.communs)}` : fmt(0)}</td>
                      <td className={`text-right tabular-nums py-2 px-3 font-medium ${r.resultat >= 0 ? "text-success" : "text-destructive"}`}>
                        {fmt(r.resultat)}
                      </td>
                      <td className="text-right tabular-nums py-2 pl-3 text-muted-foreground hidden sm:table-cell">
                        {totalRepartitionCA > 0 ? `${Math.round((r.ca / totalRepartitionCA) * 100)}%` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {resultatActivites && (resultatActivites.communCharges !== 0 || resultatActivites.communProduits !== 0) && (
                <p className="text-xs text-muted-foreground mt-2">
                  Opérations communes : produits et charges sans activité ({fmt(resultatActivites.communProduits)} de produits,
                  {" "}{fmt(resultatActivites.communCharges)} de charges), répartis au prorata du CA ; la colonne montre leur effet sur le résultat.
                  Les autres produits (hors CA) sont déduits des charges directes.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── Trésorerie prévisionnelle ──────────────────────────────────────── */}
      <TresorerieCard
        donneesMensuelles={donneesMensuelles}
        donneesSociete={activiteFiltre ? donneesTreso : undefined}
        employes={employes}
        annee={annee}
        mois={mois}
        taux={taux}
      />

      {/* ── D4 : Graphique CA 12 mois avec moyenne + annotation pic ──────── */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <CardTitle className="text-base">{t("dashboard.revenue_12m")}</CardTitle>
            {moyenneCA > 0 && (
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <span className="w-6 border-t-2 border-dashed border-warning inline-block align-middle" />
                  Moyenne : {fmt(moyenneCA)}
                </span>
                {picCA && picCA.ca > 0 && (
                  <Badge variant="outline" className="text-[10px]">
                    Pic : {picCA.label} — {fmt(picCA.ca)}
                  </Badge>
                )}
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={serieCA} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="gradCA" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%"  stopColor="hsl(var(--primary))" stopOpacity={0.15} />
                  <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10 }}
                stroke="hsl(var(--muted-foreground))"
              />
              <YAxis
                tick={{ fontSize: 10 }}
                stroke="hsl(var(--muted-foreground))"
                tickFormatter={(v) => fmt(Number(v))}
                width={72}
              />
              <Tooltip
                contentStyle={{
                  background: "hsl(var(--popover))",
                  border: "1px solid hsl(var(--border))",
                  borderRadius: 8,
                  fontSize: 12,
                }}
                formatter={(v: number) => [fmt(v), "CA"]}
              />
              {/* Ligne de moyenne */}
              {moyenneCA > 0 && (
                <ReferenceLine
                  y={moyenneCA}
                  stroke="hsl(var(--warning))"
                  strokeDasharray="4 4"
                  label={{
                    value: "Moy.",
                    position: "right",
                    fontSize: 10,
                    fill: "hsl(var(--warning))",
                  }}
                />
              )}
              <Area
                type="monotone"
                dataKey="ca"
                stroke="hsl(var(--primary))"
                strokeWidth={2.5}
                fill="url(#gradCA)"
                dot={{ r: 3, fill: "hsl(var(--primary))" }}
                activeDot={{ r: 5 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      {/* ── D5 : Charges fiscales avec total consolidé dans tooltip ──────── */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{t("dashboard.tax_charges")}</CardTitle>
        </CardHeader>
        <CardContent className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={serieFiscale} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10 }}
                stroke="hsl(var(--muted-foreground))"
              />
              <YAxis
                tick={{ fontSize: 10 }}
                stroke="hsl(var(--muted-foreground))"
                tickFormatter={(v) => fmt(Number(v))}
                width={72}
              />
              {/* Tooltip personnalisé avec total */}
              <Tooltip
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const total = payload.reduce((s, p) => s + (Number(p.value) || 0), 0);
                  return (
                    <div className="bg-popover border border-border rounded-lg p-3 shadow-lg text-xs space-y-1">
                      <p className="font-semibold text-sm mb-1">{label}</p>
                      {payload.map((p) => (
                        <div key={p.name} className="flex justify-between gap-4">
                          <span style={{ color: p.color }}>{p.name}</span>
                          <span className="font-mono">{fmt(Number(p.value))}</span>
                        </div>
                      ))}
                      <div className="border-t border-border pt-1 mt-1 flex justify-between font-bold">
                        <span>Total</span>
                        <span className="font-mono">{fmt(total)}</span>
                      </div>
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="TVA"  fill="hsl(var(--primary))"     radius={[3, 3, 0, 0]} />
              <Bar dataKey="CNSS" fill="hsl(var(--accent))"      radius={[3, 3, 0, 0]} />
              <Bar dataKey="IRPP" fill="hsl(var(--destructive))" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>
    </div>
  );
};

// ── KPI Card avec tendance ────────────────────────────────────────────────────
interface KpiCardProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  tendance?: number | null;
  comparaison?: string;
  pastille?: Tone;
}

const KpiCard = ({ icon, label, value, tendance, comparaison, pastille = "muted" }: KpiCardProps) => {
  const hasTendance = tendance !== null && tendance !== undefined;
  const TendanceIcon = !hasTendance ? Minus : tendance! > 0 ? ArrowUpRight : ArrowDownRight;
  const tendanceCls  = !hasTendance ? "text-muted-foreground"
    : tendance! > 0 ? "text-success" : "text-destructive";

  return (
    <Card className="overflow-hidden">
      <CardContent className="p-4">
        <div className="flex items-start justify-between mb-3">
          <div className={`rounded-lg p-2 ${TONE_BG[pastille]}`}>{icon}</div>
          {hasTendance && (
            <div className={`flex items-center gap-0.5 text-xs font-semibold ${tendanceCls}`}>
              <TendanceIcon className="size-3.5" />
              {Math.abs(tendance!).toFixed(1)}%
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground font-medium mb-0.5 line-clamp-2">{label}</p>
        <p className="text-xl font-bold tabular-nums leading-tight truncate">{value}</p>
        {comparaison && (
          <p className="text-[10px] text-muted-foreground mt-1 truncate">{comparaison}</p>
        )}
      </CardContent>
    </Card>
  );
};

// ── D2 : KPI Card avec sparkline 6 mois ──────────────────────────────────────
interface KpiCardSparklineProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  tendance?: number | null;
  pastille?: Tone;
  tone: Tone;
  sparkData: { v: number }[];
}

const KpiCardSparkline = ({ icon, label, value, tendance, tone, pastille = "muted", sparkData }: KpiCardSparklineProps) => {
  const hasTendance = tendance !== null && tendance !== undefined;
  const TendanceIcon = !hasTendance ? Minus : tendance! > 0 ? ArrowUpRight : ArrowDownRight;
  const tendanceCls  = !hasTendance ? "text-muted-foreground"
    : tendance! > 0 ? "text-success" : "text-destructive";
  const sparkColor =
    tone === "success"     ? "hsl(var(--success))"
    : tone === "destructive" ? "hsl(var(--destructive))"
    : "hsl(var(--primary))";

  return (
    <Card className="overflow-hidden">
      <CardContent className="p-4">
        <div className="flex items-start justify-between mb-3">
          <div className={`rounded-lg p-2 ${TONE_BG[pastille]}`}>{icon}</div>
          {hasTendance && (
            <div className={`flex items-center gap-0.5 text-xs font-semibold ${tendanceCls}`}>
              <TendanceIcon className="size-3.5" />
              {Math.abs(tendance!).toFixed(1)}%
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground font-medium mb-0.5 line-clamp-2">{label}</p>
        <p className="text-xl font-bold tabular-nums leading-tight truncate">{value}</p>
        {/* Sparkline 6 mois — sans axes ni grille */}
        <div className="h-10 mt-2 -mx-1">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={sparkData}>
              <Line
                type="monotone"
                dataKey="v"
                stroke={sparkColor}
                strokeWidth={1.5}
                dot={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
};
