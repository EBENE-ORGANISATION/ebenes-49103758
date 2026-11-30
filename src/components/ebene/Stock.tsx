import type { Resultat } from "@/hooks/useEbeneStoreRemote";
import { useEffect, useMemo, useState } from "react";
import {
  Article, CategorieArticle, Fournisseur, MoisData, MouvementStock,
  TypeMouvementStock, NatureArticle,
} from "@/types/ebene";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Loader2, ArrowRightLeft, Scale, Plus, Trash2, ArrowDownToLine, ArrowUpFromLine, AlertTriangle, Pencil, X, ClipboardList, Save, Truck, Tag, Package, BookOpen } from "lucide-react";
import { StatCard } from "./StatCard";
import { ActiviteSelect } from "./ActiviteSelect";
import { useActiviteFilter } from "@/hooks/useActiviteFilter";
import { formatMontant, formatSolde, todayISO, dateFr } from "@/lib/ebene-utils";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useActiviteObligatoire, MESSAGE_ACTIVITE_OBLIGATOIRE } from "@/hooks/useActiviteObligatoire";
import { COMPTES_ACHAT_STOCK, type AchatStock, type CompteAchatStock } from "@/lib/achatStock";
import { intituleCompte } from "@/lib/ecrituresTresorerie";
import { Checkbox } from "@/components/ui/checkbox";
import { NATURES_ARTICLE } from "@/lib/variationStock";
import { useTenant } from "@/hooks/useTenant";
import { useActivites } from "@/hooks/data/useActivites";

interface Props {
  data: MoisData;
  annee: number;
  mois: number;
  articles: Article[];
  fournisseurs: Fournisseur[];
  categories: CategorieArticle[];
  onAddArticle?: (a: Omit<Article, "id">) => Promise<boolean>;
  onUpdateArticle?: (id: number, patch: Partial<Article>) => Promise<boolean>;
  onRemoveArticle?: (id: number) => void;
  onAddFournisseur?: (f: Omit<Fournisseur, "id">) => Promise<boolean>;
  onUpdateFournisseur?: (id: number, patch: Partial<Omit<Fournisseur, "id">>) => Promise<boolean>;
  onRemoveFournisseur?: (id: number) => void;
  onAddCategorie?: (nom: string) => void;
  onRemoveCategorie?: (id: number) => void;
  onAddMouvement?: (annee: number, mois: number, m: Omit<MouvementStock, "id">) => Promise<boolean>;
  /** Entrée achetée : mouvement + dépense d'achat (et ses écritures). */
  onAddEntreeAchat?: (annee: number, mois: number, m: Omit<MouvementStock, "id">, achat: AchatStock) => Promise<Resultat>;
  onRemoveMouvement?: (annee: number, mois: number, id: number) => void;
  /** Transfert de stock vers une autre activité. */
  onTransferer?: (annee: number, mois: number, t: { articleId: number; quantite: number; activiteDestination: string; date: string; reference?: string }) => Promise<Resultat>;
  /** Constate la valeur du stock de fin de mois en comptabilité (chef compta). */
  onConstaterStock?: (annee: number, mois: number) => void;
  /** Seuls les chefs (compta ou admin) peuvent supprimer */
  isChefCompta?: boolean;
}

const TYPE_MVT_LABEL: Record<TypeMouvementStock, string> = {
  entree: "Entrée",
  sortie: "Sortie",
  ajustement: "Ajustement / Inventaire",
};

