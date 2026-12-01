import { useEffect, useMemo, useState } from "react";
import { ActiviteType, Article, DonneesMensuelles, Facture, MoisData, StatutValidation } from "@/types/ebene";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Trash2, X, Check, RefreshCw, Eye, Printer, XCircle, Camera, AlertTriangle, Pencil, Wallet, Landmark, Ban } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { formatMontant, todayISO, dateFr, periodeDeDate } from "@/lib/ebene-utils";
import { useExercices } from "@/hooks/data/useExercices";
import { useApercuNumero } from "@/hooks/data/useApercuNumero";
import { DevisSection } from "./DevisSection";
import type { Devis } from "@/types/ebene";
import { OCRFacture, type OCRDraft } from "./OCRFacture";
import { detectAnomalies, type Anomalie } from "@/lib/anomalies";
import { useTenant } from "@/hooks/useTenant";
import { useActiviteFilter } from "@/hooks/useActiviteFilter";
import { ActiviteSelect } from "./ActiviteSelect";
import { usePeutValider, MESSAGE_QUATRE_YEUX } from "@/hooks/usePeutValider";
import { useActiviteObligatoire, MESSAGE_ACTIVITE_OBLIGATOIRE } from "@/hooks/useActiviteObligatoire";
import { LignesVente } from "./LignesVente";
import { LIGNE_VIDE, lignesEnregistrees, lignesEnSaisie, type LigneSaisie } from "@/lib/lignesVente";
import {
  genererNumeroFacture,
  reserverNumero,
} from "@/lib/numerotation";

interface Props {
  annee: number;
  donneesMensuelles: DonneesMensuelles;
  data: MoisData;
  onAdd?: (f: Omit<Facture, "id">) => number;
  onRemove?: (id: number) => void;
  /** Articles du stock : une ligne peut vendre un article (sortie à la validation). */
  articles?: Article[];
  /** Annule une facture validée ou payée (contre-passation de ses écritures). */
  onAnnuler?: (id: number) => Promise<"ok" | "echec">;
  /** `compte` : 571 Caisse ou 521 Banque — compte d'encaissement du règlement. */
  onMarquerPayee?: (id: number, compte: "521" | "571") => Promise<"ok" | "echec">;
  onConvertir?: (id: number, num: string) => Promise<"ok" | "echec">;
  onPreview: (f: Facture) => void;
  /** Si true, affiche les boutons Valider / Rejeter (chef compta). */
  isChefCompta?: boolean;
  onValider?: (id: number) => Promise<"ok" | "echec">;
  onRejeter?: (id: number, motif: string) => void;
  /** Mise à jour partielle d'une facture non encore validée. */
  onUpdateFacture?: (id: number, patch: Partial<Facture>) => void;
  // Devis (optionnels)
  onAddDevis?: (d: Omit<Devis, "id">) => number;
  onRemoveDevis?: (id: number) => void;
  onConvertirDevis?: (id: number, numeroFacture: string) => Promise<number | null>;
  onUpdateDevis?: (id: number, patch: Partial<Devis>) => void;
}

const STATUT_VALIDATION_BADGES: Record<StatutValidation, { cls: string; label: string }> = {
  brouillon: { cls: "bg-muted text-muted-foreground", label: "Brouillon" },
  en_validation: { cls: "bg-warning/15 text-warning", label: "En validation" },
  valide: { cls: "bg-success/15 text-success", label: "Validé" },
  rejete: { cls: "bg-destructive/15 text-destructive", label: "Rejeté" },
};

/**
 * Fallback (sans config société) : ancien algorithme basé sur le scan des
 * numéros existants. Garde un comportement raisonnable hors-ligne.
 */
/**
 * Proforma : simple offre, hors de la suite des factures (une facture ne doit
 * pas laisser de numéro inutilisé). Numérotée à part, PRO-AAAA-001, PRO-AAAA-002…
 */
