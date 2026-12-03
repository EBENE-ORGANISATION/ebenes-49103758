import type { PatchCession } from "@/data/operations.repo";
import type { Resultat } from "@/hooks/useEbeneStoreRemote";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTenant } from "@/hooks/useTenant";
import { pieceImmobilisation, type ReglementImmo } from "@/lib/ecrituresTresorerie";
import {
  EcritureComptable,
  Immobilisation,
  CategorieImmo,
  CATEGORIE_IMMO_LABELS,
  COMPTES_IMMO_DEFAUT,
  MethodeAmortissement,
} from "@/types/ebene";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Plus, Trash2, FileSpreadsheet, Building2, ArrowRightLeft, BookOpen, Loader2 } from "lucide-react";
import { formatMontant, todayISO, dateFr } from "@/lib/ebene-utils";
import { toast } from "sonner";
import { StatCard } from "./StatCard";
import { ActiviteSelect } from "./ActiviteSelect";
import { useActiviteFilter } from "@/hooks/useActiviteFilter";
import { planAmortissement } from "@/lib/amortissements";
import {
  amortissementsAnneeAvecCessions,
  calculerPlusMoinsValue,
  vncADate,
  cumulADate,
  typeResultatCession,
  ecrituresComptablesCession,
  pieceCession,
  type ReglementCession,
} from "@/lib/cessionImmo";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import * as XLSX from "xlsx";
import { enregistrerFichier } from "@/lib/fichiers";
import { useActiviteObligatoire, MESSAGE_ACTIVITE_OBLIGATOIRE } from "@/hooks/useActiviteObligatoire";

interface Props {
  annee: number;
  immobilisations: Immobilisation[];
  /** reglement : contrepartie de l'écriture d'acquisition (Banque, Caisse ou fournisseur d'immobilisations). */
  onAdd?: (i: Omit<Immobilisation, "id">, reglement: ReglementImmo) => Promise<Resultat>;
  onRemove?: (id: number) => void;
  onCeder?: (id: number, patch: PatchCession, pieces: Omit<EcritureComptable, "id">[]) => Promise<boolean>;
  canEdit: boolean;
  /** Génère une écriture SYSCOHADA dans le journal OD (dotations amortissement). */
  onAddEcriture?: (annee: number, mois: number, e: Omit<EcritureComptable, "id">) => Promise<boolean>;
  /** Mois de comptabilisation des dotations (défaut : 12 = décembre). */
  moisDotation?: number;
  /** Numéros des pièces déjà comptabilisées, utilisés pour les dotations et la suppression. */
  piecesExistantes?: Set<string>;
  /** Pièces encore en brouillon : une acquisition non validée bloque la cession. */
  piecesBrouillon?: Set<string>;
  /** L'utilisateur peut valider les écritures : dotations et cessions sont alors passées validées. */
  ecrituresValidees?: boolean;
}

const METHODES: { v: MethodeAmortissement; label: string }[] = [
  { v: "lineaire", label: "Linéaire" },
  { v: "degressif", label: "Dégressif" },
];

