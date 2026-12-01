import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { todayISO } from "@/lib/ebene-utils";
import { logAction } from "@/lib/audit";
import { toast } from "sonner";
import type { Article, EcritureComptable, Devis, Facture, Immobilisation, MouvementStock, Transaction } from "@/types/ebene";
import { useEbeneStoreRemote } from "./useEbeneStoreRemote";

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ estCabinet: false }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
const mocks = vi.hoisted(() => ({ add: vi.fn(), remove: vi.fn(), mouvement: vi.fn(), ajuster: vi.fn(), rpc: vi.fn(), article: vi.fn(), ecriture: vi.fn(), modifierFacture: vi.fn(), creerFacture: vi.fn(), modifierDevis: vi.fn(), retirerMouvement: vi.fn() }));
vi.mock("@/hooks/data/useTransactions", () => ({ useTransactions: () => ({ transactions: {}, addTransaction: mocks.add, removeTransaction: mocks.remove }) }));
vi.mock("@/hooks/data/useMouvementsStock", () => ({ useMouvementsStock: () => ({ mouvementsStock: { "2026-1": [mouvement] }, createMouvement: mocks.mouvement, removeMouvement: mocks.retirerMouvement }) }));
vi.mock("@/hooks/data/useArticles", () => ({ useArticles: () => ({ articles, addArticle: mocks.article, ajusterStock: mocks.ajuster }) }));
vi.mock("@/hooks/data/useEcritures", () => ({
  useEcritures: () => ({
    ecritures: {},
    addEcriture: mocks.ecriture,
    validerEcriture: () => Promise.reject(new Error("Refus du serveur")),
  }),
}));

