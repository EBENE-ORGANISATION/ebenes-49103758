import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { Article, EcritureComptable, Facture, Immobilisation, MouvementStock, Transaction } from "@/types/ebene";
import { useEbeneStoreRemote } from "./useEbeneStoreRemote";

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ estCabinet: false }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const mocks = vi.hoisted(() => ({ add: vi.fn(), remove: vi.fn(), mouvement: vi.fn(), ajuster: vi.fn(), rpc: vi.fn(), article: vi.fn(), ecriture: vi.fn(), validerFacture: vi.fn() }));
vi.mock("@/hooks/data/useTransactions", () => ({ useTransactions: () => ({ transactions: {}, addTransaction: mocks.add, removeTransaction: mocks.remove }) }));
vi.mock("@/hooks/data/useMouvementsStock", () => ({ useMouvementsStock: () => ({ mouvementsStock: {}, createMouvement: mocks.mouvement }) }));
vi.mock("@/hooks/data/useArticles", () => ({ useArticles: () => ({ articles, addArticle: mocks.article, ajusterStock: mocks.ajuster }) }));
vi.mock("@/hooks/data/useEcritures", () => ({
  useEcritures: () => ({
    ecritures: {},
    addEcriture: mocks.ecriture,
    validerEcriture: () => Promise.reject(new Error("Refus du serveur")),
  }),
}));

vi.mock("@/hooks/data/useFactures", () => ({
  useFactures: () => ({ factures: { "2026-1": [facture] }, validerFacture: mocks.validerFacture }),
}));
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

it("passe le mouvement d’une facture dans le RPC et remonte son refus", async () => {
  mocks.validerFacture.mockResolvedValue(undefined);
  mocks.ecriture.mockResolvedValue(undefined);
  mocks.rpc.mockResolvedValue({ data: null, error: { message: "STOCK_INSUFFISANT", details: "Stock épuisé." } });
  const store = rendreStore();
  act(() => store.validerFacture(2026, 1, 3));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Stock épuisé.")));
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("mouvement_stock", {
    p_societe: "s", p_mouvement: expect.objectContaining({ facture_id: 3, article_id: 1, type: "sortie" }),
  });
  expect(mocks.ajuster).not.toHaveBeenCalled();
  expect(mocks.mouvement).not.toHaveBeenCalled();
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
