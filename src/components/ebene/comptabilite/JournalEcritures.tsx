import { useRef, useState } from "react";
import { type EcritureComptable, type StatutEcriture, JOURNAL_LABELS } from "@/types/ebene";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle,
  Check, XCircle, ChevronRight,
  Trash2, Printer, BookOpen, Loader2,
} from "lucide-react";
import { formatMontant } from "@/lib/ebene-utils";
import { printElement } from "@/lib/print";
import { usePeutValider, MESSAGE_QUATRE_YEUX } from "@/hooks/usePeutValider";

interface Props {
  ecritures: EcritureComptable[];
  isChefCompta?: boolean;
  onValider?: (id: number) => Promise<void>;
  onRejeter?: (id: number, motif: string) => Promise<void>;
  onSupprimer?: (id: number) => Promise<void>;
}

type Action = "valider" | "rejeter" | "supprimer";

const STATUT_STYLE: Record<StatutEcriture, string> = {
  brouillon: "bg-muted text-muted-foreground border-muted",
  valide:    "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-200",
  cloture:   "bg-primary/15 text-primary border-primary/20",
};

const STATUT_LABEL: Record<StatutEcriture, string> = {
  brouillon: "Brouillon",
  valide:    "Validé",
  cloture:   "Clôturé",
};

// Couleurs par type de journal
const JOURNAL_COLORS: Record<string, string> = {
  VE: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-200",
  AC: "bg-orange-500/15 text-orange-700 dark:text-orange-400 border-orange-200",
  BQ: "bg-blue-500/15 text-blue-700 dark:text-blue-400 border-blue-200",
  CA: "bg-yellow-500/15 text-yellow-700 dark:text-yellow-400 border-yellow-200",
  OD: "bg-purple-500/15 text-purple-700 dark:text-purple-400 border-purple-200",
  AN: "bg-gray-500/15 text-gray-700 dark:text-gray-400 border-gray-200",
};