export const Stock = (props: Props) => {
  const {
    data, annee, mois, articles, fournisseurs, categories,
    onAddArticle, onUpdateArticle, onRemoveArticle,
    onAddFournisseur, onUpdateFournisseur, onRemoveFournisseur,
    onAddCategorie, onRemoveCategorie,
    onAddMouvement, onAddEntreeAchat, onRemoveMouvement, onConstaterStock, onTransferer,
    isChefCompta,
  } = props;

  const [showInventaire, setShowInventaire] = useState(false);

  const stats = useMemo(() => {
    const valeur = articles.reduce((a, art) => a + art.stock * art.prixAchat, 0);
    const enAlerte = articles.filter((a) => a.stock <= a.seuilAlerte).length;
    return { nb: articles.length, valeur, enAlerte };
  }, [articles]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <StatCard label="Articles" value={String(stats.nb)} tone="info" />
        <StatCard label="Valeur stock (PMP)" value={formatMontant(stats.valeur)} tone="success" />
        <StatCard label="En alerte (≤ seuil)" value={String(stats.enAlerte)} tone={stats.enAlerte > 0 ? "warning" : "info"} />
      </div>

      {(onAddMouvement || onConstaterStock) && (
        <div className="flex flex-wrap items-center gap-2">
        {onAddMouvement && (<Button onClick={() => setShowInventaire(true)} className="gap-1.5 bg-accent text-accent-foreground hover:bg-accent/90">
          <ClipboardList className="size-4" /> Faire un inventaire
        </Button>)}
        {onConstaterStock && (
          <Button
            variant="outline"
            className="gap-1.5"
            title="Écriture de fin de mois : comptes de stock 31-33 ajustés à la valeur du stock, contre la variation de stock 603x"
            onClick={() => {
              if (confirm(`Constater en comptabilité la valeur du stock au ${new Date(annee, mois, 0).toLocaleDateString("fr-FR")} ? L'écriture du mois est recalculée si elle existe déjà.`)) {
                onConstaterStock(annee, mois);
              }
            }}
          >
            <BookOpen className="size-4" /> Constater le stock au bilan
          </Button>
        )}
        {onAddMouvement && (<span className="text-xs text-muted-foreground">
          Saisissez le stock physique constaté ; les écarts génèrent des ajustements automatiques.
        </span>)}
      </div>
      )}

      <Tabs defaultValue="articles" className="w-full">
        <TabsList className="tabs-scroll justify-start sm:grid sm:grid-cols-4 w-full mb-4 sm:mb-5 h-auto">
          <TabsTrigger value="articles"><Package className="size-4 shrink-0 mr-1" aria-hidden="true" /> Articles</TabsTrigger>
          <TabsTrigger value="mouvements"><ArrowRightLeft className="size-4 shrink-0 mr-1" aria-hidden="true" /> Mouvements</TabsTrigger>
          <TabsTrigger value="fournisseurs"><Truck className="size-4 shrink-0 mr-1" aria-hidden="true" /> Fournisseurs</TabsTrigger>
          <TabsTrigger value="categories"><Tag className="size-4 shrink-0 mr-1" aria-hidden="true" /> Catégories</TabsTrigger>
        </TabsList>

        <TabsContent value="articles">
          <ArticlesPanel
            articles={articles} fournisseurs={fournisseurs} categories={categories}
            onAdd={onAddArticle} onUpdate={onUpdateArticle} onRemove={onRemoveArticle}
            isChefCompta={isChefCompta}
          />
        </TabsContent>

        <TabsContent value="mouvements">
          <MouvementsPanel
            annee={annee} mois={mois}
            mouvements={data.mouvementsStock || []}
            articles={articles}
            fournisseurs={fournisseurs}
            onAdd={onAddMouvement}
            onAddAchat={onAddEntreeAchat}
            onTransferer={onTransferer}
            onRemove={onRemoveMouvement}
            isChefCompta={isChefCompta}
          />
        </TabsContent>

        <TabsContent value="fournisseurs">
          <FournisseursPanel
            fournisseurs={fournisseurs}
            onAdd={onAddFournisseur}
            onUpdate={onUpdateFournisseur}
            onRemove={onRemoveFournisseur}
            isChefCompta={isChefCompta}
          />
        </TabsContent>

        <TabsContent value="categories">
          <CategoriesPanel categories={categories} onAdd={onAddCategorie} onRemove={onRemoveCategorie} isChefCompta={isChefCompta} />
        </TabsContent>
      </Tabs>

      <InventaireModal
        open={!!onAddMouvement && showInventaire}
        onOpenChange={setShowInventaire}
        articles={articles}
        annee={annee}
        mois={mois}
        onAdd={onAddMouvement}
      />
    </div>
  );
};