vi.mock("@/hooks/data/useFactures", () => ({
  useFactures: () => ({ factures: { "2026-1": factures }, updateFacture: mocks.modifierFacture, createFacture: mocks.creerFacture }),
}));
vi.mock("@/hooks/data/useDevis", () => ({ useDevis: () => ({ devis: { "2026-1": [devis] }, updateDevis: mocks.modifierDevis }) }));
vi.mock("@/lib/audit", () => ({ logAction: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: mocks.rpc,
    from: () => {
      const requete = new Proxy({}, {
        get: (_, methode) => methode === "then"
          ? (resolve: (r: { data: never[]; error: null }) => void) => resolve({ data: [], error: null })
          : () => requete,
      });
      return requete;
    },
  },
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const ecriture: Omit<EcritureComptable, "id"> = {
  numeroPiece: "OD-1", journal: "OD", libelle: "Test", statut: "brouillon", lignes: [],
};

it.each([
  ["validerEcriture", (store) => store.validerEcriture(2026, 1, 1)],
  ["addEcriture", (store) => store.addEcriture(2026, 1, ecriture)],
] satisfies [string, (store: ReturnType<typeof useEbeneStoreRemote>) => Promise<boolean>][])("%s signale un rejet de la mutation", async (_, mutation) => {
  mocks.ecriture.mockRejectedValue(new Error("Refus du serveur"));
  const client = new QueryClient();
  const { result } = renderHook(() => useEbeneStoreRemote("s"), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await expect(mutation(result.current)).resolves.toBe(false);
  expect(toast.error).toHaveBeenCalledOnce();
});

const article: Article = { id: 1, activiteId: "source", reference: "ART-1", designation: "Article", unite: "u", prixAchat: 100, prixVente: 150, stock: 10, seuilAlerte: 0 };
const articles = [article, { ...article, id: 2, activiteId: "destination" }];
const entree: Omit<MouvementStock, "id"> = { articleId: 1, date: "2026-01-01", type: "entree", quantite: 1, prixUnitaire: 100 };
const depense: Omit<Transaction, "id"> = { date: "2026-01-01", desc: "Achat", type: "d", m: -100, compte: "601", source: "manuelle" };
const facture: Facture = {
  id: 3, numero: "F-3", client: "Test", date: entree.date, statut: "en_attente",
  lignes: [{ description: article.designation, articleId: 1, quantite: 1, montant: 150 }],
  totalHT: 150, totalTva: 0, totalTtc: 150, reduction: 0, avecTva: false,
};
const factures: Facture[] = [
  facture,
  { ...facture, id: 4, statutValidation: "valide" },
  { ...facture, id: 5, statut: "proforma", statutValidation: "valide" },
  { ...facture, id: 6, statut: "proforma", lignes: [{ ...facture.lignes[0], quantite: 100 }] },
  { ...facture, id: 7, lignes: [{ ...facture.lignes[0], articleId: 99 }] },
  { ...facture, id: 8, lignes: [{ ...facture.lignes[0], quantite: 100 }] },
  {
    ...facture, id: 12, date: "2099-01-01", statutValidation: "valide", avecTva: true, activite: "service",
    lignes: [{ description: "Prestation", montant: 150 }], totalTva: 27, totalTtc: 177,
  },
];
const devis: Devis = { ...facture, id: 9, statut: "brouillon" };
const mouvement = { ...entree, id: 10, transactionId: 11 };
const refus = { message: "Refus du serveur" };
function rendreStore() {
  const client = new QueryClient();
  return renderHook(() => useEbeneStoreRemote("s"), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  }).result.current;
}

const immo: Omit<Immobilisation, "id"> = {
  libelle: "Mobilier", dateAcquisition: "2026-01-01", valeurOrigine: 100,
  dureeAmortissement: 5, methode: "lineaire",
  comptesSYSCOHADA: { actif: "24", amortissementCumule: "284", dotation: "6813" },
};

type Store = ReturnType<typeof useEbeneStoreRemote>;
it.each([
  ["enregistrer_transaction", (s) => s.addTransaction(2026, 1, depense)],
  ["achat_stock", (s) => s.addEntreeStockAchat(2026, 1, entree, { compte: "601", tresorerie: "521", avecTva: false })],
  ["transferer_stock", (s) => s.transfererStock(2026, 1, { articleId: 1, quantite: 1, activiteDestination: "destination", date: entree.date })],
  ["mouvement_stock", (s) => s.addMouvementStock(2026, 1, entree)],
  ["ajouter_immobilisation", (s) => s.addImmobilisation(immo)],
] satisfies [string, (s: Store) => Promise<"ok" | "echec">][])("%s utilise un seul RPC par tentative", async (rpc, mutation) => {
  mocks.rpc.mockResolvedValueOnce({ data: 7, error: null }).mockResolvedValueOnce({ data: null, error: refus });
  const store = rendreStore();
  await act(async () => {
    await expect(mutation(store)).resolves.toBe("ok");
  });
  await expect(mutation(store)).resolves.toBe("echec");
  expect(mocks.rpc.mock.calls.map(([nom]) => nom)).toEqual([rpc, rpc]);
  expect(toast.error).toHaveBeenCalledOnce();
  for (const appel of [mocks.add, mocks.remove, mocks.mouvement, mocks.ajuster, mocks.article, mocks.ecriture]) {
    expect(appel).not.toHaveBeenCalled();
  }
});

it("valide l’inventaire et la cession par leurs RPC respectifs", async () => {
  mocks.rpc.mockResolvedValueOnce({ data: 0, error: null }).mockResolvedValueOnce({ data: null, error: null });
  const store = rendreStore();
  await expect(store.validerInventaire(entree.date, "INV", [])).resolves.toBe(0);
  await expect(store.cederImmobilisation(1, { dateCession: entree.date, valeurCession: 0 }, [ecriture])).resolves.toBe(true);
  expect(mocks.rpc.mock.calls.map(([nom]) => nom)).toEqual(["valider_inventaire", "ceder_immobilisation"]);
  expect(mocks.mouvement).not.toHaveBeenCalled();
  expect(mocks.ecriture).not.toHaveBeenCalled();
});

it.each([
  ["valider_facture", (s) => s.validerFacture(2026, 1, 3), "ok"],
  ["encaisser_facture", (s) => s.marquerPayee(2026, 1, 4), "ok"],
  ["annuler_facture", (s) => s.annulerFacture(2026, 1, 4), "ok"],
  ["convertir_proforma", (s) => s.convertirProforma(2026, 1, 5, "FAC-5"), "ok"],
  ["convertir_devis", (s) => s.convertirDevisEnFacture(2026, 1, 9, "FAC-9"), 7],
  ["supprimer_mouvement", (s) => s.removeMouvementStock(2026, 1, 10), "ok"],
] satisfies [string, (s: Store) => Promise<"ok" | "echec" | number | null>, "ok" | number][])(
  "%s attend le RPC et ne modifie rien en cas de refus", async (rpc, mutation, succes) => {
    const client = new QueryClient();
    const invalider = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useEbeneStoreRemote("s"), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    const cache = structuredClone(result.current.donneesMensuelles);
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "DROIT_INSUFFISANT", details: "Opération refusée." } });
    await expect(mutation(result.current)).resolves.toBe(succes === "ok" ? "echec" : null);
    expect(mocks.rpc.mock.calls.map(([nom]) => nom)).toEqual([rpc]);
    expect(result.current.donneesMensuelles).toEqual(cache);
    expect(invalider).not.toHaveBeenCalled();
    expect(logAction).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Opération refusée.");
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();

    mocks.rpc.mockResolvedValueOnce({ data: 7, error: null });
    await act(async () => { await expect(mutation(result.current)).resolves.toBe(succes); });
    expect(mocks.rpc.mock.calls.map(([nom]) => nom)).toEqual([rpc, rpc]);
    expect(invalider).toHaveBeenCalled();
    expect(logAction).toHaveBeenCalledOnce();
    for (const appel of [
      mocks.add, mocks.remove, mocks.mouvement, mocks.ajuster, mocks.ecriture,
      mocks.modifierFacture, mocks.creerFacture, mocks.modifierDevis, mocks.retirerMouvement,
    ]) {
      expect(appel).not.toHaveBeenCalled();
    }
  },
);

