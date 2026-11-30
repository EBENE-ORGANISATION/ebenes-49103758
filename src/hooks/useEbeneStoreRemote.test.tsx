import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { EcritureComptable } from "@/types/ebene";
import { useEbeneStoreRemote } from "./useEbeneStoreRemote";

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ estCabinet: false }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/hooks/data/useEcritures", () => ({
  useEcritures: () => ({
    ecritures: {},
    addEcriture: () => Promise.reject(new Error("Refus du serveur")),
    validerEcriture: () => Promise.reject(new Error("Refus du serveur")),
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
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
