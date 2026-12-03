import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Absence,
  Employe,
  HeuresSup,
  MoisData,
  Prime,
  Sanction,
  CATEGORIES_LABELS,
} from "@/types/ebene";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { Loader2,
  AlertTriangle, Banknote, BookOpen, Calculator, CalendarDays, List, Scale, Settings,
  Plus,
  Trash2,
  Pencil,
  FileText,
  Receipt,
  Clock,
  X,
  Check,
  XCircle,
  KeyRound,
  Users,
  IdCard,
} from "lucide-react";
import { StatCard } from "./StatCard";
import { formatMontant, tauxPourMois } from "@/lib/ebene-utils";
import { EmployeForm } from "./grh/EmployeForm";
import { BulletinPaie } from "./grh/BulletinPaie";
import { calculerPaie } from "@/lib/paie";
import { ContratGenerator } from "./grh/ContratGenerator";
import { AbsencesPanel } from "./grh/AbsencesPanel";
import { HeuresSupPanel } from "./grh/HeuresSupPanel";
import { DisciplinePanel } from "./grh/DisciplinePanel";
import { IndemnitesCalculator } from "./grh/IndemnitesCalculator";
import { SimulateurLegal } from "./grh/SimulateurLegal";
import { StatutValidationBadge } from "./grh/StatutValidationBadge";
import { ImportEmployesExcel } from "./grh/ImportEmployesExcel";
import { FichePersonnel } from "./grh/FichePersonnel";
import { ListePersonnel } from "./grh/ListePersonnel";
import { generateBulletin } from "@/lib/bulletinPDF";
import { useTenant } from "@/hooks/useTenant";
import { BulletinsPaie } from "./BulletinsPaie";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useTauxHistoriqueCourant } from "@/hooks/data/useTauxHistorique";
import { usePeutValider, MESSAGE_QUATRE_YEUX } from "@/hooks/usePeutValider";
import { useIdentification } from "@/hooks/data/useIdentification";

interface Props {
  employes: Employe[];
  data: MoisData;
  annee: number;
  mois: number;
  sanctions: Sanction[];
  isChefGrh: boolean;
  onAddEmploye?: (e: Omit<Employe, "id">) => Promise<boolean>;
  onUpdateEmploye?: (id: number, patch: Partial<Employe>) => Promise<boolean>;
  onRemoveEmploye?: (id: number) => void;
  onValiderEmploye?: (id: number) => void;
  onRejeterEmploye?: (id: number, motif: string) => void;
  onAddPrime?: (employeId: number, p: Omit<Prime, "id">) => void;
  onRemovePrime?: (employeId: number, primeId: number) => void;
  onAddAbsence?: (a: Omit<Absence, "id">) => void;
  onRemoveAbsence?: (id: number) => void;
  onSetHeuresSup?: (employeId: number, hs: HeuresSup) => void;
  onSetRetenue?: (employeId: number, montant: number) => void;
  onAddSanction?: (s: Omit<Sanction, "id">) => void;
  onRemoveSanction?: (id: number) => void;
  onValiderPrime: (employeId: number, primeId: number) => void;
  onRejeterPrime: (employeId: number, primeId: number, motif: string) => void;
  onValiderAbsence: (id: number) => void;
  onRejeterAbsence: (id: number, motif: string) => void;
  onValiderHeuresSup: (employeId: number) => void;
  onRejeterHeuresSup: (employeId: number, motif: string) => void;
  onValiderSanction: (id: number) => void;
  onRejeterSanction: (id: number, motif: string) => void;
  /** Corbeille : employés soft-deletés */
  employesCorbeille?: Employe[];
  onRestoreEmploye?: (id: number) => void;
  onPurgeEmploye?: (id: number) => void;
  /** Toutes les absences (tous mois confondus) — pour visibilité GRH des demandes en attente */
  allAbsences?: Absence[];
}

