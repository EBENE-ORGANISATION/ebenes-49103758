import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import i18n from "@/i18n";
import { COMPTES_IMMO_DEFAUT, type Article, type Employe, type Immobilisation, type MoisData } from "@/types/ebene";
import { Stock } from "./Stock";
import { Immobilisations } from "./Immobilisations";
import { TauxHistoriqueDialog } from "./TauxHistoriqueDialog";
import { ImportEmployesExcel } from "./grh/ImportEmployesExcel";
import { BulletinsPaie } from "./BulletinsPaie";
import { GRH } from "./GRH";

const { invoke, payerBulletin, charger, lireExcel } = vi.hoisted(() => ({
  invoke: vi.fn(), payerBulletin: vi.fn(), charger: vi.fn(), lireExcel: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/useTenant", () => ({ useTenant: () => ({ currentSociete: null }) }));
vi.mock("@/hooks/data/useActivites", () => ({ useActivites: () => ({ activitesActives: [] }) }));
vi.mock("@/hooks/useActiviteFilter", () => ({ useActiviteFilter: () => ({ currentActiviteId: null }) }));
vi.mock("@/hooks/usePeutValider", () => ({ usePeutValider: () => () => true, MESSAGE_QUATRE_YEUX: "" }));
vi.mock("@/hooks/data/useTauxHistorique", () => ({ useTauxHistoriqueCourant: () => [] }));
vi.mock("@/hooks/data/useIdentification", () => ({ useIdentification: () => ({ identification: {} }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));
vi.mock("@/hooks/useEbeneStoreRemote", () => ({ useEbeneStoreRemote: () => ({ employes: [] }) }));
vi.mock("@/hooks/useBulletinsPaie", () => ({ useBulletinsPaie: () => ({
  bulletins: [{ id: "b", statut: "valide", employe_nom: "Ada", annee: 2026, mois: 1, net_a_payer: 100 }],
  loadBulletins: charger, payerBulletin,
}) }));
vi.mock("xlsx", () => ({ read: () => ({ SheetNames: ["Salariés"], Sheets: { Salariés: {} } }), utils: { sheet_to_json: lireExcel } }));

beforeAll(async () => { await i18n.changeLanguage("fr"); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const data: MoisData = { transactions: [], factures: [], primes: {} };
const stock = { data, annee: 2026, mois: 1, fournisseurs: [], categories: [] };
const article: Article = { id: 1, reference: "ART-1", designation: "Premier", unite: "u", prixAchat: 100, prixVente: 150, stock: 5, seuilAlerte: 1 };
const immo: Immobilisation = { id: 1, libelle: "Mobilier", dateAcquisition: "2025-01-01", valeurOrigine: 100000, dureeAmortissement: 5, methode: "lineaire", statut: "actif", comptesSYSCOHADA: COMPTES_IMMO_DEFAUT.materiel_bureau };

it("garde la saisie de l’article après un refus et verrouille le bouton pendant l’envoi", async () => {
  let repondre: (ok: boolean) => void = () => undefined;
  const onAddArticle = vi.fn(() => new Promise<boolean>((resolve) => { repondre = resolve; }));
  render(<Stock {...stock} articles={[]} onAddArticle={onAddArticle} />);
  fireEvent.click(screen.getByRole("button", { name: "Nouvel article" }));
  const [reference, designation] = screen.getAllByRole("textbox");
  fireEvent.change(reference, { target: { value: "ART-2" } });
  fireEvent.change(designation, { target: { value: "Article refusé" } });
  const enregistrer = screen.getByRole("button", { name: "Enregistrer" });
  fireEvent.click(enregistrer);
  expect(enregistrer).toBeDisabled();
  repondre(false);
  await waitFor(() => expect(enregistrer).toBeEnabled());
  expect(designation).toHaveValue("Article refusé");
  expect(reference).toHaveValue("ART-2");
  expect(toast.success).not.toHaveBeenCalled();
});

it("envoie les écarts en un seul lot et conserve la saisie en cas de refus", async () => {
  const onValiderInventaire = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(1);
  render(<Stock {...stock} articles={[article, { ...article, id: 2, reference: "ART-2", designation: "Second" }]} onValiderInventaire={onValiderInventaire} />);
  fireEvent.click(screen.getByRole("button", { name: "Faire un inventaire" }));
  const premier = screen.getByRole("spinbutton", { name: "Stock physique de Premier" });
  fireEvent.change(premier, { target: { value: "6" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Stock physique de Second" }), { target: { value: "5" } });
  const valider = screen.getByRole("button", { name: /Valider l.inventaire/ });
  fireEvent.click(valider);
  await waitFor(() => expect(valider).toBeEnabled());
  expect(premier).toHaveValue(6);
  expect(toast.success).not.toHaveBeenCalled();
  fireEvent.click(valider);
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("1 ajustement")));
  expect(onValiderInventaire).toHaveBeenCalledTimes(2);
  expect(onValiderInventaire.mock.calls.map(([, , lignes]) => lignes)).toEqual([
    [{ article_id: 1, physique: 6 }], [{ article_id: 1, physique: 6 }],
  ]);
});

it("une cession refusée ne crée aucune écriture", async () => {
  const onCeder = vi.fn(async () => false);
  const onAddEcriture = vi.fn(async () => true);
  render(<Immobilisations annee={2026} immobilisations={[immo]} canEdit onCeder={onCeder} piecesExistantes={new Set(["CES-1"])} onAddEcriture={onAddEcriture} />);
  fireEvent.click(screen.getByTitle("Céder cette immobilisation"));
  const confirmer = screen.getByRole("button", { name: "Confirmer la cession" });
  fireEvent.click(confirmer);
  await waitFor(() => expect(confirmer).toBeEnabled());
  expect(onCeder).toHaveBeenCalledWith(1, expect.objectContaining({ valeurCession: 0 }),
    expect.arrayContaining([expect.objectContaining({ numeroPiece: "CES-1" })]));
  expect(onAddEcriture).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
});

it("reprend une ancienne cession avec la date, la valeur et toutes ses pièces", async () => {
  const onCeder = vi.fn(async () => true);
  const cession: Immobilisation = { ...immo, statut: "cede", dateCession: "2026-04-01", valeurCession: 10000 };
  render(<Immobilisations annee={2026} immobilisations={[cession]} canEdit onCeder={onCeder}
    piecesExistantes={new Set(["CES-1", "CES-PRIX-1"])} />);
  fireEvent.click(screen.getByTitle("Compléter les écritures de cession"));
  fireEvent.click(screen.getByRole("button", { name: "Compléter les écritures" }));
  await waitFor(() => expect(toast.success).toHaveBeenCalled());
  expect(onCeder).toHaveBeenCalledWith(1, expect.objectContaining({ dateCession: "2026-04-01", valeurCession: 10000 }),
    expect.arrayContaining(["DOT-CES-1", "CES-1", "CES-PRIX-1"].map((numeroPiece) => expect.objectContaining({ numeroPiece }))));
});

it("une dotation refusée est reproposée", async () => {
  const onAddEcriture = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(<Immobilisations annee={2026} immobilisations={[immo]} canEdit onAddEcriture={onAddEcriture} />);
  const bouton = () => screen.getByRole("button", { name: /Comptabiliser dotations/ });
  fireEvent.click(bouton());
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  fireEvent.click(bouton());
  await waitFor(() => expect(toast.success).toHaveBeenCalled());
  expect(onAddEcriture).toHaveBeenCalledTimes(2);
  expect(onAddEcriture.mock.calls[0][2].numeroPiece).toBe(onAddEcriture.mock.calls[1][2].numeroPiece);
});

it("garde le formulaire de taux ouvert sur refus", async () => {
  const onAjouter = vi.fn(async () => false);
  render(<TauxHistoriqueDialog open historique={[]} onOpenChange={vi.fn()} onAjouter={onAjouter} onSupprimer={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: i18n.t("taux.new_set") }));
  const bouton = screen.getByRole("button", { name: i18n.t("taux.save") });
  fireEvent.click(bouton);
  await waitFor(() => expect(bouton).toBeEnabled());
  expect(onAjouter).toHaveBeenCalledOnce();
  expect(bouton).toBeVisible();
  expect(toast.success).not.toHaveBeenCalled();
});

it("renvoie uniquement les salariés dont l’import a échoué", async () => {
  lireExcel.mockReturnValue([{ Nom: "Ada", Poste: "Cadre", Salaire: 100 }, { Nom: "Grace", Poste: "Cadre", Salaire: 100 }]);
  const onImport = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const { container } = render(<ImportEmployesExcel onImport={onImport} />);
  fireEvent.change(container.querySelector("input")!, { target: { files: [{ name: "test.xlsx", arrayBuffer: async () => new ArrayBuffer(0) }] } });
  const confirmer = (n: number) => screen.getByRole("button", { name: i18n.t("grh_import.confirm", { n }) });
  await waitFor(() => expect(confirmer(2)).toBeEnabled());
  fireEvent.click(confirmer(2));
  await waitFor(() => expect(confirmer(1)).toBeEnabled());
  expect(toast.error).toHaveBeenCalledWith(i18n.t("grh_import.partial", { n: 1, echecs: 1 }));
  fireEvent.click(confirmer(1));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(onImport.mock.calls.map(([e]) => e.nom)).toEqual(["Ada", "Grace", "Grace"]);
});

it("affiche le succès après confirmation du paiement", async () => {
  payerBulletin.mockResolvedValue({ paye: true, comptaComplete: true });
  render(<BulletinsPaie employes={[]} annee={2026} mois={1} isChefGrh societeInfo={null} />);
  fireEvent.click(screen.getByRole("button", { name: "Payer" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirmer le paiement" }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("Bulletin de Ada payé")));
  expect(payerBulletin).toHaveBeenCalledWith("b", null);
});

it("signale un compte créé dont le rattachement a été refusé", async () => {
  invoke.mockResolvedValue({ data: { ok: true, user_id: "u" }, error: null });
  const onUpdateEmploye = vi.fn(async () => false);
  const emp: Employe = { id: 1, nom: "Ada", poste: "Cadre", email: "ada@example.com", salaire: 100, situation: "celibataire", enfants: 0 };
  render(<GRH employes={[emp]} data={data} annee={2026} mois={1} sanctions={[]} isChefGrh onUpdateEmploye={onUpdateEmploye}
    onValiderPrime={vi.fn()} onRejeterPrime={vi.fn()} onValiderAbsence={vi.fn()} onRejeterAbsence={vi.fn()}
    onValiderHeuresSup={vi.fn()} onRejeterHeuresSup={vi.fn()} onValiderSanction={vi.fn()} onRejeterSanction={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Portail" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("pas rattaché à la fiche"), { duration: Infinity }));
  expect(onUpdateEmploye).toHaveBeenCalledWith(1, { userId: "u" });
  expect(toast.success).not.toHaveBeenCalled();
});