// ─── Articles ──────────────────────────────────────────────────────────────
const ArticlesPanel = ({
  articles, fournisseurs, categories, onAdd, onUpdate, onRemove, isChefCompta,
}: {
  articles: Article[]; fournisseurs: Fournisseur[]; categories: CategorieArticle[];
  onAdd?: (a: Omit<Article, "id">) => Promise<boolean>; onUpdate?: (id: number, p: Partial<Article>) => Promise<boolean>; onRemove?: (id: number) => void;
  isChefCompta?: boolean;
}) => {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Article | null>(null);
  const { currentActiviteId } = useActiviteFilter();
  const empty: Omit<Article, "id"> = {
    reference: "", designation: "", unite: "pièce",
    prixAchat: 0, prixVente: 0, stock: 0, seuilAlerte: 0, nature: "marchandise",
    categorieId: null, fournisseurId: null, activiteId: currentActiviteId,
  };
  const [form, setForm] = useState<Omit<Article, "id">>(empty);
  const { currentSociete } = useTenant();
  const { activitesActives } = useActivites(currentSociete?.id ?? null);
  const nomActivite = (id?: string | null) => (activitesActives.length >= 2 ? activitesActives.find((x) => x.id === id)?.nom : undefined);

  const startEdit = (a: Article) => {
    const { id: _id, ...rest } = a;
    setForm(rest);
    setEditing(a);
    setOpen(true);
  };

  const activiteObligatoire = useActiviteObligatoire();
  const [enCours, setEnCours] = useState(false);
  const submit = async () => {
    if (activiteObligatoire && !form.activiteId) return toast.error(MESSAGE_ACTIVITE_OBLIGATOIRE);
    if (!form.reference.trim()) return toast.error("Référence obligatoire");
    if (!form.designation.trim()) return toast.error("Désignation obligatoire");
    if (enCours) return;
    setEnCours(true);
    try {
      if (!(editing ? await onUpdate?.(editing.id, form) : await onAdd?.(form))) return;
      setForm(empty);
      setEditing(null);
      setOpen(false);
      toast.success(editing ? "Article modifié" : "Article créé");
    } finally {
      setEnCours(false);
    }
  };

  return (
    <div className="space-y-3">
      {(editing ? onUpdate : onAdd) && (!open ? (
        (onAdd && (<Button onClick={() => { setForm(empty); setEditing(null); setOpen(true); }} className="gap-1.5">
          <Plus className="size-4" /> Nouvel article
        </Button>))
      ) : (
        <div className="bg-muted/40 border-2 border-border rounded-xl p-5 space-y-3">
          <h3 className="font-bold">{editing ? "Modifier" : "Nouvel"} article</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Lab label="Référence *"><Input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></Lab>
            <Lab label="Désignation *" full><Input value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} /></Lab>
            <Lab label="Unité"><Input value={form.unite} onChange={(e) => setForm({ ...form, unite: e.target.value })} /></Lab>
            <Lab label="Catégorie">
              <Select value={form.categorieId ? String(form.categorieId) : "none"} onValueChange={(v) => setForm({ ...form, categorieId: v === "none" ? null : parseInt(v, 10) })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">— Aucune —</SelectItem>
                  {categories.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.nom}</SelectItem>)}
                </SelectContent>
              </Select>
            </Lab>
            <Lab label="Fournisseur principal">
              <Select value={form.fournisseurId ? String(form.fournisseurId) : "none"} onValueChange={(v) => setForm({ ...form, fournisseurId: v === "none" ? null : parseInt(v, 10) })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">— Aucun —</SelectItem>
                  {fournisseurs.map((f) => <SelectItem key={f.id} value={String(f.id)}>{f.nom}</SelectItem>)}
                </SelectContent>
              </Select>
            </Lab>
            <Lab label="Prix achat (PMP)"><Input type="number" value={form.prixAchat} onChange={(e) => setForm({ ...form, prixAchat: parseFloat(e.target.value) || 0 })} /></Lab>
            <Lab label="Prix vente"><Input type="number" value={form.prixVente} onChange={(e) => setForm({ ...form, prixVente: parseFloat(e.target.value) || 0 })} /></Lab>
            <Lab label="Nature (compte de stock)">
              <Select value={form.nature ?? "marchandise"} onValueChange={(v) => setForm({ ...form, nature: v as NatureArticle })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {NATURES_ARTICLE.map((n) => <SelectItem key={n.value} value={n.value}>{n.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </Lab>
            <Lab label="Stock initial"><Input type="number" value={form.stock} onChange={(e) => setForm({ ...form, stock: parseFloat(e.target.value) || 0 })} disabled={!!editing} /></Lab>
            <Lab label="Seuil alerte"><Input type="number" value={form.seuilAlerte} onChange={(e) => setForm({ ...form, seuilAlerte: parseFloat(e.target.value) || 0 })} /></Lab>
            <Lab label="Emplacement"><Input value={form.emplacement || ""} onChange={(e) => setForm({ ...form, emplacement: e.target.value })} /></Lab>
            <ActiviteSelect value={form.activiteId} onChange={(id) => setForm({ ...form, activiteId: id })} allowNone={false} />
          </div>
          <div className="flex gap-2">
            <Button onClick={submit} disabled={enCours} className="bg-success text-success-foreground hover:bg-success/90">{enCours && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}Enregistrer</Button>
            <Button variant="outline" onClick={() => { setOpen(false); setEditing(null); }} className="gap-1.5"><X className="size-4" /> Annuler</Button>
          </div>
        </div>
      ))}

      {articles.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-14 text-center space-y-3 border-2 border-dashed border-border rounded-xl">
          <div className="w-14 h-14 rounded-2xl bg-info/10 flex items-center justify-center">
            <Package className="size-7 text-info" />
          </div>
          <div>
            <p className="font-semibold">Aucun article dans le stock</p>
            <p className="text-sm text-muted-foreground mt-0.5">
              Créez votre premier article pour commencer à gérer votre inventaire.
            </p>
          </div>
          {onAdd && (
            <Button size="sm" onClick={() => { setForm(empty); setEditing(null); setOpen(true); }} className="gap-1.5 mt-1">
            <Plus className="size-4" /> Créer un article
          </Button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {articles.map((a) => {
            const cat = categories.find((c) => c.id === a.categorieId);
            const fo = fournisseurs.find((f) => f.id === a.fournisseurId);
            const enAlerte = a.stock <= a.seuilAlerte;
            return (
              <div key={a.id} className={`list-item ${enAlerte ? "border-l-4 border-l-warning" : ""}`}>
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-bold">{a.designation}</p>
                      <span className="badge-soft bg-muted text-foreground">{a.reference}</span>
                      {nomActivite(a.activiteId) && <span className="badge-soft bg-info/10 text-info">{nomActivite(a.activiteId)}</span>}
                      {enAlerte && (
                        <span className="badge-soft bg-warning/15 text-warning flex items-center gap-1">
                          <AlertTriangle className="size-3" /> Sous seuil
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {cat ? `${cat.nom} • ` : ""}{fo ? `${fo.nom} • ` : ""}Unité : {a.unite}
                      {a.emplacement ? ` • ${a.emplacement}` : ""}
                    </p>
                    <p className="text-xs mt-1">
                      Stock : <strong>{a.stock} {a.unite}</strong> • Seuil : {a.seuilAlerte} • PMP : <span className="amount">{formatMontant(a.prixAchat)}</span> • Vente : <span className="amount">{formatMontant(a.prixVente)}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {onUpdate && (
                      <Button size="icon" variant="ghost" className="size-8" aria-label={`Modifier ${a.designation}`} onClick={() => startEdit(a)}><Pencil className="size-4" /></Button>
                    )}
                    {isChefCompta && onRemove && (
                      <Button size="icon" variant="ghost" className="size-8 text-destructive hover:bg-destructive/10" aria-label={`Supprimer ${a.designation}`} onClick={() => { if (confirm(`Supprimer ${a.designation} ?`)) onRemove?.(a.id); }}><Trash2 className="size-4" /></Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

// ─── Mouvements ────────────────────────────────────────────────────────────
const MouvementsPanel = ({
  annee, mois, mouvements, articles, fournisseurs, onAdd, onAddAchat, onTransferer, onRemove, isChefCompta,
}: {
  annee: number; mois: number; mouvements: MouvementStock[]; articles: Article[];
  fournisseurs: Fournisseur[];
  onAdd?: (annee: number, mois: number, m: Omit<MouvementStock, "id">) => Promise<boolean>;
  onAddAchat?: (annee: number, mois: number, m: Omit<MouvementStock, "id">, achat: AchatStock) => Promise<Resultat>;
  onTransferer?: (annee: number, mois: number, t: { articleId: number; quantite: number; activiteDestination: string; date: string; reference?: string }) => Promise<Resultat>;
  onRemove?: (annee: number, mois: number, id: number) => void;
  isChefCompta?: boolean;
}) => {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(todayISO());
  const [type, setType] = useState<TypeMouvementStock | "transfert">("entree");
  const [activiteDestination, setActiviteDestination] = useState("");
  const { currentSociete } = useTenant();
  const { activitesActives } = useActivites(currentSociete?.id ?? null);
  const [articleId, setArticleId] = useState<string>("");
  const [quantite, setQuantite] = useState("");
  const [pu, setPu] = useState("");
  const [motif, setMotif] = useState("");
  const [reference, setReference] = useState("");
  // Entrée achetée : la dépense d'achat est enregistrée avec le mouvement
  const [comptabiliser, setComptabiliser] = useState(true);
  const [compteAchat, setCompteAchat] = useState<CompteAchatStock>("601");
  const [payeSur, setPayeSur] = useState<"521" | "571">("521");
  const [achatAvecTva, setAchatAvecTva] = useState(true);
  const [fournisseurAchat, setFournisseurAchat] = useState("");

  const [enCours, setEnCours] = useState(false);
  const submit = async () => {
    if (enCours) return;
    setEnCours(true);
    try {
      const aId = parseInt(articleId, 10);
      const q = parseFloat(quantite);
      if (!aId) return toast.error("Article obligatoire");
      if (isNaN(q) || q < 0) return toast.error("Quantité invalide");
      if (type !== "ajustement" && q <= 0) return toast.error("Quantité doit être > 0");
      // Contrôle immédiat (le stock est revérifié en base à l'enregistrement)
      const art = articles.find((a) => a.id === aId);
      if ((type === "sortie" || type === "transfert") && art && q > art.stock) {
        return toast.error(`Stock insuffisant : ${art.stock} ${art.unite} disponible(s).`);
      }
      if (type === "transfert") {
        if (!activiteDestination) return toast.error("Activité de destination obligatoire");
        if (art && activiteDestination === art.activiteId) return toast.error("Choisissez une autre activité que celle de l'article.");
        const resultat = await onTransferer?.(annee, mois, { articleId: aId, quantite: q, activiteDestination, date, reference: reference.trim() || undefined });
        if (!resultat || resultat === "echec") return;
        if (resultat === "ok") {
          const destination = activitesActives.find((a) => a.id === activiteDestination);
          toast.success(destination ? "Transfert vers " + destination.nom + " enregistré." : "Transfert enregistré.");
        }
        setArticleId(""); setQuantite(""); setReference(""); setActiviteDestination("");
        setOpen(false);
        return;
      }
      const mvt: Omit<MouvementStock, "id"> = {
        date, articleId: aId, type, quantite: q,
        prixUnitaire: type === "entree" ? parseFloat(pu) || 0 : undefined,
        motif: motif.trim() || undefined,
        reference: reference.trim() || undefined,
      };
      if (type === "entree" && comptabiliser && onAddAchat) {
        if (!(parseFloat(pu) > 0)) return toast.error("Prix unitaire d'achat obligatoire pour comptabiliser l'achat.");
        const resultat = await onAddAchat(annee, mois, mvt, {
          compte: compteAchat, tresorerie: payeSur, avecTva: achatAvecTva, fournisseur: fournisseurAchat,
        });
        if (resultat === "echec") return;
        if (resultat === "ok") toast.success("Entrée en stock et dépense d’achat enregistrées (dépense à valider par le chef comptable).");
      } else {
        if (!(await onAdd?.(annee, mois, mvt))) return;
        toast.success("Mouvement enregistré");
      }
      setArticleId(""); setQuantite(""); setPu(""); setMotif(""); setReference("");
      setOpen(false);
    } finally {
      setEnCours(false);
    }
  };

  const sorted = [...mouvements].sort((a, b) => (b.date || "").localeCompare(a.date || ""));

  return (
    <div className="space-y-3">
      {onAdd && (!open ? (
        (onAdd && (<Button onClick={() => setOpen(true)} className="gap-1.5"><Plus className="size-4" /> Nouveau mouvement</Button>))
      ) : (
        <div className="bg-muted/40 border-2 border-border rounded-xl p-5 space-y-3">
          <h3 className="font-bold">Nouveau mouvement</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Lab label="Date *"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Lab>
            <Lab label="Type *">
              <Select value={type} onValueChange={(v) => setType(v as TypeMouvementStock | "transfert")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="entree">Entrée (achat)</SelectItem>
                  <SelectItem value="sortie">Sortie (vente / consommation)</SelectItem>
                  <SelectItem value="ajustement">Ajustement / inventaire</SelectItem>
                  {onTransferer && activitesActives.length >= 2 && (
                    <SelectItem value="transfert">Transfert vers une autre activité</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </Lab>
            {type === "transfert" && (
              <Lab label="Activité de destination *">
                <Select value={activiteDestination} onValueChange={setActiviteDestination}>
                  <SelectTrigger><SelectValue placeholder="Choisir..." /></SelectTrigger>
                  <SelectContent>
                    {activitesActives
                      .filter((a) => a.id !== articles.find((x) => x.id === parseInt(articleId, 10))?.activiteId)
                      .map((a) => <SelectItem key={a.id} value={a.id}>{a.nom}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Lab>
            )}
            <Lab label="Article *">
              <Select value={articleId} onValueChange={setArticleId}>
                <SelectTrigger><SelectValue placeholder="Choisir..." /></SelectTrigger>
                <SelectContent>
                  {articles.map((a) => (
                    <SelectItem key={a.id} value={String(a.id)}>
                      {a.designation} ({a.reference}){activitesActives.length >= 2 && a.activiteId ? ` · ${activitesActives.find((x) => x.id === a.activiteId)?.nom ?? ""}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Lab>
            <Lab label={type === "ajustement" ? "Stock final *" : "Quantité *"}>
              <Input type="number" value={quantite} onChange={(e) => setQuantite(e.target.value)} />
            </Lab>
            {type === "entree" && (
              <Lab label="Prix unitaire HT (recalcule PMP)">
                <Input type="number" value={pu} onChange={(e) => setPu(e.target.value)} />
              </Lab>
            )}
            {type === "entree" && onAddAchat && (
              <div className="sm:col-span-3 rounded-lg border border-border bg-background/60 p-3 space-y-3">
                <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                  <Checkbox checked={comptabiliser} onCheckedChange={(v) => setComptabiliser(v === true)} />
                  Enregistrer l'achat en dépense (comptabilité)
                </label>
                {comptabiliser && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Lab label="Compte d'achat">
                      <Select value={compteAchat} onValueChange={(v) => setCompteAchat(v as CompteAchatStock)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {COMPTES_ACHAT_STOCK.map((c) => (
                            <SelectItem key={c} value={c}>{c} — {intituleCompte(c)}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Lab>
                    <Lab label="Payé par">
                      <Select value={payeSur} onValueChange={(v) => setPayeSur(v as "521" | "571")}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="521">Banque (521)</SelectItem>
                          <SelectItem value="571">Caisse (571)</SelectItem>
                        </SelectContent>
                      </Select>
                    </Lab>
                    <Lab label="Fournisseur">
                      <Input
                        list="fournisseurs-achat-stock"
                        value={fournisseurAchat}
                        onChange={(e) => setFournisseurAchat(e.target.value)}
                        placeholder="Fournisseur divers"
                      />
                      <datalist id="fournisseurs-achat-stock">
                        {fournisseurs.map((f) => <option key={f.id} value={f.nom} />)}
                      </datalist>
                    </Lab>
                    <label className="sm:col-span-3 flex items-center gap-2 text-sm cursor-pointer">
                      <Checkbox checked={achatAvecTva} onCheckedChange={(v) => setAchatAvecTva(v === true)} />
                      Facture fournisseur avec TVA (18 % ajoutée au prix HT, déductible)
                      {parseFloat(quantite) > 0 && parseFloat(pu) > 0 && (
                        <span className="text-muted-foreground">
                          — dépense de {formatMontant(Math.round(parseFloat(quantite) * parseFloat(pu) * (achatAvecTva ? 1.18 : 1)))}
                        </span>
                      )}
                    </label>
                  </div>
                )}
              </div>
            )}
            <Lab label="Référence (BL, facture...)"><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Lab>
            <Lab label="Motif" full><Input value={motif} onChange={(e) => setMotif(e.target.value)} /></Lab>
          </div>
          <div className="flex gap-2">
            <Button onClick={submit} disabled={enCours} className="bg-success text-success-foreground hover:bg-success/90">{enCours && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}Enregistrer</Button>
            <Button variant="outline" onClick={() => setOpen(false)} className="gap-1.5"><X className="size-4" /> Annuler</Button>
          </div>
        </div>
      ))}

      {sorted.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-14 text-center space-y-3 border-2 border-dashed border-border rounded-xl">
          <div className="w-14 h-14 rounded-2xl bg-muted flex items-center justify-center">
            <ArrowDownToLine className="size-7 text-muted-foreground" />
          </div>
          <div>
            <p className="font-semibold">Aucun mouvement ce mois</p>
            <p className="text-sm text-muted-foreground mt-0.5">
              Enregistrez les entrées, sorties ou ajustements de stock.
            </p>
          </div>
          {onAdd && (
            <Button size="sm" onClick={() => setOpen(true)} className="gap-1.5 mt-1">
            <Plus className="size-4" /> Nouveau mouvement
          </Button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {sorted.map((m) => {
            const a = articles.find((x) => x.id === m.articleId);
            const isEntry = m.type === "entree";
            const isAdj = m.type === "ajustement";
            return (
              <div key={m.id} className={`list-item flex items-center justify-between gap-2 border-l-4 ${isEntry ? "border-l-success" : isAdj ? "border-l-info" : "border-l-destructive"}`}>
                <div className="min-w-0 flex items-center gap-3">
                  {isEntry ? <ArrowDownToLine className="size-4 text-success shrink-0" /> : isAdj ? <Scale className="size-4 text-info shrink-0" aria-hidden="true" /> : <ArrowUpFromLine className="size-4 text-destructive shrink-0" />}
                  <div className="min-w-0">
                    <p className="font-semibold truncate">{a?.designation || "Article supprimé"} <span className="text-xs text-muted-foreground">({a?.reference || "-"})</span></p>
                    <p className="text-xs text-muted-foreground">
                      {dateFr(m.date)} • {TYPE_MVT_LABEL[m.type]} • Qté : <strong>{m.quantite}</strong>
                      {m.prixUnitaire ? ` • PU : ${formatMontant(m.prixUnitaire)}` : ""}
                      {m.reference ? ` • Réf : ${m.reference}` : ""}
                    </p>
                    {m.motif && <p className="text-xs italic text-muted-foreground">{m.motif}</p>}
                  </div>
                </div>
                {isChefCompta && onRemove && (
                  <Button size="icon" variant="ghost" className="size-8 text-destructive hover:bg-destructive/10" onClick={() => { if (confirm("Supprimer ce mouvement ? (le stock sera ajusté en sens inverse)")) onRemove?.(annee, mois, m.id); }}>
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

// ─── Fournisseurs ──────────────────────────────────────────────────────────
const FournisseursPanel = ({
  fournisseurs, onAdd, onUpdate, onRemove, isChefCompta,
}: {
  fournisseurs: Fournisseur[];
  onAdd?: (f: Omit<Fournisseur, "id">) => Promise<boolean>;
  onUpdate?: (id: number, patch: Partial<Omit<Fournisseur, "id">>) => Promise<boolean>;
  onRemove?: (id: number) => void;
  isChefCompta?: boolean;
}) => {
  const empty: Omit<Fournisseur, "id"> = { nom: "", contact: "", telephone: "", email: "", adresse: "" };
  const [openAdd, setOpenAdd] = useState(false);
  const [form, setForm] = useState(empty);
  /** ID du fournisseur en cours d'édition, null = aucun */
  const [editId, setEditId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState<Omit<Fournisseur, "id">>(empty);

  const [enCours, setEnCours] = useState(false);
  const submitAdd = async () => {
    if (!form.nom.trim()) return toast.error("Nom obligatoire");
    if (enCours) return;
    setEnCours(true);
    try {
      if (!(await onAdd?.(form))) return;
      setForm(empty);
      setOpenAdd(false);
      toast.success("Fournisseur créé");
    } finally {
      setEnCours(false);
    }
  };

  const startEdit = (f: Fournisseur) => {
    setEditId(f.id);
    setEditForm({ nom: f.nom, contact: f.contact ?? "", telephone: f.telephone ?? "", email: f.email ?? "", adresse: f.adresse ?? "" });
    setOpenAdd(false); // ferme le formulaire d'ajout si ouvert
  };

  const submitEdit = async () => {
    if (!editForm.nom.trim()) return toast.error("Nom obligatoire");
    if (editId === null) return;
    if (enCours) return;
    setEnCours(true);
    try {
      if (!(await onUpdate?.(editId, editForm))) return;
      setEditId(null);
      toast.success("Fournisseur mis à jour");
    } finally {
      setEnCours(false);
    }
  };

  const cancelEdit = () => setEditId(null);

  return (
    <div className="space-y-3">
      {/* ── Formulaire d'ajout ─────────────────────────────────────────── */}
      {onAdd && (!openAdd ? (
        (onAdd && (<Button onClick={() => { setOpenAdd(true); setEditId(null); }} className="gap-1.5">
          <Plus className="size-4" /> Nouveau fournisseur
        </Button>))
      ) : (
        <div className="bg-muted/40 border-2 border-border rounded-xl p-5 space-y-3">
          <h3 className="font-bold">Nouveau fournisseur</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Lab label="Nom *"><Input value={form.nom} onChange={(e) => setForm({ ...form, nom: e.target.value })} autoFocus /></Lab>
            <Lab label="Contact"><Input value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} /></Lab>
            <Lab label="Téléphone"><Input value={form.telephone} onChange={(e) => setForm({ ...form, telephone: e.target.value })} /></Lab>
            <Lab label="Email"><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Lab>
            <Lab label="Adresse" full><Input value={form.adresse} onChange={(e) => setForm({ ...form, adresse: e.target.value })} /></Lab>
          </div>
          <div className="flex gap-2">
            <Button onClick={submitAdd} disabled={enCours} className="bg-success text-success-foreground hover:bg-success/90 gap-1.5">{enCours && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {!enCours && <Save className="size-4" />} Enregistrer
            </Button>
            <Button variant="outline" onClick={() => { setOpenAdd(false); setForm(empty); }} className="gap-1.5">
              <X className="size-4" /> Annuler
            </Button>
          </div>
        </div>
      ))}

      {/* ── Liste ─────────────────────────────────────────────────────── */}
      {fournisseurs.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-14 text-center space-y-3 border-2 border-dashed border-border rounded-xl">
          <div className="w-14 h-14 rounded-2xl bg-warning/10 flex items-center justify-center">
            <Truck className="size-7 text-warning" />
          </div>
          <div>
            <p className="font-semibold">Aucun fournisseur enregistré</p>
            <p className="text-sm text-muted-foreground mt-0.5">
              Ajoutez vos fournisseurs pour les associer à vos articles et commandes.
            </p>
          </div>
          {onAdd && (
            <Button size="sm" onClick={() => { setOpenAdd(true); setEditId(null); }} className="gap-1.5 mt-1">
            <Plus className="size-4" /> Ajouter un fournisseur
          </Button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {fournisseurs.map((f) => (
            <div key={f.id} className="list-item space-y-0">
              {editId === f.id && onUpdate ? (
                /* ── Formulaire d'édition inline ─────────────────────── */
                <div className="p-3 space-y-3">
                  <h4 className="font-semibold text-sm">Modifier — {f.nom}</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Lab label="Nom *"><Input value={editForm.nom} onChange={(e) => setEditForm({ ...editForm, nom: e.target.value })} autoFocus /></Lab>
                    <Lab label="Contact"><Input value={editForm.contact} onChange={(e) => setEditForm({ ...editForm, contact: e.target.value })} /></Lab>
                    <Lab label="Téléphone"><Input value={editForm.telephone} onChange={(e) => setEditForm({ ...editForm, telephone: e.target.value })} /></Lab>
                    <Lab label="Email"><Input type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} /></Lab>
                    <Lab label="Adresse" full><Input value={editForm.adresse} onChange={(e) => setEditForm({ ...editForm, adresse: e.target.value })} /></Lab>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={submitEdit} disabled={enCours} className="bg-success text-success-foreground hover:bg-success/90 gap-1.5">{enCours && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                      {!enCours && <Save className="size-4" />} Sauvegarder
                    </Button>
                    <Button size="sm" variant="outline" onClick={cancelEdit} className="gap-1.5">
                      <X className="size-4" /> Annuler
                    </Button>
                  </div>
                </div>
              ) : (
                /* ── Ligne de lecture ────────────────────────────────── */
                <div className="flex items-center justify-between gap-2 p-2">
                  <div className="min-w-0">
                    <p className="font-bold">{f.nom}</p>
                    <p className="text-xs text-muted-foreground">
                      {[f.contact, f.telephone, f.email, f.adresse].filter(Boolean).join(" • ")}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {onUpdate && (
                      <Button
                      size="icon" variant="ghost"
                      className="size-8 text-muted-foreground hover:text-foreground"
                      title="Modifier"
                      onClick={() => startEdit(f)}
                    >
                      <Pencil className="size-4" />
                    </Button>
                    )}
                    {isChefCompta && onRemove && (
                      <Button
                        size="icon" variant="ghost"
                        className="size-8 text-destructive hover:bg-destructive/10"
                        title="Supprimer"
                        onClick={() => { if (confirm(`Supprimer ${f.nom} ?`)) onRemove?.(f.id); }}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ─── Catégories ────────────────────────────────────────────────────────────
const CategoriesPanel = ({ categories, onAdd, onRemove, isChefCompta }: {
  categories: CategorieArticle[]; onAdd?: (nom: string) => void; onRemove?: (id: number) => void; isChefCompta?: boolean;
}) => {
  const [nom, setNom] = useState("");
  return (
    <div className="space-y-3">
      {onAdd && (
        <div className="flex gap-2">
        <Input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Nouvelle catégorie..." />
        {onAdd && (<Button onClick={() => { if (!nom.trim()) return; onAdd?.(nom.trim()); setNom(""); }} className="gap-1.5"><Plus className="size-4" /> Ajouter</Button>)}
      </div>
      )}
      {categories.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-10 text-center space-y-2 border-2 border-dashed border-border rounded-xl">
          <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center">
            <Tag className="size-6 text-muted-foreground" />
          </div>
          <p className="font-semibold text-sm">Aucune catégorie</p>
          {onAdd && <p className="text-xs text-muted-foreground">Utilisez le formulaire ci-dessus pour créer une catégorie.</p>}
        </div>
      ) : (
        <div className="space-y-2">
          {categories.map((c) => (
            <div key={c.id} className="list-item flex items-center justify-between gap-2">
              <p className="font-medium">{c.nom}</p>
              {isChefCompta && onRemove && (
                <Button size="icon" variant="ghost" className="size-8 text-destructive hover:bg-destructive/10" onClick={() => { if (confirm(`Supprimer ${c.nom} ?`)) onRemove?.(c.id); }}><Trash2 className="size-4" /></Button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const Lab = ({ label, children, full }: { label: string; children: React.ReactNode; full?: boolean }) => (
  <div className={full ? "sm:col-span-2" : ""}>
    <Label className="text-xs font-bold uppercase text-muted-foreground">{label}</Label>
    <div className="mt-1">{children}</div>
  </div>
);

// ─── Inventaire (saisie groupée) ─────────────────────────────────────────────
const InventaireModal = ({
  open, onOpenChange, articles, annee, mois, onAdd,
}: {
  open: boolean; onOpenChange: (v: boolean) => void;
  articles: Article[]; annee: number; mois: number;
  onAdd?: (annee: number, mois: number, m: Omit<MouvementStock, "id">) => Promise<boolean>;
}) => {
  const [date, setDate] = useState(todayISO());
  const [valeurs, setValeurs] = useState<Record<number, string>>({});
  const [reference, setReference] = useState(`INV-${todayISO()}`);

  const { currentSociete } = useTenant();
  const { activitesActives } = useActivites(currentSociete?.id ?? null);

  const [confirmes, setConfirmes] = useState<number[]>([]);

  // Formulaire vide à chaque ouverture
  useEffect(() => {
    if (open) {
      setValeurs({});
      setConfirmes([]);
      setDate(todayISO());
      setReference(`INV-${todayISO()}`);
    }
  }, [open]);


  const ecarts = useMemo(() => {
    return articles
      .filter((a) => !confirmes.includes(a.id))
      .map((a) => {
        const raw = valeurs[a.id];
        if (raw === undefined || raw === "") return null;
        const n = parseFloat(raw);
        if (isNaN(n)) return null;
        return { article: a, physique: n, ecart: n - a.stock };
      })
      .filter((x): x is { article: Article; physique: number; ecart: number } => x !== null);
  }, [valeurs, articles, confirmes]);

  const stats = useMemo(() => {
    const compt = ecarts.length;
    const aj = ecarts.filter((e) => e.ecart !== 0).length;
    const ecartTotal = ecarts.reduce((a, e) => a + e.ecart * e.article.prixAchat, 0);
    return { compt, aj, ecartTotal };
  }, [ecarts]);

  const [enCours, setEnCours] = useState(false);

  const valider = async () => {
    if (!confirmes.length && ecarts.length === 0) return toast.error("Aucun article saisi");
    const negatif = ecarts.find((e) => e.physique < 0);
    if (negatif) return toast.error(`Stock physique négatif pour ${negatif.article.designation} : un stock compté ne peut pas être négatif.`);
    if (enCours) return;
    setEnCours(true);
    try {
      const aEnvoyer = ecarts.filter((e) => e.ecart !== 0);
      const echecs: string[] = [];
      const faits = [...confirmes];
      for (const e of aEnvoyer) {
        const ok = await onAdd?.(annee, mois, {
          date,
          articleId: e.article.id,
          type: "ajustement",
          quantite: e.physique,
          motif: `Inventaire ${reference} (écart : ${e.ecart > 0 ? "+" : ""}${e.ecart})`,
          reference,
        });
        if (ok) faits.push(e.article.id);
        else echecs.push(e.article.designation);
      }
      setConfirmes(faits);
      if (echecs.length) {
        toast.error(faits.length + " sur " + (faits.length + echecs.length) + " enregistrés, " + echecs.length + " en échec (articles " + echecs.join(", ") + ") : relancez la validation");
        return;
      }
      toast.success("Inventaire validé — " + faits.length + " ajustement(s)");
      onOpenChange(false);
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!enCours) onOpenChange(v); }}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-xl flex items-center gap-2">
            <ClipboardList className="size-5" /> Inventaire physique
          </DialogTitle>
        </DialogHeader>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
          <Lab label="Date d'inventaire">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Lab>
          <Lab label="Référence">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} />
          </Lab>
        </div>

        <div className="grid grid-cols-3 gap-2 mb-3">
          <StatCard label="Articles comptés" value={String(stats.compt)} tone="info" />
          <StatCard label="Ajustements" value={String(stats.aj)} tone="warning" />
          <StatCard
            label="Écart de valorisation"
            value={formatSolde(stats.ecartTotal)}
            tone={stats.ecartTotal >= 0 ? "success" : "destructive"}
          />
        </div>

        {articles.length === 0 ? (
          <p className="text-center text-muted-foreground py-8 italic">Aucun article à inventorier</p>
        ) : (
          <div className="overflow-x-auto border-2 border-border rounded-lg">
            <table className="w-full text-sm">
              <thead className="bg-muted">
                <tr className="text-xs uppercase text-muted-foreground">
                  <th className="text-left py-2 px-3">Article</th>
                  <th className="text-right py-2 px-3">Stock système</th>
                  <th className="text-right py-2 px-3">Stock physique</th>
                  <th className="text-right py-2 px-3">Écart</th>
                </tr>
              </thead>
              <tbody>
                {articles.map((a) => {
                  const raw = valeurs[a.id] ?? "";
                  const n = parseFloat(raw);
                  const confirme = confirmes.includes(a.id);
                  const ecart = !confirme && !isNaN(n) ? n - a.stock : null;
                  return (
                    <tr key={a.id} className="border-t border-border">
                      <td className="py-2 px-3">
                        <p className="font-semibold">{a.designation}</p>
                        <p className="text-xs text-muted-foreground">
                          {a.reference} • {a.unite}
                          {activitesActives.length >= 2 && a.activiteId ? ` • ${activitesActives.find((x) => x.id === a.activiteId)?.nom ?? ""}` : ""}
                        </p>
                      </td>
                      <td className="py-2 px-3 text-right amount">{a.stock}</td>
                      <td className="py-2 px-3 text-right">
                        <Input
                          type="number"
                          min="0"
                          aria-label={`Stock physique de ${a.designation}`}
                          value={raw}
                          disabled={enCours || confirme}
                          onChange={(e) => setValeurs({ ...valeurs, [a.id]: e.target.value })}
                          className="h-8 w-24 ml-auto text-right"
                        />
                      </td>
                      <td className={`py-2 px-3 text-right amount ${ecart === null ? "text-muted-foreground" : ecart === 0 ? "" : ecart > 0 ? "text-success" : "text-destructive"}`}>
                        {confirme ? "Enregistré" : ecart === null ? "—" : ecart > 0 ? `+${ecart}` : ecart}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex gap-2 justify-end mt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={enCours} className="gap-1.5">
            <X className="size-4" /> Annuler
          </Button>
          <Button onClick={valider} disabled={enCours} className="gap-1.5 bg-success text-success-foreground hover:bg-success/90">{enCours && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {!enCours && <Save className="size-4" />} Valider l'inventaire
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