export const GRH = ({
  employes,
  data,
  annee,
  mois,
  sanctions,
  isChefGrh,
  onAddEmploye,
  onUpdateEmploye,
  onRemoveEmploye,
  onValiderEmploye,
  onRejeterEmploye,
  onAddPrime,
  onRemovePrime,
  onAddAbsence,
  onRemoveAbsence,
  onSetHeuresSup,
  onSetRetenue,
  onAddSanction,
  onRemoveSanction,
  onValiderPrime,
  onRejeterPrime,
  onValiderAbsence,
  onRejeterAbsence,
  onValiderHeuresSup,
  onRejeterHeuresSup,
  onValiderSanction,
  onRejeterSanction,
  employesCorbeille = [],
  onRestoreEmploye,
  onPurgeEmploye,
  allAbsences,
}: Props) => {
  const { t } = useTranslation();
  const peutValider = usePeutValider("grh");
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Employe | null>(null);
  const [bulletin, setBulletin] = useState<Employe | null>(null);
  const [contrat, setContrat] = useState<{ employe: Employe; societeId: string } | null>(null);
  const [fiche, setFiche] = useState<Employe | null>(null);
  const [hsOpen, setHsOpen] = useState<number | null>(null);
  const [primeOpen, setPrimeOpen] = useState<number | null>(null);
  const [primeLib, setPrimeLib] = useState("");
  const [primeMnt, setPrimeMnt] = useState("");
  const { currentSociete, societeConfig } = useTenant();
  useEffect(() => { setContrat(null); }, [currentSociete?.id]);
  const historiqueTaux = useTauxHistoriqueCourant();
  const tauxMois = useMemo(() => tauxPourMois(historiqueTaux, annee, mois), [historiqueTaux, annee, mois]);
  // Absences et sanctions des seuls employés affichés (activité sélectionnée)
  const absencesVisibles = useMemo(() => {
    const ids = new Set(employes.map((e) => e.id));
    return (allAbsences ?? data.absences ?? []).filter((a) => ids.has(a.employeId));
  }, [employes, allAbsences, data.absences]);
  const sanctionsVisibles = useMemo(() => {
    const ids = new Set(employes.map((e) => e.id));
    return sanctions.filter((x) => ids.has(x.employeId));
  }, [employes, sanctions]);
  const { identification } = useIdentification(currentSociete?.id ?? null);
  const societeInfo = currentSociete && societeConfig
    ? { ...societeConfig, nom: currentSociete.nom, cnss_employeur: identification.cnssEmployeur ?? null }
    : null;

  const stats = useMemo(() => {
    let masseBrute = 0;
    let coutTotal = 0;
    let netTotal = 0;
    employes.forEach((e) => {
      // Exclure les employés non validés de la masse salariale
      if (e.statutValidation && e.statutValidation !== "valide") return;
      const c = calculerPaie(e, data, annee, mois, tauxMois);
      masseBrute += c.brut;
      coutTotal += c.coutEmployeur;
      netTotal += c.net;
    });
    return { masseBrute, coutTotal, netTotal };
  }, [employes, data, annee, mois, tauxMois]);

  const submitPrime = (employeId: number) => {
    if (!primeLib.trim()) return alert("Libellé requis");
    const m = parseFloat(primeMnt);
    if (isNaN(m) || m <= 0) return alert("Montant invalide");
    onAddPrime?.(employeId, { libelle: primeLib.trim(), montant: m });
    setPrimeLib("");
    setPrimeMnt("");
    setPrimeOpen(null);
  };

  // Crée (ou récupère) un compte portail employé via la fonction admin-users
  // puis lie son user_id à la fiche.
  const [compteEnCours, setCompteEnCours] = useState<number | null>(null);
  const creerComptePortail = async (e: Employe) => {
    if (compteEnCours !== null) return;
    if (!e.email) {
      toast.error("Renseigne d'abord un email pour cet employé.");
      return;
    }
    if (e.userId) {
      toast.info("Cet employé a déjà un compte portail lié.");
      return;
    }
    setCompteEnCours(e.id);
    try {
      const { data, error } = await supabase.functions.invoke("admin-users", {
        body: {
          action: "create_employe_account",
          email: e.email,
          employe_nom: e.nom,
          societe_id: currentSociete?.id,
        },
      });
      if (error) throw error;
      const payload = data as {
        ok?: boolean;
        user_id?: string;
        email_envoye?: boolean;
        already_existed?: boolean;
        error?: string;
      };
      if (payload?.error) {
        toast.error(payload.error);
        return;
      }
      if (!payload?.user_id) {
        toast.error("Réponse invalide du serveur.");
        return;
      }
      if (!(await onUpdateEmploye?.(e.id, { userId: payload.user_id }))) {
        toast.error(t("grh_form.account_unlinked", { nom: e.nom }), { duration: Infinity });
        return;
      }
      if (payload.already_existed) {
        toast.success(
          `Compte existant trouvé pour ${e.email}. Lié à la fiche.`
        );
      } else if (payload.email_envoye === false) {
        toast.warning(`Compte portail créé pour ${e.nom}, mais l'e-mail d'activation n'est pas parti. L'employé peut utiliser « Mot de passe oublié » avec ${e.email}.`);
      } else {
        toast.success(`Compte portail créé pour ${e.nom} : lien d'activation envoyé à ${e.email}.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur inconnue";
      toast.error(`Échec création compte : ${msg}`);
    } finally {
      setCompteEnCours(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard
          label="Effectif actif"
          value={String(employes.filter((e) => !e.statutValidation || e.statutValidation === "valide").length)}
          hint={employes.filter((e) => e.statutValidation === "en_validation").length > 0
            ? `${employes.filter((e) => e.statutValidation === "en_validation").length} en attente de validation`
            : undefined}
        />
        <StatCard
          label="Masse brute"
          value={formatMontant(stats.masseBrute)}
          hint={`Net : ${formatMontant(stats.netTotal)}`}
        />
        <StatCard
          label="Charges patronales"
          value={formatMontant(stats.coutTotal - stats.masseBrute)}
          hint={`Coût total : ${formatMontant(stats.coutTotal)}`}
        />
        <StatCard
          label="Net à payer"
          value={formatMontant(stats.netTotal)}
          hint={`Taux de charge : ${stats.masseBrute > 0 ? ((stats.coutTotal / stats.masseBrute - 1) * 100).toFixed(1) : "0"}%`}
        />
      </div>

      <Tabs defaultValue="effectif" className="w-full">
        <TabsList className="tabs-scroll justify-start lg:grid lg:grid-cols-8 w-full mb-4 sm:mb-5 h-auto">
          <TabsTrigger value="effectif"><Users className="size-4 shrink-0 mr-1" aria-hidden="true" /> Effectif & paie</TabsTrigger>
          <TabsTrigger value="liste"><List className="size-4 shrink-0 mr-1" aria-hidden="true" /> Liste du personnel</TabsTrigger>
          <TabsTrigger value="bulletins"><Banknote className="size-4 shrink-0 mr-1" aria-hidden="true" /> Bulletins</TabsTrigger>
          <TabsTrigger value="absences"><CalendarDays className="size-4 shrink-0 mr-1" aria-hidden="true" /> Congés & absences</TabsTrigger>
          <TabsTrigger value="discipline"><AlertTriangle className="size-4 shrink-0 mr-1" aria-hidden="true" /> Discipline</TabsTrigger>
          <TabsTrigger value="indemnites"><Calculator className="size-4 shrink-0 mr-1" aria-hidden="true" /> Fin de contrat</TabsTrigger>
          <TabsTrigger value="simulateur"><Scale className="size-4 shrink-0 mr-1" aria-hidden="true" /> Simulateur légal</TabsTrigger>
          <TabsTrigger value="config"><Settings className="size-4 shrink-0 mr-1" aria-hidden="true" /> Référentiel</TabsTrigger>
        </TabsList>

        <TabsContent value="effectif" className="space-y-4">
          {(editing ? onUpdateEmploye : onAddEmploye) && (showForm ? (
            <EmployeForm
              initial={editing || undefined}
              onSubmit={async (d) => {
                if (!(editing ? await onUpdateEmploye?.(editing.id, d) : await onAddEmploye?.(d))) return;
                toast.success(t(editing ? "grh_form.updated" : "grh_form.created"));
                setShowForm(false);
                setEditing(null);
              }}
              onCancel={() => {
                setShowForm(false);
                setEditing(null);
              }}
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              {onAddEmploye && (
                <Button onClick={() => setShowForm(true)} className="gap-1.5">
                <Plus className="size-4" /> Ajouter un employé
              </Button>
              )}
              {onAddEmploye && (
                <ImportEmployesExcel onImport={onAddEmploye} />
              )}
            </div>
          ))}

          {employes.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center space-y-4 border-2 border-dashed border-border rounded-xl">
              <div className="w-16 h-16 rounded-2xl bg-primary/10 flex items-center justify-center">
                <Users className="size-8 text-primary" />
              </div>
              <div>
                <p className="font-semibold text-base">Aucun employé enregistré</p>
                <p className="text-sm text-muted-foreground mt-1">
                  Commencez par ajouter votre premier employé ou importez une liste depuis Excel.
                </p>
              </div>
              {onAddEmploye && (
                <div className="flex gap-2 mt-1">
                  <Button size="sm" onClick={() => setShowForm(true)} className="gap-1.5">
                  <Plus className="size-4" /> Ajouter un employé
                </Button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {employes.map((e) => {
                const c = calculerPaie(e, data, annee, mois, tauxMois);
                const anc = c.anciennete;
                const tx = c.tauxAnc;
                const sv = e.statutValidation;
                const dim = sv && sv !== "valide" ? "opacity-60" : "";
                return (
                  <div key={e.id} className={`list-item border-l-4 border-l-purple ${dim}`}>
                    {/* En ligne seulement sur grand écran : les boutons d'action prennent
                        plus de 500 px et écraseraient les informations sur tablette. */}
                    <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {/* G1 — Avatar initiales coloré */}
                        <div className="w-10 h-10 rounded-xl bg-purple/15 border border-purple/20 flex items-center justify-center shrink-0 text-purple font-bold text-sm select-none">
                          {e.nom.split(" ").map((n) => n[0]).slice(0, 2).join("").toUpperCase()}
                        </div>
                        <div className="min-w-0">
                        <p className="font-bold flex items-center gap-2 flex-wrap text-sm">
                          <span>{e.nom}</span>
                          {e.matricule && <span className="text-xs text-muted-foreground font-normal font-mono">({e.matricule})</span>}
                          {sv && <StatutValidationBadge statut={sv} motifRejet={e.motifRejet} />}
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {e.poste} • Cat. {e.categorie || "—"} Éch. {e.echelon || 1} • {(e.typeContrat || "cdi").toUpperCase()}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Ancienneté : <strong>{anc.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} an{anc >= 2 ? "s" : ""}</strong> (prime {(tx * 100).toFixed(0)}%) • {e.situation === "marie" ? "Marié(e)" : "Célibataire"} • {e.enfants} enf.
                        </p>
                        {sv === "rejete" && e.motifRejet && (
                          <p className="text-xs text-destructive mt-1 italic">
                            Motif du rejet : {e.motifRejet}
                          </p>
                        )}
                        {sv && sv !== "valide" && (
                          <p className="text-xs text-warning mt-1 italic">
                            <AlertTriangle className="size-4 inline-block align-text-bottom mr-1" aria-hidden="true" /> Cet employé n'est pas pris en compte dans la paie tant qu'il n'est pas validé.
                          </p>
                        )}
                        <p className="text-xs mt-1">
                          Brut : <span className="amount text-purple">{formatMontant(c.brut)}</span> • Net : <span className="amount text-success">{formatMontant(c.net)}</span> • Coût : <span className="amount text-warning">{formatMontant(c.coutEmployeur)}</span>
                        </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1 lg:shrink-0">
                        {isChefGrh && sv && sv !== "valide" && onValiderEmploye && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="gap-1 h-8 text-xs"
                            onClick={() => onValiderEmploye?.(e.id)}
                            disabled={!peutValider(e.creePar)}
                            title={peutValider(e.creePar) ? "Valider cet employé" : MESSAGE_QUATRE_YEUX}
                          >
                            <Check className="size-3" /> Valider
                          </Button>
                        )}
                        {isChefGrh && sv !== "rejete" && sv && sv !== "valide" && onRejeterEmploye && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="gap-1 h-8 text-xs"
                            onClick={() => {
                              const motif = window.prompt("Motif du rejet :", "");
                              if (motif && motif.trim()) onRejeterEmploye?.(e.id, motif.trim());
                            }}
                            title="Rejeter cet employé"
                          >
                            <XCircle className="size-3" /> Rejeter
                          </Button>
                        )}
                        <Button size="sm" variant="outline" className="gap-1 h-8 text-xs" onClick={() => setBulletin(e)}>
                          <Receipt className="size-3" /> Bulletin
                        </Button>
                        <Button size="sm" variant="outline" className="gap-1 h-8 text-xs" onClick={() => setFiche(e)} title="Fiche de personnel complète">
                          <IdCard className="size-3" /> Fiche
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1 h-8 text-xs"
                          onClick={() => generateBulletin(e, data, annee, mois, societeInfo, tauxMois)}
                          title="Télécharger le bulletin PDF"
                        >
                          PDF
                        </Button>
                        <Button size="sm" variant="outline" className="gap-1 h-8 text-xs" onClick={() => currentSociete && setContrat({ employe: e, societeId: currentSociete.id })}>
                          <FileText className="size-3" /> Contrat
                        </Button>
                        {onSetHeuresSup && (
                          <Button size="sm" variant="outline" className="gap-1 h-8 text-xs" onClick={() => setHsOpen(hsOpen === e.id ? null : e.id)}>
                          <Clock className="size-3" /> HS
                        </Button>
                        )}
                        {isChefGrh && onUpdateEmploye && (!e.userId || !e.email) && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="gap-1 h-8 text-xs"
                            onClick={() => creerComptePortail(e)}
                            title={
                              e.userId
                                ? "Compte portail déjà lié"
                                : !e.email
                                ? "Renseigne d'abord un email"
                                : "Créer un compte portail self-service"
                            }
                            disabled={compteEnCours !== null || !e.email || !!e.userId}
                          >
                            {compteEnCours === e.id ? <Loader2 className="size-3 animate-spin" /> : <KeyRound className="size-3" />} Portail
                          </Button>
                        )}
                        {isChefGrh && e.userId && (
                          <span
                            className="badge-soft bg-success/15 text-success text-[10px] flex items-center gap-1"
                            title={`Compte portail lié : ${e.userId}`}
                          >
                            <KeyRound className="size-2.5" /> Portail OK
                          </span>
                        )}
                        {onUpdateEmploye && (
                          <Button size="icon" variant="ghost" className="size-8" onClick={() => { setEditing(e); setShowForm(true); }}>
                          <Pencil className="size-4" />
                        </Button>
                        )}
                        {isChefGrh && onRemoveEmploye && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                            onClick={() => { if (confirm(`Supprimer ${e.nom} ?`)) onRemoveEmploye?.(e.id); }}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        )}
                      </div>
                    </div>

                    {onSetHeuresSup && hsOpen === e.id && (
                      <div className="mt-3">
                        <HeuresSupPanel
                          employe={e}
                          data={data}
                          onSave={(hs) => { onSetHeuresSup?.(e.id, hs); setHsOpen(null); }}
                        />
                      </div>
                    )}

                    {/* Statut validation des heures sup du mois */}
                    {(() => {
                      const hsCur = (data.heuresSup || {})[e.id];
                      if (!hsCur) return null;
                      const total =
                        (hsCur.jourSemaine || 0) +
                        (hsCur.jourSup || 0) +
                        (hsCur.dimancheFerie || 0) +
                        (hsCur.nuitSemaine || 0) +
                        (hsCur.nuitDimancheFerie || 0);
                      if (total <= 0) return null;
                      const statut = hsCur.statutValidation || "en_validation";
                      return (
                        <div className={`mt-2 flex items-center justify-between text-xs bg-muted/30 px-2 py-1.5 rounded ${statut === "brouillon" ? "opacity-50" : ""}`}>
                          <div className="flex items-center gap-2">
                            <span className="text-muted-foreground">HS du mois :</span>
                            <StatutValidationBadge statut={statut} motifRejet={hsCur.motifRejet} />
                            {statut === "rejete" && hsCur.motifRejet && (
                              <span className="italic text-destructive">— {hsCur.motifRejet}</span>
                            )}
                          </div>
                          {isChefGrh && (
                            <div className="flex items-center gap-1">
                              {statut !== "valide" && (
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="size-7 text-success hover:text-success hover:bg-success/10"
                                  onClick={() => onValiderHeuresSup(e.id)}
                                  disabled={!peutValider(hsCur.creePar)}
                                  title={peutValider(hsCur.creePar) ? "Valider" : MESSAGE_QUATRE_YEUX}
                                >
                                  <Check className="size-3.5" />
                                </Button>
                              )}
                              {statut !== "rejete" && (
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="size-7 text-warning hover:text-warning hover:bg-warning/10"
                                  onClick={() => {
                                    const motif = window.prompt("Motif du rejet :", "");
                                    if (motif && motif.trim()) onRejeterHeuresSup(e.id, motif.trim());
                                  }}
                                  title="Rejeter"
                                >
                                  <XCircle className="size-3.5" />
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    <div className="mt-3 pt-3 border-t border-border">
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-xs font-bold text-muted-foreground uppercase">
                          Primes du mois ({((data.primes || {})[e.id] || []).length}) • Retenues
                        </p>
                        {primeOpen !== e.id && onAddPrime && (
                          <Button size="sm" variant="outline" className="gap-1 h-7 text-xs" onClick={() => setPrimeOpen(e.id)}>
                            <Plus className="size-3" /> Prime
                          </Button>
                        )}
                      </div>
                      {onAddPrime && primeOpen === e.id && (
                        <div className="flex gap-2 mb-2">
                          <Input placeholder="Libellé" value={primeLib} onChange={(ev) => setPrimeLib(ev.target.value)} className="flex-1 h-9" />
                          <Input type="number" placeholder="Montant" value={primeMnt} onChange={(ev) => setPrimeMnt(ev.target.value)} className="w-28 h-9" />
                          <Button size="sm" aria-label={t("grh_form.add_bonus")} onClick={() => submitPrime(e.id)}><Check className="size-4" aria-hidden="true" /></Button>
                          <Button size="sm" variant="ghost" onClick={() => setPrimeOpen(null)}><X className="size-3.5" /></Button>
                        </div>
                      )}
                      {((data.primes || {})[e.id] || []).map((p) => (
                        <div
                          key={p.id}
                          className={`flex items-center justify-between text-xs bg-muted/50 px-2 py-1 rounded mb-1 ${
                            p.statutValidation === "brouillon" ? "opacity-50" : ""
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="truncate">{p.libelle}</span>
                            <StatutValidationBadge
                              statut={p.statutValidation}
                              motifRejet={p.motifRejet}
                            />
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="amount">{formatMontant(p.montant)}</span>
                            {isChefGrh && p.statutValidation !== "valide" && (
                              <button
                                className="text-success hover:underline disabled:opacity-40 disabled:no-underline"
                                disabled={!peutValider(p.creePar)}
                                title={peutValider(p.creePar) ? "Valider" : MESSAGE_QUATRE_YEUX}
                                onClick={() => onValiderPrime(e.id, p.id)}
                                aria-label={t("grh_form.validate_bonus")}
                              >
                                <Check className="size-4" aria-hidden="true" />
                              </button>
                            )}
                            {isChefGrh && p.statutValidation !== "rejete" && (
                              <button
                                className="text-warning hover:underline"
                                title="Rejeter"
                                onClick={() => {
                                  const motif = window.prompt("Motif du rejet :", "");
                                  if (motif && motif.trim()) onRejeterPrime(e.id, p.id, motif.trim());
                                }}
                              >
                                ⊘
                              </button>
                            )}
                            {onRemovePrime && (
                              <button className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 hover:underline" onClick={() => onRemovePrime?.(e.id, p.id)}>×</button>
                            )}
                          </div>
                          {p.statutValidation === "rejete" && p.motifRejet && (
                            <p className="text-xs italic text-destructive w-full mt-0.5">
                              Motif : {p.motifRejet}
                            </p>
                          )}
                        </div>
                      ))}
                      <div className="mt-2 flex items-center gap-2 text-xs">
                        <span className="text-muted-foreground">Retenues diverses :</span>
                        {onSetRetenue && (
                          <Input
                          type="number"
                          defaultValue={(data.retenues || {})[e.id] || 0}
                          onBlur={(ev) => onSetRetenue?.(e.id, parseFloat(ev.target.value) || 0)}
                          className="w-32 h-7 text-xs"
                        />
                        )}
                        {!onSetRetenue && <span>{formatMontant((data.retenues || {})[e.id] || 0)}</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="liste">
          {currentSociete?.id ? (
            <ListePersonnel employes={employes} societeId={currentSociete.id} absences={absencesVisibles} />
          ) : (
            <p className="text-sm text-muted-foreground">Société non sélectionnée.</p>
          )}
        </TabsContent>

        <TabsContent value="bulletins">
          <BulletinsPaie
            employes={employes}
            annee={annee}
            mois={mois}
            isChefGrh={isChefGrh}
            societeInfo={societeInfo}
          />
        </TabsContent>

        <TabsContent value="absences">
          <AbsencesPanel
            employes={employes}
            absences={absencesVisibles}
            onAdd={onAddAbsence}
            onRemove={onRemoveAbsence}
            isChefGrh={isChefGrh}
            onValider={onValiderAbsence}
            onRejeter={onRejeterAbsence}
          />
        </TabsContent>

        <TabsContent value="discipline">
          <DisciplinePanel
            employes={employes}
            sanctions={sanctionsVisibles}
            onAdd={onAddSanction}
            onRemove={onRemoveSanction}
            isChefGrh={isChefGrh}
            onValider={onValiderSanction}
            onRejeter={onRejeterSanction}
          />
        </TabsContent>

        <TabsContent value="indemnites">
          <IndemnitesCalculator employes={employes} absences={absencesVisibles} />
        </TabsContent>

        <TabsContent value="simulateur">
          <SimulateurLegal />
        </TabsContent>

        <TabsContent value="config" className="space-y-4">
          <div className="card-elevated p-5">
            <h3 className="font-bold mb-3"><BookOpen className="size-4 inline-block align-text-bottom mr-1" aria-hidden="true" /> Catégories professionnelles (Convention collective Togo)</h3>
            <div className="space-y-3 text-sm">
              <div>
                <p className="text-xs font-bold uppercase text-muted-foreground mb-1">Agents d'exécution</p>
                {Object.entries(CATEGORIES_LABELS).filter(([k]) => k.startsWith("E")).map(([k, lbl]) => (
                  <div key={k} className="flex flex-col sm:flex-row sm:justify-between py-1 border-b border-border/50 gap-1">
                    <span className="font-semibold">{k}</span>
                    <span className="text-muted-foreground text-xs sm:text-right sm:max-w-[70%]">{lbl.split(" - ")[1]}</span>
                  </div>
                ))}
              </div>
              <div>
                <p className="text-xs font-bold uppercase text-muted-foreground mb-1 mt-2">Agents de maîtrise et assimilés</p>
                {Object.entries(CATEGORIES_LABELS).filter(([k]) => k.startsWith("M")).map(([k, lbl]) => (
                  <div key={k} className="flex flex-col sm:flex-row sm:justify-between py-1 border-b border-border/50 gap-1">
                    <span className="font-semibold">{k}</span>
                    <span className="text-muted-foreground text-xs sm:text-right sm:max-w-[70%]">{lbl.split(" - ")[1]}</span>
                  </div>
                ))}
              </div>
              <div>
                <p className="text-xs font-bold uppercase text-muted-foreground mb-1 mt-2">Cadres et assimilés</p>
                {Object.entries(CATEGORIES_LABELS).filter(([k]) => k.startsWith("C")).map(([k, lbl]) => (
                  <div key={k} className="flex flex-col sm:flex-row sm:justify-between py-1 border-b border-border/50 gap-1">
                    <span className="font-semibold">{k}</span>
                    <span className="text-muted-foreground text-xs sm:text-right sm:max-w-[70%]">{lbl.split(" - ")[1]}</span>
                  </div>
                ))}
              </div>
              <p className="text-xs italic text-muted-foreground pt-2">
                Source : Annexe I — Convention Collective Interprofessionnelle du Togo (CCIT).
              </p>
            </div>
          </div>

          <div className="card-elevated p-5">
            <h3 className="font-bold mb-3"><Scale className="size-4 inline-block align-text-bottom mr-1" aria-hidden="true" /> Règles de paie appliquées</h3>
            <ul className="text-sm space-y-1.5 text-muted-foreground">
              <li>• <strong>Taux horaire</strong> = (Salaire base + sursalaire) / 173,33 (Art. 32)</li>
              <li>• <strong>Heures sup</strong> : 41-48h +20%, &gt;48h +40%, dim/fériés +65%, nuit +65%, nuit dim/fériés +100%</li>
              <li>• <strong>Prime d'ancienneté</strong> : 2% après 2 ans, +1%/an, plafond 30% (Art. 36)</li>
              <li>• <strong>Primes</strong> : ajoutées manuellement par mois (libellé + montant). Aucune prime n'est appliquée automatiquement.</li>
              <li>• <strong>CNSS</strong> : 4% salarié + 17,5% employeur</li>
              <li>• <strong>AMU</strong> : 5% salarié + 5% employeur</li>
              <li>• <strong>IRPP</strong> : barème progressif togolais avec parts familiales</li>
              <li>• <strong>Congés payés</strong> : 2,5 jours/mois (Art. 44)</li>
              <li>• <strong>Maternité</strong> : 14 semaines (98 jours)</li>
            </ul>
          </div>
        </TabsContent>

      </Tabs>

      {bulletin && (
        <BulletinPaie employe={bulletin} data={data} annee={annee} mois={mois} onClose={() => setBulletin(null)} />
      )}
      {contrat && contrat.societeId === currentSociete?.id && (
        <ContratGenerator {...contrat} onClose={() => setContrat(null)} />
      )}
      {fiche && currentSociete?.id && (
        <FichePersonnel employe={fiche} societeId={currentSociete.id} absences={absencesVisibles} onClose={() => setFiche(null)} />
      )}
    </div>
  );
};