const prochainNumeroProforma = (annee: number, donneesMensuelles: DonneesMensuelles) => {
  const prefixe = `PRO-${annee}-`;
  let max = 0;
  Object.values(donneesMensuelles).forEach((m) => {
    (m.factures || []).forEach((f) => {
      if (!f.numero.startsWith(prefixe)) return;
      const n = parseInt(f.numero.slice(prefixe.length), 10);
      if (!isNaN(n)) max = Math.max(max, n);
    });
  });
  return `${prefixe}${String(max + 1).padStart(3, "0")}`;
};

const prochainNumeroFallback = (
  estProforma: boolean,
  annee: number,
  donneesMensuelles: DonneesMensuelles
) => {
  const prefix = estProforma ? "PRO" : "F";
  let max = 0;
  Object.values(donneesMensuelles).forEach((m) => {
    (m.factures || []).forEach((f) => {
      const parts = f.numero.split("-");
      const n = parseInt(parts[parts.length - 1], 10);
      if (!isNaN(n)) max = Math.max(max, n);
    });
  });
  return `${prefix}-${annee}-${String(max + 1).padStart(3, "0")}`;
};

export const Factures = ({
  annee,
  donneesMensuelles,
  data,
  onAdd,
  onRemove,
  articles = [],
  onAnnuler,
  onMarquerPayee,
  onConvertir,
  onPreview,
  isChefCompta,
  onValider,
  onRejeter,
  onUpdateFacture,
  onAddDevis,
  onRemoveDevis,
  onConvertirDevis,
  onUpdateDevis,
}: Props) => {
  const peutValider = usePeutValider("factures");
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [client, setClient] = useState("");
  const [date, setDate] = useState(todayISO());
  const [reduction, setReduction] = useState("0");
  // Taxe de séjour : facultative, hors TVA
  const [taxeSejour, setTaxeSejour] = useState("0");
  const [avecTva, setAvecTva] = useState(true);
  const [proforma, setProforma] = useState(false);
  const [activite, setActivite] = useState<ActiviteType>("service");
  const { currentActiviteId } = useActiviteFilter();
  const [activiteId, setActiviteId] = useState<string | null>(currentActiviteId);
  useEffect(() => { setActiviteId(currentActiviteId); }, [currentActiviteId]);
  const [lignes, setLignes] = useState<LigneSaisie[]>([{ ...LIGNE_VIDE }]);
  const [ocrOpen, setOcrOpen] = useState(false);
  const [numero, setNumero] = useState("");
  const [numeroEdited, setNumeroEdited] = useState(false);
  const [paiementFacture, setPaiementFacture] = useState<Facture | null>(null);
  const [actionEnCours, setActionEnCours] = useState(false);

  const executerAction = async (action: () => Promise<"ok" | "echec">) => {
    if (actionEnCours) return;
    setActionEnCours(true);
    try {
      return await action();
    } finally {
      setActionEnCours(false);
    }
  };

  const { currentSociete, societeConfig, refresh: refreshTenant } = useTenant();
  const { estClos } = useExercices(currentSociete?.id ?? null);
  // Année de la pièce (sa date), pour son numéro et le verrou de clôture
  const [anneePiece] = periodeDeDate(date, annee, 1);
  const { apercu: apercuServeur, rafraichir: rafraichirNumero } = useApercuNumero("facture", anneePiece);

  // Numéro auto-généré selon la config de la société (aperçu)
  const numeroAuto = useMemo(() => {
    if (proforma) return prochainNumeroProforma(anneePiece, donneesMensuelles);
    if (apercuServeur) return apercuServeur;
    if (societeConfig) return genererNumeroFacture(societeConfig, anneePiece);
    return prochainNumeroFallback(proforma, anneePiece, donneesMensuelles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [societeConfig?.format_facture, societeConfig?.compteur_facture, anneePiece, proforma, donneesMensuelles, apercuServeur]);

  // Pré-remplit le numéro à l'ouverture du formulaire (création) tant que
  // l'utilisateur ne l'a pas modifié manuellement.
  useEffect(() => {
    if (!open || editingId != null) return;
    if (!numeroEdited) setNumero(numeroAuto);
  }, [open, editingId, numeroAuto, numeroEdited]);

  // Anomalies (calculées sur l'année entière, mémorisées)
  const anomaliesMap = useMemo(() => detectAnomalies(donneesMensuelles), [donneesMensuelles]);

  const reset = () => {
    setEditingId(null);
    setClient("");
    setDate(todayISO());
    setReduction("0");
    setTaxeSejour("0");
    setAvecTva(true);
    setProforma(false);
    setActivite("service");
    setActiviteId(currentActiviteId);
    setLignes([{ ...LIGNE_VIDE }]);
    setNumero("");
    setNumeroEdited(false);
  };

  // Pré-remplissage du formulaire à partir d'une extraction OCR
  const applyOCRDraft = (draft: OCRDraft | null) => {
    setOpen(true);
    if (!draft) return; // formulaire vide en cas d'échec
    // Facture de vente : le client est le destinataire, pas l'émetteur
    if (draft.client) setClient(draft.client);
    if (draft.date) setDate(draft.date);
    setAvecTva(!!draft.tva && draft.tva > 0);
    // Les lignes sont saisies hors taxes : un TTC seul est ramené au HT (sinon TVA comptée deux fois)
    const montant = draft.montantHT
      ?? (draft.montantTTC != null ? Math.round(draft.montantTTC - (draft.tva ?? 0)) : null);
    if (montant != null && montant > 0) {
      setLignes([{ description: draft.numero ? `Facture n° ${draft.numero} (importée par photo)` : "Facture importée par photo", montant: String(montant) }]);
    }
  };

  /**
   * Numéro définitif : si l'utilisateur garde le numéro proposé, on le réserve
   * en base (le compteur avance atomiquement) ; sinon on respecte son choix
   * manuel sans avancer la séquence.
   */
  const numeroDefinitif = async (apercu: string, saisi: string, estProforma = false, anneeNumero = anneePiece): Promise<string> => {
    if (saisi && saisi !== apercu) return saisi;
    // Une proforma n'avance pas le compteur des factures
    if (estProforma) return apercu;
    if (!currentSociete?.id || !societeConfig) return apercu;
    const reserve = await reserverNumero(currentSociete.id, "facture", anneeNumero);
    if (!reserve) return apercu;
    void refreshTenant();
    void rafraichirNumero();
    return reserve;
  };

  const activiteObligatoire = useActiviteObligatoire();
  const submit = async () => {
    if (activiteObligatoire && !activiteId) return alert(MESSAGE_ACTIVITE_OBLIGATOIRE);
    if (!client.trim()) return alert("Le nom du client est obligatoire.");
    if (!date) return alert("Date obligatoire.");
    // Avant de réserver un numéro : un exercice clôturé refuserait la facture
    if (estClos(anneePiece)) return alert(`L'exercice ${anneePiece} est clôturé : aucune facture ne peut y être datée (un administrateur peut le rouvrir).`);
    const lignesNet = lignesEnregistrees(lignes);
    if (lignesNet.length === 0) return alert("Au moins une prestation valide.");
    const red = Math.max(0, parseFloat(reduction) || 0);
    const sousTotal = lignesNet.reduce((a, l) => a + l.montant, 0);
    const totalHT = Math.max(0, sousTotal - red);
    // Franc CFA : pas de centimes
    const totalTva = avecTva ? Math.round(totalHT * 0.18) : 0;
    const taxe = Math.max(0, Math.round(parseFloat(taxeSejour) || 0));
    const totalTtc = totalHT + totalTva + taxe;

    if (editingId != null && onUpdateFacture) {
      onUpdateFacture(editingId, {
        client: client.trim(),
        date,
        lignes: lignesNet,
        reduction: red,
        avecTva,
        statut: proforma ? "proforma" : "en_attente",
        totalHT,
        totalTva,
        totalTtc,
        taxeSejour: taxe,
        activite,
        activiteId,
      });
      reset();
      setOpen(false);
      return;
    }

    const numeroFinal = await numeroDefinitif(numeroAuto, numero.trim(), proforma);
    onAdd?.({
      numero: numeroFinal,
      client: client.trim(),
      date,
      lignes: lignesNet,
      reduction: red,
      avecTva,
      statut: proforma ? "proforma" : "en_attente",
      transactionId: null,
      totalHT,
      totalTva,
      totalTtc,
      taxeSejour: taxe,
      activite,
      activiteId,
    });
    reset();
    setOpen(false);
  };

  const startEdit = (f: Facture) => {
    setEditingId(f.id);
    setClient(f.client);
    setDate(f.date);
    setReduction(String(f.reduction || 0));
    setTaxeSejour(String(f.taxeSejour || 0));
    setAvecTva(!!f.avecTva);
    setProforma(f.statut === "proforma");
    setActivite(f.activite || "service");
    setActiviteId(f.activiteId ?? null);
    setLignes(lignesEnSaisie(f.lignes));
    setOpen(true);
  };

  const sorted = useMemo(
    () => [...data.factures].sort((a, b) => (b.date || "").localeCompare(a.date || "")),
    [data.factures]
  );

  return (
    <div className="space-y-5">
      <DevisSection
        annee={annee}
        articles={articles}
        donneesMensuelles={donneesMensuelles}
        data={data}
        onAdd={onAddDevis}
        onRemove={onRemoveDevis}
        onConvertir={onConvertirDevis}
        onUpdate={onUpdateDevis}
      />

      <div className="bg-info/10 border-l-4 border-info rounded-md p-3 text-sm space-y-1">
        <p>Ce que fait l'application :</p>
        <ul className="list-disc pl-4 space-y-0.5 text-xs text-muted-foreground">
          <li>Facture <b>validée</b> : écriture de vente au journal VE (4111 Clients / 70 Ventes / TVA : 4431 pour les ventes, 4438 en attente pour les services)</li>
          <li>Facture <b>payée</b> : encaissement en Banque (521) ou en Caisse (571), qui solde le client ; la TVA des services devient exigible (4432)</li>
          <li>Ces écritures apparaissent dans <b>Comptabilité → Journal</b>, le <b>Grand livre</b>, la <b>Balance</b> et la <b>TVA</b></li>
        </ul>
      </div>

      {(editingId != null ? onUpdateFacture : onAdd) && (!open ? (
        <div className="flex flex-wrap gap-2">
          {onAdd && (
            <Button onClick={() => setOpen(true)} className="gap-1.5">
            <Plus className="size-4" /> Nouvelle Facture / Proforma
          </Button>
          )}
          {onAdd && (
            <Button variant="outline" onClick={() => setOcrOpen(true)} className="gap-1.5">
            <Camera className="size-4" /> Importer par photo
          </Button>
          )}
        </div>
      ) : (
        <div className="bg-muted/40 border-2 border-border rounded-xl p-5 space-y-4">
          <h3 className="font-bold text-lg">
            {editingId != null ? "Modifier la facture" : "Nouvelle Facture"}
          </h3>

          {editingId == null && (
            <div>
              <Label className="text-sm font-medium text-muted-foreground">
                Numéro
              </Label>
              <div className="flex gap-2 mt-1 items-center">
                <Input
                  value={numero}
                  onChange={(e) => { setNumero(e.target.value); setNumeroEdited(true); }}
                  className="font-mono w-56"
                  placeholder={numeroAuto}
                />
                {numeroEdited && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => { setNumero(numeroAuto); setNumeroEdited(false); }}
                    className="gap-1"
                  >
                    <RefreshCw className="size-3.5" /> Auto
                  </Button>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                Aperçu auto : <span className="font-mono">{numeroAuto}</span>
                {societeConfig && (
                  <> &middot; format : <span className="font-mono">{societeConfig.format_facture}</span></>
                )}
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-sm font-medium text-muted-foreground">
                Client *
              </Label>
              <Input value={client} onChange={(e) => setClient(e.target.value)} className="mt-1" />
            </div>
            <div>
              <Label className="text-sm font-medium text-muted-foreground">
                Date *
              </Label>
              <Input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="mt-1"
              />
            </div>
          </div>

          <div>
            <Label className="text-sm font-medium text-muted-foreground mb-1 block">
              Prestations *
            </Label>
            <LignesVente
              lignes={lignes}
              activiteDocument={activiteId}
              onChange={setLignes}
              articles={articles}
              messageStock={(a) => `Stock disponible : ${a.stock} ${a.unite}. La facture ne pourra être validée qu'après une entrée en stock.`}
            />
          </div>

          <ActiviteSelect value={activiteId} onChange={setActiviteId} allowNone={false} label="Compartiment d'activité" />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-sm font-medium text-muted-foreground">
                Type d'activité *
              </Label>
              <Select value={activite} onValueChange={(v) => setActivite(v as ActiviteType)}>
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="service">Prestation de service (patente 0,75 %)</SelectItem>
                  <SelectItem value="commerce">Commerce (patente 0,55 %)</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground mt-1">
                Détermine le taux de patente appliqué lors du règlement.
              </p>
            </div>
            <div>
              <Label className="text-sm font-medium text-muted-foreground">
                Réduction (FCFA)
              </Label>
              <Input
                type="number"
                value={reduction}
                onChange={(e) => setReduction(e.target.value)}
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-sm font-medium text-muted-foreground">
                Taxe de séjour (FCFA, facultative)
              </Label>
              <Input
                type="number"
                min="0"
                value={taxeSejour}
                onChange={(e) => setTaxeSejour(e.target.value)}
                className="mt-1"
              />
              <p className="text-[11px] text-muted-foreground mt-1">
                Hors TVA, ajoutée au total et collectée pour l'État ou la commune (compte 442).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <Checkbox checked={avecTva} onCheckedChange={(v) => setAvecTva(!!v)} />
              <span className="text-sm font-medium">TVA 18%</span>
            </label>
            <label
              className={`flex items-center gap-2 ${editingId != null ? "opacity-60" : "cursor-pointer"}`}
              title={editingId != null ? "Une proforma devient facture avec le bouton « Convertir »" : undefined}
            >
              {/* En modification, la nature ne change pas : sinon une facture garderait un numéro sorti de la suite */}
              <Checkbox checked={proforma} onCheckedChange={(v) => setProforma(!!v)} disabled={editingId != null} />
              <span className="text-sm font-medium">Proforma</span>
            </label>
          </div>

          {/* Totaux en direct, calculés comme à l'enregistrement */}
          {(() => {
            const sousTotal = lignesEnregistrees(lignes).reduce((a, l) => a + l.montant, 0);
            const ht = Math.max(0, sousTotal - Math.max(0, parseFloat(reduction) || 0));
            const tva = avecTva ? Math.round(ht * 0.18) : 0;
            const taxe = Math.max(0, Math.round(parseFloat(taxeSejour) || 0));
            return (
              <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 text-sm tabular-nums border-t pt-3">
                <span className="text-muted-foreground">Total HT <b className="text-foreground">{formatMontant(ht)}</b></span>
                {avecTva && <span className="text-muted-foreground">TVA 18 % <b className="text-foreground">{formatMontant(tva)}</b></span>}
                {taxe > 0 && <span className="text-muted-foreground">Taxe de séjour <b className="text-foreground">{formatMontant(taxe)}</b></span>}
                <span>Total TTC <b>{formatMontant(ht + tva + taxe)}</b></span>
              </div>
            );
          })()}

          <div className="flex gap-2 pt-1">
            <Button onClick={submit} className="bg-success text-success-foreground hover:bg-success/90">
              {editingId != null ? "Enregistrer" : "Créer"}
            </Button>
            <Button variant="outline" onClick={() => { setOpen(false); reset(); }} className="gap-1.5">
              <X className="size-4" /> Annuler
            </Button>
          </div>
        </div>
      ))}

      <div className="space-y-2">
        {sorted.length === 0 ? (
          <p className="text-center text-muted-foreground py-8 italic">
            Aucune facture pour ce mois
          </p>
        ) : (
          sorted.map((f) => {
            const borderClass =
              f.statut === "payee"
                ? "border-l-4 border-l-success"
                : f.statut === "annulee"
                ? "border-l-4 border-l-muted-foreground"
                : f.statut === "proforma"
                ? "border-l-4 border-l-warning"
                : "border-l-4 border-l-info";
            const badge =
              f.statut === "payee"
                ? { cls: "bg-success/15 text-success", label: "Payée" }
                : f.statut === "annulee"
                ? { cls: "bg-muted text-muted-foreground", label: "⊘ Annulée" }
                : f.statut === "proforma"
                ? { cls: "bg-warning/15 text-warning", label: "Proforma" }
                : { cls: "bg-info/15 text-info", label: "En attente" };
            const sv = f.statutValidation;
            const annulee = f.statut === "annulee";
            const dim = sv === "brouillon" || annulee ? "opacity-50" : "";
            // Validée, payée ou annulée : la facture est engagée, on ne la supprime plus
            const engagee = sv === "valide" || f.statut === "payee" || annulee;
            const anomalies: Anomalie[] = anomaliesMap.factures.get(f.id) || [];
            return (
              <div key={f.id} className={`list-item ${borderClass} ${dim}`}>
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-bold text-sm font-mono">{f.numero}</p>
                      <span className={`badge-soft ${badge.cls}`}>{badge.label}</span>
                      {anomalies.length > 0 && (
                        <TooltipProvider delayDuration={150}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="badge-soft cursor-help bg-warning/15 text-warning flex items-center gap-1">
                                <AlertTriangle className="size-3" />
                                {anomalies.length > 1 ? `${anomalies.length} anomalies` : "Anomalie"}
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>
                              <ul className="text-xs max-w-xs list-disc pl-4 space-y-0.5">
                                {anomalies.map((a, i) => (
                                  <li key={i}>{a.message}</li>
                                ))}
                              </ul>
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      )}
                      {sv && (
                        sv === "rejete" && f.motifRejet ? (
                          <TooltipProvider delayDuration={150}>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className={`badge-soft cursor-help ${STATUT_VALIDATION_BADGES[sv].cls}`}>
                                  {STATUT_VALIDATION_BADGES[sv].label}
                                </span>
                              </TooltipTrigger>
                              <TooltipContent>
                                <p className="text-xs max-w-xs">Motif : {f.motifRejet}</p>
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        ) : (
                          <span className={`badge-soft ${STATUT_VALIDATION_BADGES[sv].cls}`}>
                            {STATUT_VALIDATION_BADGES[sv].label}
                          </span>
                        )
                      )}
                    </div>
                    <p className="font-semibold mt-0.5 truncate">{f.client}</p>
                    <p className="text-xs text-muted-foreground">
                      {dateFr(f.date)} • {f.lignes.length} ligne{f.lignes.length > 1 ? "s" : ""}
                      {f.avecTva && " • TVA 18%"}
                      {f.activite && ` • ${f.activite === "service" ? "Service" : "Commerce"}`}
                    </p>
                    {sv === "rejete" && f.motifRejet && (
                      <p className="text-xs text-destructive mt-1 italic">
                        Motif du rejet : {f.motifRejet}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <span className="amount text-base text-foreground">
                      {formatMontant(f.totalTtc)}
                    </span>
                    <Button size="icon" variant="ghost" className="size-8" onClick={() => onPreview(f)} title="Aperçu et impression" aria-label={`Aperçu de la facture ${f.numero}`}>
                      <Eye className="size-4" />
                    </Button>
                    {onUpdateFacture && !engagee && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-8"
                        onClick={() => startEdit(f)}
                        title="Modifier (uniquement si non validée)"
                      >
                        <Pencil className="size-4" />
                      </Button>
                    )}
                    {isChefCompta && sv !== "valide" && !annulee && onValider && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-8 text-success hover:text-success hover:bg-success/10"
                        onClick={() => executerAction(() => onValider(f.id))}
                        disabled={actionEnCours || !peutValider(f.creePar)}
                        title={peutValider(f.creePar) ? "Valider" : MESSAGE_QUATRE_YEUX}
                      >
                        <Check className="size-4" />
                      </Button>
                    )}
                    {isChefCompta && sv !== "rejete" && !engagee && onRejeter && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-8 text-warning hover:text-warning hover:bg-warning/10"
                        onClick={() => {
                          const motif = window.prompt("Motif du rejet :", "");
                          if (motif && motif.trim()) onRejeter(f.id, motif.trim());
                        }}
                        title="Rejeter"
                      >
                        <XCircle className="size-4" />
                      </Button>
                    )}
                    {f.statut === "proforma" && onConvertir && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1 text-info border-info/30 hover:bg-info/10"
                        disabled={actionEnCours}
                        onClick={async () => {
                          if (!confirm("Convertir cette proforma en facture définitive, datée d'aujourd'hui ?")) return;
                          await executerAction(async () => {
                            // La facture est émise aujourd'hui : numéro de l'année en cours
                            const anneeEmission = Number(todayISO().slice(0, 4));
                            const apercu = societeConfig
                              ? genererNumeroFacture(societeConfig, anneeEmission)
                              : prochainNumeroFallback(false, anneeEmission, donneesMensuelles);
                            return onConvertir(f.id, await numeroDefinitif(apercu, "", false, anneeEmission));
                          });
                        }}
                      >
                        <RefreshCw className="size-3.5" /> Convertir
                      </Button>
                    )}
                    {onMarquerPayee && f.statut === "en_attente" && (
                      <Button
                        size="sm"
                        className="gap-1 bg-success text-success-foreground hover:bg-success/90"
                        onClick={() => setPaiementFacture(f)}
                        // Encaissement possible seulement après validation par le chef comptable
                        disabled={actionEnCours || (sv !== undefined && sv !== "valide")}
                        title={sv !== undefined && sv !== "valide" ? "La facture doit d'abord être validée par le chef comptable" : undefined}
                      >
                        <Check className="size-3.5" /> Marquer payée
                      </Button>
                    )}
                    {engagee ? (
                      !annulee && onAnnuler && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1 text-destructive border-destructive/30 hover:bg-destructive/10"
                          disabled={actionEnCours}
                          onClick={async () => {
                            if (confirm(
                              `Annuler la facture ${f.numero} ?

Elle restera dans la liste, au statut « annulée ». ` +
                              "Ses écritures seront contre-passées à la date du jour" +
                              (f.statut === "payee" ? " et sa recette retirée de la trésorerie." : "."),
                            )) {
                              await executerAction(() => onAnnuler(f.id));
                            }
                          }}
                          title="Une facture validée ou payée ne se supprime pas : elle s'annule"
                        >
                          <Ban className="size-3.5" /> Annuler
                        </Button>
                      )
                    ) : (
                      (onRemove && (<Button
                        size="icon"
                        variant="ghost"
                        className="size-8 text-destructive hover:bg-destructive/10"
                        onClick={() => {
                          if (confirm("Supprimer cette facture ?")) {
                            onRemove?.(f.id);
                          }
                        }}
                        title="Supprimer (facture non validée)"
                      >
                        <Trash2 className="size-4" />
                      </Button>))
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <OCRFacture open={!!onAdd && ocrOpen} onOpenChange={setOcrOpen} onExtracted={applyOCRDraft} nature="vente" />

      {/* Choix du compte d'encaissement au règlement d'une facture */}
      <Dialog open={!!onMarquerPayee && paiementFacture != null} onOpenChange={(o) => { if (!o && !actionEnCours) setPaiementFacture(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Règlement de la facture {paiementFacture?.numero}</DialogTitle>
            <DialogDescription>
              {paiementFacture && (
                <>
                  {formatMontant(paiementFacture.totalTtc)} reçus
                  de {paiementFacture.client}. Où l'argent a-t-il été encaissé ?
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            {([
              ["571", "Caisse", "Espèces (compte 571)", Wallet],
              ["521", "Banque", "Virement, chèque, mobile money (compte 521)", Landmark],
            ] as const).map(([compte, titre, detail, Icone]) => (
              (onMarquerPayee && (<Button
                key={compte}
                variant="outline"
                className="h-auto flex-col gap-1 py-4"
                disabled={actionEnCours}
                onClick={async () => {
                  if (!paiementFacture) return;
                  const resultat = await executerAction(() => onMarquerPayee(paiementFacture.id, compte));
                  if (resultat === "ok") setPaiementFacture(null);
                }}
              >
                <Icone className="size-5" />
                <span className="font-semibold">{titre}</span>
                <span className="text-xs text-muted-foreground font-normal whitespace-normal text-center">{detail}</span>
              </Button>))
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};