it("laisse la base décider du stock absent et ignore le stock pour une proforma", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  const store = rendreStore();
  await expect(store.validerFacture(2026, 1, 8)).resolves.toBe("echec");
  expect(mocks.rpc).not.toHaveBeenCalled();
  await expect(store.validerFacture(2026, 1, 6)).resolves.toBe("ok");
  await expect(store.validerFacture(2026, 1, 7)).resolves.toBe("ok");
  expect(mocks.rpc).toHaveBeenNthCalledWith(1, "valider_facture", expect.objectContaining({ p_ecritures: [] }));
  expect(mocks.rpc).toHaveBeenNthCalledWith(2, "valider_facture", expect.objectContaining({
    p_ecritures: [expect.objectContaining({ facture_id: 7, numero_piece: "VE-F-3" })],
  }));
});

it("date la recette au plus tôt à l’émission et envoie VE, CA et OD de TVA", async () => {
  mocks.rpc.mockResolvedValue({ data: 7, error: null });
  const store = rendreStore();
  await expect(store.marquerPayee(2026, 1, 12, "571")).resolves.toBe("ok");
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("encaisser_facture", expect.objectContaining({
    p_transaction: expect.objectContaining({ date: "2099-01-01", montant: 177, tresorerie: "571", facture_id: 12 }),
    p_ecritures: ["VE-F-3", "CA-F-3", "TVA-F-3"].map((numero_piece) => expect.objectContaining({
      societe_id: "s", facture_id: 12, date: "2099-01-01", numero_piece,
    })),
  }));
});

it("conserve le proforma original dans p_attendu et passe la VE au nouveau numéro seulement si validé", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  const store = rendreStore();
  const date = todayISO();
  await expect(store.convertirProforma(2026, 1, 5, "FAC-5")).resolves.toBe("ok");
  await expect(store.convertirProforma(2026, 1, 6, "FAC-6")).resolves.toBe("ok");
  expect(mocks.rpc).toHaveBeenNthCalledWith(1, "convertir_proforma", expect.objectContaining({
    p_attendu: expect.objectContaining({ numero: "F-3", date: facture.date }),
    p_date: date, p_numero: "FAC-5",
    p_ecritures: [expect.objectContaining({ date, numero_piece: "VE-FAC-5", facture_id: 5 })],
  }));
  expect(mocks.rpc).toHaveBeenNthCalledWith(2, "convertir_proforma", expect.objectContaining({ p_ecritures: [] }));
});

it.each([false, true])("signale les organismes refusés (rejet total : %s)", async (total) => {
  if (!total) mocks.rpc.mockResolvedValueOnce({ data: 7, error: null });
  mocks.rpc.mockResolvedValue({ data: null, error: refus });
  const store = rendreStore();
  await act(async () => {
    await expect(store.reverserCotisations({ cnss: 100, amu: 0, irpp: 50 }, "521")).resolves.toBe(total ? "echec" : "incomplet");
  });
  expect(mocks.rpc.mock.calls.map(([nom]) => nom)).toEqual(["enregistrer_transaction", "enregistrer_transaction"]);
  expect(toast.error).toHaveBeenCalledWith(
    total ? "CNSS, IRPP retenu à la source non saisis : saisissez-les en dépense." : "IRPP retenu à la source non saisis : saisissez-les en dépense.",
    { duration: Infinity },
  );
  expect(toast.success).not.toHaveBeenCalled();
});