export const Immobilisations = ({
  annee,
  immobilisations,
  onAdd,
  onRemove,
  onCeder,
  canEdit,
  onAddEcriture,
  moisDotation = 12,
  piecesExistantes,
  piecesBrouillon,
  ecrituresValidees = false,
}: Props) => {
  const afficherActions = canEdit && !!(onCeder || onRemove);
  const statutEcritures = ecrituresValidees ? ("valide" as const) : ("brouillon" as const);
  const { currentSociete } = useTenant();
  const [showForm, setShowForm] = useState(false);
  const [libelle, setLibelle] = useState("");
  const [categorie, setCategorie] = useState<CategorieImmo>("materiel_bureau");
  const [dateAcq, setDateAcq] = useState(todayISO());
  const [valeur, setValeur] = useState("");
  const [duree, setDuree] = useState("5");
  const [methode, setMethode] = useState<MethodeAmortissement>("lineaire");
  const [reglement, setReglement] = useState<ReglementImmo>("521");
  const { currentActiviteId } = useActiviteFilter();
  const [activiteId, setActiviteId] = useState<string | null>(currentActiviteId);
  useEffect(() => { setActiviteId(currentActiviteId); }, [currentActiviteId]);

  // ─── Cession ─────────────────────────────────────────────────────────────
  const [cessionImmo, setCessionImmo] = useState<Immobilisation | null>(null);
  const [cessionDate, setCessionDate] = useState(todayISO());
  const [cessionValeur, setCessionValeur] = useState("");
  const [cessionReglement, setCessionReglement] = useState<ReglementCession>("521");

  const openCession = (i: Immobilisation) => {
    // Décision du 2026-10-16 : pas de cession tant que l'acquisition n'est pas comptabilisée
    if (i.statut !== "cede" && piecesBrouillon?.has(pieceImmobilisation(i.id))) {
      toast.error(`Validez d'abord l'écriture d'acquisition ${pieceImmobilisation(i.id)} (Comptabilité → Journal) : sinon le compte d'immobilisation serait crédité sans avoir été débité.`);
      return;
    }
    setCessionImmo(i);
    setCessionDate(i.dateCession ?? todayISO());
    setCessionValeur(i.valeurCession?.toString() ?? "");
    setCessionReglement("521");
  };
  const closeCession = () => {
    setCessionImmo(null);
    setCessionDate(todayISO());
    setCessionValeur("");
  };

  const cessionPreview = useMemo(() => {
    if (!cessionImmo) return null;
    const valeur = Number(cessionValeur) || 0;
    const vnc = vncADate(cessionImmo, cessionDate);
    const cumul = cumulADate(cessionImmo, cessionDate);
    const pmv = calculerPlusMoinsValue(cessionImmo, cessionDate, valeur);
    return { valeur, vnc, cumul, pmv, type: typeResultatCession(pmv) };
  }, [cessionImmo, cessionDate, cessionValeur]);

  const [cessionEnCours, setCessionEnCours] = useState(false);
  const confirmerCession = async () => {
    if (!cessionImmo || !onCeder || cessionEnCours) return;
    const valeur = Number(cessionValeur);
    if (!cessionDate) return toast.error("Date de cession requise");
    if (isNaN(valeur) || valeur < 0) return toast.error("Valeur de cession invalide");
    const pmv = calculerPlusMoinsValue(cessionImmo, cessionDate, valeur);
    setCessionEnCours(true);
    try {
      const pieces = ecrituresComptablesCession(cessionImmo, cessionDate, valeur, cessionReglement, statutEcritures);
      if (!(await onCeder(cessionImmo.id, {
        dateCession: cessionDate, valeurCession: valeur, plusMoinsValue: pmv,
      }, pieces))) return;
      toast.success(cessionImmo.statut === "cede" ? "Écritures de cession vérifiées et complétées."
        : pmv === 0 ? "Cession enregistrée — résultat nul"
          : "Cession enregistrée — " + (pmv > 0 ? "plus-value" : "moins-value") + " de " + formatMontant(Math.abs(pmv)));
      closeCession();
    } finally {
      setCessionEnCours(false);
    }
  };

  const lignes = useMemo(
    () => amortissementsAnneeAvecCessions(immobilisations, annee),
    [immobilisations, annee]
  );

  const totals = useMemo(
    () =>
      lignes.reduce(
        (a, l) => ({
          base: a.base + l.immobilisation.valeurOrigine,
          dotation: a.dotation + l.dotation,
          cumul: a.cumul + l.cumul,
          vnc: a.vnc + l.vnc,
        }),
        { base: 0, dotation: 0, cumul: 0, vnc: 0 }
      ),
    [lignes]
  );

  // ─── Génération écritures dotations ────────────────────────────────────────
  const [generatingDotations, setGeneratingDotations] = useState(false);
  // Pièces passées pendant la session : un second clic avant le rafraîchissement
  // des écritures ne les repasse pas (la base refuse aussi les doublons).
  const piecesPassees = useRef(new Set<string>());
  const aDesEcrituresAmortissement = (id: number) => {
    const fin = `-${String(id).padStart(4, "0")}`;
    return [...(piecesExistantes ?? [])].some((p) =>
      (p.startsWith("OD-AMO-") && p.endsWith(fin)) || p === pieceCession(id) || p === `DOT-CES-${id}` || p === `CES-PRIX-${id}`);
  };

  const genererEcrituresDotations = async () => {
    if (!onAddEcriture || generatingDotations) return;
    const piece = (id: number) => `OD-AMO-${annee}-${String(id).padStart(4, "0")}`;
    const immoActives = lignes.filter(
      (l) => l.dotation > 0 && (l.immobilisation.statut ?? "actif") === "actif"
        && !piecesExistantes?.has(piece(l.immobilisation.id)) && !piecesPassees.current.has(piece(l.immobilisation.id))
    );
    if (immoActives.length === 0) {
      toast.warning(`Aucune dotation à comptabiliser pour ${annee} (déjà passées ou aucune immobilisation active).`);
      return;
    }
    setGeneratingDotations(true);
    try {
      const echecs: string[] = [];
      for (const l of immoActives) {
        const i = l.immobilisation;
        const comptes = i.comptesSYSCOHADA ?? COMPTES_IMMO_DEFAUT[i.categorie ?? "materiel_bureau"];
        const compteDotation = comptes?.dotation ?? "6813";
        const compteAmortissement = comptes?.amortissementCumule ?? "2845";
        const numeroPiece = piece(i.id);
        const ok = await onAddEcriture(annee, moisDotation, {
          journal: "OD",
          numeroPiece,
          libelle: `Dotation amortissement ${annee} — ${i.libelle}`,
          lignes: [
            {
              id: 1,
              compte: compteDotation,
              intitule: "Dotations aux amortissements",
              debit: Math.round(l.dotation),
              credit: 0,
            },
            {
              id: 2,
              compte: compteAmortissement,
              intitule: `Amortissements — ${i.libelle}`,
              debit: 0,
              credit: Math.round(l.dotation),
            },
          ],
          statut: statutEcritures,
          activiteId: i.activiteId ?? null,
          date: `${annee}-${String(moisDotation).padStart(2, "0")}-${new Date(annee, moisDotation, 0).getDate()}`,
          annee,
          mois: moisDotation,
        });
        if (ok) piecesPassees.current.add(numeroPiece);
        else echecs.push(numeroPiece);
      }
      if (echecs.length) {
        toast.error("Dotations à relancer : " + echecs.join(", "));
        return;
      }
      toast.success(
        `${immoActives.length} écriture${immoActives.length > 1 ? "s" : ""} de dotation générée${immoActives.length > 1 ? "s" : ""}${statutEcritures === "valide" ? " et validée" + (immoActives.length > 1 ? "s" : "") : " en brouillon (à valider par le chef comptable)"} — Journal OD`
      );
    } finally {
      setGeneratingDotations(false);
    }
  };

  const reset = () => {
    setLibelle(""); setValeur(""); setDuree("5");
    setCategorie("materiel_bureau"); setMethode("lineaire"); setReglement("521");
    setActiviteId(currentActiviteId);
    setDateAcq(todayISO()); setShowForm(false);
  };

  const activiteObligatoire = useActiviteObligatoire();
  const [enCours, setEnCours] = useState(false);
  const submit = async () => {
    if (activiteObligatoire && !activiteId) return toast.error(MESSAGE_ACTIVITE_OBLIGATOIRE);
    if (!libelle.trim()) return toast.error("Libellé requis");
    const v = Number(valeur);
    const d = Number(duree);
    if (!v || v <= 0) return toast.error("Valeur d'origine invalide");
    if (!d || d <= 0) return toast.error("Durée d'amortissement invalide");
    if (enCours) return;
    setEnCours(true);
    try {
      const resultat = await onAdd?.({
        libelle: libelle.trim(),
        categorie,
        dateAcquisition: dateAcq,
        valeurOrigine: v,
        dureeAmortissement: d,
        methode: categorie === "terrain" ? "lineaire" : methode,
        comptesSYSCOHADA: COMPTES_IMMO_DEFAUT[categorie],
        activiteId,
      }, reglement);
      if (resultat !== "ok") return;
      toast.success("Immobilisation ajoutée");
      reset();
    } finally {
      setEnCours(false);
    }
  };

  const exportPlan = () => {
    if (immobilisations.length === 0) {
      return toast.error("Aucune immobilisation à exporter");
    }
    const wb = XLSX.utils.book_new();

    // Feuille 1 : récap année
    const recap: (string | number)[][] = [
      ["Libellé", "Catégorie", "Date acq.", "Méthode", "Durée",
       "Valeur origine", `Dotation ${annee}`, `Cumul ${annee}`, `VNC ${annee}`,
       "Cpte actif", "Cpte amort.", "Cpte dotation"],
    ];
    lignes.forEach((l) => {
      const i = l.immobilisation;
      recap.push([
        i.libelle,
        i.categorie ? CATEGORIE_IMMO_LABELS[i.categorie] : "—",
        i.dateAcquisition,
        i.methode === "lineaire" ? "Linéaire" : "Dégressif",
        i.dureeAmortissement,
        i.valeurOrigine,
        l.dotation,
        l.cumul,
        l.vnc,
        i.comptesSYSCOHADA?.actif || "",
        i.comptesSYSCOHADA?.amortissementCumule || "",
        i.comptesSYSCOHADA?.dotation || "",
      ]);
    });
    recap.push(["", "", "", "", "TOTAUX", totals.base, totals.dotation, totals.cumul, totals.vnc, "", "", ""]);
    const ws1 = XLSX.utils.aoa_to_sheet(recap);
    ws1["!cols"] = [{wch:30},{wch:25},{wch:12},{wch:12},{wch:8},{wch:14},{wch:14},{wch:14},{wch:14},{wch:12},{wch:12},{wch:12}];
    XLSX.utils.book_append_sheet(wb, ws1, `Amort ${annee}`);

    // Feuille 2 : plans détaillés
    const detail: (string | number)[][] = [["Libellé", "Année", "Dotation", "Cumul", "VNC"]];
    immobilisations.forEach((i) => {
      const plan = planAmortissement(i);
      plan.lignes.forEach((l) => {
        detail.push([i.libelle, l.annee, l.dotation, l.cumul, l.vnc]);
      });
      detail.push(["", "", "", "", ""]);
    });
    const ws2 = XLSX.utils.aoa_to_sheet(detail);
    ws2["!cols"] = [{wch:30},{wch:8},{wch:14},{wch:14},{wch:14}];
    XLSX.utils.book_append_sheet(wb, ws2, "Plans détaillés");

    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" });
    const blob = new Blob([buf], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const prefixe = (currentSociete?.nom || "Societe").replace(/[^A-Za-z0-9_-]+/g, "_");
    void enregistrerFichier(`${prefixe}_Immobilisations_${annee}.xlsx`, blob);
    toast.success(`Plan d'amortissement ${annee} exporté`);
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard
          label="Immobilisations"
          value={String(immobilisations.length)}
          icon={<Building2 className="size-5" />}
        />
        <StatCard label="Valeur d'origine" value={formatMontant(totals.base)} />
        <StatCard label={`Dotation ${annee}`} value={formatMontant(totals.dotation)} />
        <StatCard label={`VNC fin ${annee}`} value={formatMontant(totals.vnc)} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {canEdit && onAdd && (
          <Button onClick={() => setShowForm((v) => !v)} size="sm" className="gap-1.5">
            <Plus className="size-4" /> {showForm ? "Annuler" : "Nouvelle immobilisation"}
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={exportPlan} className="gap-1.5">
          <FileSpreadsheet className="size-4" />
          Exporter le plan {annee}
        </Button>
        {/* Bouton génération écritures dotations */}
        {onAddEcriture && totals.dotation > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void genererEcrituresDotations()}
            disabled={generatingDotations}
            className="gap-1.5 border-warning/40 text-warning hover:bg-warning/10"
          >
            {generatingDotations
              ? <><Loader2 className="size-4 animate-spin" /> Génération…</>
              : <><BookOpen className="size-4" /> Comptabiliser dotations {annee}</>}
          </Button>
        )}
        <span className="text-xs text-muted-foreground">
          Conforme SYSCOHADA Révisé. Inclus dans l'export comptable annuel.
        </span>
      </div>

      {showForm && canEdit && onAdd && (
        <div className="rounded-md border p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 bg-muted/30">
          <div className="sm:col-span-2">
            <Label>Libellé</Label>
            <Input value={libelle} onChange={(e) => setLibelle(e.target.value)} placeholder="Ex: Ordinateur portable Dell" />
          </div>
          <div>
            <Label>Catégorie</Label>
            <Select value={categorie} onValueChange={(v) => setCategorie(v as CategorieImmo)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(CATEGORIE_IMMO_LABELS) as CategorieImmo[]).map((c) => (
                  <SelectItem key={c} value={c}>{CATEGORIE_IMMO_LABELS[c]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Date d'acquisition</Label>
            <Input type="date" value={dateAcq} onChange={(e) => setDateAcq(e.target.value)} />
          </div>
          <div>
            <Label>Valeur d'origine (FCFA)</Label>
            <Input type="number" min="0" value={valeur} onChange={(e) => setValeur(e.target.value)} />
          </div>
          <div>
            <Label>Durée (années)</Label>
            <Input type="number" min="1" value={duree} onChange={(e) => setDuree(e.target.value)} />
          </div>
          <div>
            <Label>Méthode</Label>
            <Select
              value={methode}
              onValueChange={(v) => setMethode(v as MethodeAmortissement)}
              disabled={categorie === "terrain"}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {METHODES.map((m) => (
                  <SelectItem key={m.v} value={m.v}>{m.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Acquis par</Label>
            <Select value={reglement} onValueChange={(v) => setReglement(v as ReglementImmo)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="521">Banque (521)</SelectItem>
                <SelectItem value="571">Caisse (571)</SelectItem>
                <SelectItem value="481">À payer au fournisseur (481)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <ActiviteSelect value={activiteId} onChange={setActiviteId} allowNone={false} />
          <div className="sm:col-span-3 flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={reset}>Annuler</Button>
            <Button size="sm" onClick={submit} disabled={enCours}>{enCours && <Loader2 className="size-4 animate-spin" />} Enregistrer</Button>
          </div>
        </div>
      )}

      <div className="rounded-md border overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Libellé</TableHead>
              <TableHead>Catégorie</TableHead>
              <TableHead>Statut</TableHead>
              <TableHead>Acquisition</TableHead>
              <TableHead>Méthode</TableHead>
              <TableHead className="text-right">Valeur origine</TableHead>
              <TableHead className="text-right">Dotation {annee}</TableHead>
              <TableHead className="text-right">Cumul {annee}</TableHead>
              <TableHead className="text-right">VNC {annee}</TableHead>
              <TableHead className="text-center w-20 text-xs text-muted-foreground">Écriture OD</TableHead>
              {afficherActions && <TableHead className="w-12"></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {lignes.length === 0 && (
              <TableRow>
                <TableCell colSpan={afficherActions ? 11 : 10} className="text-center text-muted-foreground py-8">
                  Aucune immobilisation enregistrée.
                </TableCell>
              </TableRow>
            )}
            {lignes.map((l) => {
              const i = l.immobilisation;
              const statut = i.statut ?? "actif";
              const statutBadge =
                statut === "cede"
                  ? "bg-info/15 text-info"
                  : statut === "rebut"
                  ? "bg-destructive/15 text-destructive"
                  : "bg-success/15 text-success";
              const statutLabel =
                statut === "cede" ? "Cédé" : statut === "rebut" ? "Mis au rebut" : "Actif";
              const dim = statut !== "actif" ? "opacity-60" : "";
              return (
                <TableRow key={i.id} className={dim}>
                  <TableCell className="font-medium">{i.libelle}</TableCell>
                  <TableCell className="text-xs">
                    {i.categorie ? CATEGORIE_IMMO_LABELS[i.categorie] : "—"}
                  </TableCell>
                  <TableCell className="text-xs">
                    <span className={`badge-soft ${statutBadge}`}>{statutLabel}</span>
                    {statut === "cede" && i.dateCession && (
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        Le {dateFr(i.dateCession)}
                        {typeof i.plusMoinsValue === "number" && (
                          <span
                            className={
                              i.plusMoinsValue > 0
                                ? "ml-1 text-success"
                                : i.plusMoinsValue < 0
                                ? "ml-1 text-destructive"
                                : "ml-1"
                            }
                          >
                            ({i.plusMoinsValue > 0 ? "+" : ""}
                            {formatMontant(i.plusMoinsValue)})
                          </span>
                        )}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">{dateFr(i.dateAcquisition)}</TableCell>
                  <TableCell className="text-xs">
                    {i.methode === "lineaire" ? "Linéaire" : "Dégressif"} · {i.dureeAmortissement} ans
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatMontant(i.valeurOrigine)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMontant(l.dotation)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMontant(l.cumul)}</TableCell>
                  <TableCell className="text-right tabular-nums font-semibold">{formatMontant(l.vnc)}</TableCell>
                  <TableCell className="text-center">
                    {l.dotation > 0 && (i.statut ?? "actif") === "actif" ? (
                      <span className="text-xs text-muted-foreground font-mono">
                        {i.comptesSYSCOHADA?.dotation ?? "68xx"}→{i.comptesSYSCOHADA?.amortissementCumule ?? "28xx"}
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  {afficherActions && (
                    <TableCell>
                      <div className="flex items-center gap-1">
                        {(statut === "actif" || (statut === "cede" && i.dateCession && i.valeurCession != null)) && onCeder && (
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => openCession(i)}
                            title={statut === "cede" ? "Compléter les écritures de cession" : "Céder cette immobilisation"}
                          >
                            <ArrowRightLeft className="size-4 text-info" />
                          </Button>
                        )}
                        {onRemove && (<Button
                          size="icon"
                          variant="ghost"
                          className="text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                          // Dotations ou cession déjà passées : le bien sort par cession ou mise au rebut
                          disabled={aDesEcrituresAmortissement(i.id)}
                          title={aDesEcrituresAmortissement(i.id)
                            ? "Des dotations ou une cession sont déjà comptabilisées : sortez le bien par une cession, il ne se supprime plus"
                            : "Supprimer (saisie à corriger, rien d'amorti en comptabilité)"}
                          aria-label={`Supprimer ${i.libelle}`}
                          onClick={() => {
                            if (confirm(`Supprimer "${i.libelle}" ? Son écriture d'acquisition est supprimée aussi.`)) {
                              onRemove?.(i.id);
                            }
                          }}
                        >
                          <Trash2 className="size-4" />
                        </Button>)}
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
            {lignes.length > 0 && (
              <TableRow className="bg-muted/40 font-semibold">
                <TableCell colSpan={5}>TOTAUX</TableCell>
                <TableCell className="text-right tabular-nums">{formatMontant(totals.base)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMontant(totals.dotation)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMontant(totals.cumul)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMontant(totals.vnc)}</TableCell>
                <TableCell></TableCell>
                {afficherActions && <TableCell></TableCell>}
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {/* ─── Modale de cession ───────────────────────────────────────────── */}
      <Dialog open={!!cessionImmo} onOpenChange={(v) => { if (!v) closeCession(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowRightLeft className="size-5 text-info" />
              {cessionImmo?.statut === "cede" ? "Compléter les écritures de cession" : "Céder une immobilisation"}
            </DialogTitle>
            {cessionImmo && (
              <DialogDescription>
                {cessionImmo.libelle} — Valeur d'origine {formatMontant(cessionImmo.valeurOrigine)}
              </DialogDescription>
            )}
          </DialogHeader>

          <div className="space-y-3">
            <div>
              <Label>Date de cession</Label>
              <Input type="date" disabled={cessionImmo?.statut === "cede"} value={cessionDate} onChange={(e) => setCessionDate(e.target.value)} />
            </div>
            <div>
              <Label>Mode de règlement</Label>
              <Select value={cessionReglement} onValueChange={(v) => setCessionReglement(v as ReglementCession)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="521">Encaissé en banque (521)</SelectItem>
                  <SelectItem value="571">Encaissé en caisse (571)</SelectItem>
                  <SelectItem value="485">À recevoir (créance 485)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Valeur de cession (FCFA)</Label>
              <Input
                type="number"
                min="0"
                disabled={cessionImmo?.statut === "cede"}
                value={cessionValeur}
                onChange={(e) => setCessionValeur(e.target.value)}
                placeholder="0"
              />
            </div>

            {cessionPreview && (
              <div className="rounded-md border bg-muted/30 p-3 space-y-1.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Cumul amort. à la date</span>
                  <span className="tabular-nums">{formatMontant(cessionPreview.cumul)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Valeur nette comptable (VNC)</span>
                  <span className="tabular-nums font-semibold">{formatMontant(cessionPreview.vnc)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Prix de cession</span>
                  <span className="tabular-nums">{formatMontant(cessionPreview.valeur)}</span>
                </div>
                <div className="border-t border-border pt-1.5 flex justify-between items-center">
                  <span className="font-semibold">
                    {cessionPreview.type === "plus_value"
                      ? "Plus-value (822 − 812)"
                      : cessionPreview.type === "moins_value"
                      ? "Moins-value (822 − 812)"
                      : "Résultat"}
                  </span>
                  <span
                    className={`tabular-nums font-bold ${
                      cessionPreview.type === "plus_value"
                        ? "text-success"
                        : cessionPreview.type === "moins_value"
                        ? "text-destructive"
                        : ""
                    }`}
                  >
                    {cessionPreview.pmv > 0 ? "+" : ""}
                    {formatMontant(cessionPreview.pmv)}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground pt-1">
                  Écritures générées {statutEcritures === "valide" ? "validées" : "en brouillon"} : dotation jusqu'à la cession,
                  sortie de l'actif (812 / {cessionImmo?.comptesSYSCOHADA?.actif || "2xx"}), prix ({cessionReglement} / 822).
                </p>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={closeCession}>Annuler</Button>
            <Button onClick={confirmerCession} disabled={cessionEnCours || !cessionDate}>
              {cessionEnCours && <Loader2 className="size-4 animate-spin" />} {cessionImmo?.statut === "cede" ? "Compléter les écritures" : "Confirmer la cession"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