export const JournalEcritures = ({
  ecritures, isChefCompta, onValider, onRejeter, onSupprimer,
}: Props) => {
  const peutValider = usePeutValider();
  const [expanded, setExpanded] = useState<number | null>(null);
  const [enCours, setEnCours] = useState(new Map<number, Action>());
  const executer = async (id: number, action: Action, mutation: () => Promise<void>) => {
    if (enCours.has(id)) return;
    setEnCours((precedent) => new Map(precedent).set(id, action));
    try {
      await mutation();
    } finally {
      setEnCours((precedent) => {
        const suivant = new Map(precedent);
        suivant.delete(id);
        return suivant;
      });
    }
  };
  const printRef = useRef<HTMLDivElement>(null);

  // T2 — Empty state illustré
  if (ecritures.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center space-y-4">
        <div className="w-16 h-16 rounded-2xl bg-primary/10 flex items-center justify-center">
          <BookOpen className="size-8 text-primary" />
        </div>
        <div>
          <p className="font-semibold text-base">Aucune écriture ce mois</p>
          <p className="text-sm text-muted-foreground mt-1">
            Utilisez l'onglet <strong>Saisie</strong> pour créer votre première écriture SYSCOHADA.
          </p>
        </div>
      </div>
    );
  }

  const sorted = [...ecritures].sort((a, b) => {
    const dateA = a.date ?? `${a.annee}-${String(a.mois).padStart(2, "0")}-01`;
    const dateB = b.date ?? `${b.annee}-${String(b.mois).padStart(2, "0")}-01`;
    return dateB.localeCompare(dateA);
  });

  const totalMouvements = ecritures
    .filter((e) => e.statut !== "brouillon")
    .reduce((s, e) => s + (Array.isArray(e.lignes) ? e.lignes : []).reduce((a, l) => a + l.debit, 0), 0);
  const brouillons = ecritures.filter((e) => e.statut === "brouillon").length;
  const validees   = ecritures.filter((e) => e.statut === "valide").length;

  return (
    <div className="space-y-3" ref={printRef}>
      {/* En-tête : stats + bouton imprimer */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Badge variant="outline" className="text-xs gap-1.5">
            <span className="w-2 h-2 rounded-full bg-muted-foreground inline-block" />
            {brouillons} brouillon{brouillons > 1 ? "s" : ""}
          </Badge>
          <Badge variant="outline" className="text-xs gap-1.5 text-emerald-700 dark:text-emerald-400 border-emerald-200">
            <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
            {validees} validée{validees > 1 ? "s" : ""}
          </Badge>
          <span className="text-xs text-muted-foreground">
            Total mouvements :{" "}
            <span className="font-mono font-semibold">{formatMontant(totalMouvements)}</span>
          </span>
        </div>
        {/* T7 — Imprimer */}
        <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs no-print" onClick={() => printElement(printRef.current, "Journal des écritures")}>
          <Printer className="size-3.5" /> Imprimer
        </Button>
      </div>

      {/* Liste des écritures */}
      <div className="space-y-1.5">
        {sorted.map((e) => {
          const lignes       = Array.isArray(e.lignes) ? e.lignes : [];
          const totalDebit   = lignes.reduce((s, l) => s + l.debit,  0);
          const totalCredit  = lignes.reduce((s, l) => s + l.credit, 0);
          const equilibree   = Math.abs(totalDebit - totalCredit) < 0.01;
          const isOpen       = expanded === e.id;
          const actionEnCours = enCours.get(e.id);
          const journalCls   = JOURNAL_COLORS[e.journal] ?? "bg-muted text-muted-foreground border-muted";
          const dateAffichee = e.date ?? (e.annee && e.mois
            ? `${e.annee}-${String(e.mois).padStart(2, "0")}-01`
            : "—");

          return (
            <Collapsible
              key={e.id}
              open={isOpen}
              onOpenChange={(open) => setExpanded(open ? e.id : null)}
              className={`border rounded-lg overflow-hidden transition-shadow ${
                e.statut === "brouillon" ? "opacity-70 border-dashed" : "shadow-sm"
              }`}
            >
              {/* En-tête écriture */}
              <div
                className="flex items-center justify-between px-3 py-2.5"
              >
                <CollapsibleTrigger type="button" className="flex flex-1 items-center gap-2.5 min-w-0 rounded text-left focus-visible:ring-2 focus-visible:ring-ring">
                  <ChevronRight className={`size-3.5 text-muted-foreground shrink-0 transition-transform duration-200 ${isOpen ? "rotate-90" : ""}`} />

                  <span className="block min-w-0 space-y-0.5">
                    <span className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-xs font-bold text-primary">{e.numeroPiece}</span>
                      {/* Badge journal coloré */}
                      <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${journalCls}`}>
                        {e.journal} — {JOURNAL_LABELS[e.journal]}
                      </span>
                      {/* Badge statut */}
                      <span className={`text-[10px] px-1.5 py-0.5 rounded-full border font-medium ${STATUT_STYLE[e.statut]}`}>
                        {STATUT_LABEL[e.statut]}
                      </span>
                      {/* Alerte déséquilibre */}
                      {!equilibree && lignes.length > 0 && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-destructive/15 text-destructive border border-destructive/30 font-medium">
                          <AlertTriangle className="size-4 inline-block align-text-bottom mr-1" aria-hidden="true" /> Déséquilibre
                        </span>
                      )}
                    </span>
                    <span className="block text-sm font-medium truncate">{e.libelle}</span>
                    <span className="block text-[11px] text-muted-foreground">
                      {dateAffichee} · {lignes.length} ligne{lignes.length > 1 ? "s" : ""}
                    </span>
                  </span>
                </CollapsibleTrigger>

                <div className="flex items-center gap-2 shrink-0 ml-2">
                  {/* Totaux D/C visibles sur desktop */}
                  <div className="text-right hidden sm:block">
                    <p className="text-xs font-mono font-semibold text-blue-700 dark:text-blue-400">
                      D {formatMontant(totalDebit)}
                    </p>
                    <p className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                      C {formatMontant(totalCredit)}
                    </p>
                  </div>

                  {/* Actions chef compta */}
                  {isChefCompta && e.statut === "brouillon" && (
                    <div className="flex items-center gap-1">
                      {onValider && (
                        <Button size="icon" variant="ghost"
                          className="size-7 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950"
                          onClick={() => executer(e.id, "valider", () => onValider(e.id))}
                          disabled={!!actionEnCours || !peutValider(e.creePar)}
                          title={peutValider(e.creePar) ? "Valider" : MESSAGE_QUATRE_YEUX}>
                          {actionEnCours === "valider"
                            ? <Loader2 className="size-3.5 animate-spin" />
                            : <Check className="size-3.5" />}
                        </Button>
                      )}
                      {onRejeter && (
                        <Button size="icon" variant="ghost"
                          className="size-7 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950"
                          onClick={() => {
                            const motif = window.prompt("Motif du rejet :", "");
                            if (motif?.trim()) void executer(e.id, "rejeter", () => onRejeter(e.id, motif.trim()));
                          }} disabled={!!actionEnCours} title="Rejeter">
                          {actionEnCours === "rejeter"
                            ? <Loader2 className="size-3.5 animate-spin" />
                            : <XCircle className="size-3.5" />}
                        </Button>
                      )}
                      {onSupprimer && (
                        <Button size="icon" variant="ghost"
                          className="size-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                          onClick={() => {
                            if (confirm("Supprimer définitivement cette écriture ?")) void executer(e.id, "supprimer", () => onSupprimer(e.id));
                          }} disabled={!!actionEnCours} title="Supprimer">
                          {actionEnCours === "supprimer"
                            ? <Loader2 className="size-3.5 animate-spin" />
                            : <Trash2 className="size-3.5" />}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* T1/T2 — Détail lignes avec alternance et couleurs débit/crédit */}
              <CollapsibleContent className="overflow-hidden data-[state=open]:animate-collapsible-down data-[state=closed]:animate-collapsible-up">
                <div className="border-t bg-muted/10">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs min-w-[480px]">
                      <thead>
                        <tr className="bg-muted/50 border-b">
                          <th className="text-left px-3 py-2 font-semibold w-20">Compte</th>
                          <th className="text-left px-2 py-2 font-semibold">Intitulé</th>
                          <th className="text-left px-2 py-2 font-semibold hidden sm:table-cell">Tiers</th>
                          <th className="text-right px-3 py-2 font-semibold w-28 text-blue-700 dark:text-blue-400">Débit</th>
                          <th className="text-right px-3 py-2 font-semibold w-28 text-emerald-700 dark:text-emerald-400">Crédit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {/* T1 — Alternance paires/impaires */}
                        {lignes.map((l, i) => (
                          <tr
                            key={l.id}
                            className={`border-b border-border/30 hover:bg-muted/30 transition-colors ${
                              i % 2 === 0 ? "bg-background" : "bg-muted/10"
                            }`}
                          >
                            <td className="px-3 py-1.5 font-mono font-bold text-primary">{l.compte}</td>
                            <td className="px-2 py-1.5 text-muted-foreground">{l.intitule}</td>
                            <td className="px-2 py-1.5 text-muted-foreground hidden sm:table-cell">{l.tiers || "—"}</td>
                            {/* T2 — Débit en bleu */}
                            <td className="px-3 py-1.5 text-right tabular-nums font-mono font-semibold text-blue-700 dark:text-blue-400">
                              {l.debit > 0 ? l.debit.toLocaleString("fr-FR") : ""}
                            </td>
                            {/* T2 — Crédit en vert */}
                            <td className="px-3 py-1.5 text-right tabular-nums font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                              {l.credit > 0 ? l.credit.toLocaleString("fr-FR") : ""}
                            </td>
                          </tr>
                        ))}
                        {/* Totaux */}
                        <tr className="bg-muted/40 font-bold border-t-2 border-border">
                          <td colSpan={3} className="px-3 py-2 text-xs uppercase tracking-wide">Totaux</td>
                          <td className={`px-3 py-2 text-right tabular-nums font-mono ${
                            !equilibree ? "text-destructive" : "text-blue-700 dark:text-blue-400"
                          }`}>
                            {totalDebit.toLocaleString("fr-FR")}
                          </td>
                          <td className={`px-3 py-2 text-right tabular-nums font-mono ${
                            !equilibree ? "text-destructive" : "text-emerald-700 dark:text-emerald-400"
                          }`}>
                            {totalCredit.toLocaleString("fr-FR")}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {e.motifRejet && (
                    <p className="text-xs text-destructive px-3 py-2 italic border-t">
                      Motif de rejet : {e.motifRejet}
                    </p>
                  )}
                </div>
              </CollapsibleContent>
            </Collapsible>
          );
        })}
      </div>
    </div>
  );
};
