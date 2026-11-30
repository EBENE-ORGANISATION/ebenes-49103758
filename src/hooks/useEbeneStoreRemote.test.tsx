import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { Article, EcritureComptable, MouvementStock, Transaction } from "@/types/ebene";
import { useEbeneStoreRemote } from "./useEbeneStoreRemote";

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ estCabinet: false }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const mocks = vi.hoisted(() => ({ add: vi.fn(), remove: vi.fn(), mouvement: vi.fn(), ajuster: vi.fn() }));
vi.mock("@/hooks/data/useTransactions", () => ({ useTransactions: () => ({ transactions: {}, addTransaction: mocks.add, removeTransaction: mocks.remove }) }));
vi.mock("@/hooks/data/useMouvementsStock", () => ({ useMouvementsStock: () => ({ mouvementsStock: {}, createMouvement: mocks.mouvement }) }));
vi.mock("@/hooks/data/useArticles", () => ({ useArticles: () => ({ articles, ajusterStock: mocks.ajuster }) }));
vi.mock("@/hooks/data/useEcritures", () => ({
  useEcritures: () => ({
    ecritures: {},
    addEcriture: () => Promise.reject(new Error("Refus du serveur")),
    validerEcriture: () => Promise.reject(new Error("Refus du serveur")),
  }),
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
  const client = new QueryClient();
  const { result } = renderHook(() => useEbeneStoreRemote(), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await expect(mutation(result.current)).resolves.toBe(false);
  expect(toast.error).toHaveBeenCalledOnce();
});

const article: Article = { id: 1, activiteId: "source", reference: "ART-1", designation: "Article", unite: "u", prixAchat: 100, prixVente: 150, stock: 10, seuilAlerte: 0 };
const articles = [article, { ...article, id: 2, activiteId: "destination" }];
const entree: Omit<MouvementStock, "id"> = { articleId: 1, date: "2026-01-01", type: "entree", quantite: 1, prixUnitaire: 100 };
const depense: Omit<Transaction, "id"> = { date: "2026-01-01", desc: "Achat", type: "d", m: -100, compte: "601", source: "manuelle" };
const refus = new Error("Refus du serveur");
function rendreStore() {
  const client = new QueryClient();
  return renderHook(() => useEbeneStoreRemote(), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  }).result.current;
}

it("retourne echec lorsque la dépense est refusée", async () => {
  mocks.add.mockRejectedValue(refus);
  await expect(rendreStore().addTransaction(2026, 1, depense)).resolves.toBe("echec");
  expect(toast.error).toHaveBeenCalledOnce();
  expect(toast.success).not.toHaveBeenCalled();
});

it("signale durablement la pièce refusée après acceptation de la dépense", async () => {
  mocks.add.mockResolvedValue({ id: 7 });
  await expect(rendreStore().addTransaction(2026, 1, depense)).resolves.toBe("incomplet");
  expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/TR-.*7/), { duration: Infinity });
  expect(toast.success).not.toHaveBeenCalled();
});

it("signale la dépense qui subsiste si le mouvement et la compensation échouent", async () => {
  mocks.add.mockResolvedValue({ id: 7 });
  mocks.ajuster.mockResolvedValue(undefined);
  mocks.mouvement.mockRejectedValue(refus);
  mocks.remove.mockRejectedValue(refus);
  await expect(rendreStore().addEntreeStockAchat(2026, 1, entree, { compte: "601", tresorerie: "521", avecTva: false })).resolves.toBe("incomplet");
  expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Dépense AC-.*7/), { duration: Infinity });
});

it("signale la sortie qui subsiste si l’entrée et le retour échouent", async () => {
  mocks.ajuster.mockResolvedValue(undefined);
  mocks.mouvement.mockResolvedValueOnce(undefined).mockRejectedValue(refus);
  await expect(rendreStore().transfererStock(2026, 1, { articleId: 1, quantite: 1, activiteDestination: "destination", date: entree.date })).resolves.toBe("incomplet");
  expect(mocks.mouvement).toHaveBeenCalledTimes(3);
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("ART-1"), { duration: Infinity });
});

it.each([false, true])("signale les organismes refusés (rejet total : %s)", async (total) => {
  if (!total) mocks.add.mockResolvedValueOnce({ id: 7 });
  mocks.add.mockRejectedValue(refus);
  await expect(rendreStore().reverserCotisations({ cnss: 100, amu: 0, irpp: 50 }, "521")).resolves.toBe(total ? "echec" : "incomplet");
  expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(total ? /CNSS.*IRPP.*non saisis/ : /IRPP.*non saisis.*CNSS/), { duration: Infinity });
  expect(toast.success).not.toHaveBeenCalled();
});
