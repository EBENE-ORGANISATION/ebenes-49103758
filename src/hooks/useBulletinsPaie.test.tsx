import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { useBulletinsPaie } from "./useBulletinsPaie";

const { select, eq, update, invoke, rpc } = vi.hoisted(() => ({ select: vi.fn(), eq: vi.fn(), update: vi.fn(), invoke: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc, from: () => ({ select, update }), functions: { invoke } } }));
vi.mock("@/hooks/data/useTauxHistorique", () => ({ useTauxHistorique: () => ({ tauxHistorique: [] }) }));
vi.mock("@/lib/audit", () => ({ logAction: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

async function preparer(statut = "valide") {
  const bulletin = { id: "b", statut, employe_nom: "Test", annee: 2026, mois: 1, net_a_payer: 100, brut: 125, total_retenues: 25, cnss_sal: 10, amu_sal: 5, irpp: 6, retenues_diverses: 4, cnss_pat: 11, amu_pat: 7, employe_id: 8 };
  eq.mockReturnValue({ eq, select, order: async () => ({ data: [bulletin] }) });
  select.mockReturnValueOnce({ eq });
  update.mockReturnValue({ eq });
  invoke.mockResolvedValue({});
  const client = new QueryClient();
  const { result } = renderHook(() => useBulletinsPaie("s"), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await act(async () => result.current.loadBulletins(2026, 1));
  return result;
}

it.each([
  ["BULLETIN_DEJA_PAYE", "Bulletin déjà payé"],
  ["BULLETIN_MODIFIE", "Bulletin modifié depuis son affichage"],
])("paiement refusé (%s) : conserve le bulletin et n’envoie pas de courriel", async (message, libelle) => {
  const result = await preparer();
  const avant = result.current.bulletins;
  rpc.mockResolvedValue({ data: null, error: { message } });
  await expect(result.current.payerBulletin("b")).resolves.toEqual({ paye: false, comptaComplete: false });
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining(libelle));
  expect(result.current.bulletins).toBe(avant);
  expect(update).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalled();
});

it("met à jour le bulletin et envoie le courriel après le succès du RPC", async () => {
  const result = await preparer();
  rpc.mockResolvedValue({ data: 7, error: null });
  await act(async () => {
    await expect(result.current.payerBulletin("b", "activite")).resolves.toEqual({ paye: true, comptaComplete: true });
  });
  expect(rpc).toHaveBeenCalledWith("payer_bulletin", expect.objectContaining({
    p_societe: "s", p_bulletin: "b",
    p_transaction: expect.objectContaining({ montant: -100, activite_id: "activite", type: "d" }),
    p_ecritures: [
      expect.objectContaining({ numero_piece: "OD-SAL-202601-8", annee: 2026, mois: 1, journal: "OD", activite_id: "activite" }),
      expect.objectContaining({ numero_piece: "RS-202601-8", journal: "BQ", activite_id: "activite" }),
    ],
  }));
  expect(result.current.bulletins[0]).toMatchObject({ statut: "paye", paid_at: expect.any(String) });
  expect(invoke).toHaveBeenCalledOnce();
});

it("la validation refuse un bulletin déjà payé", async () => {
  const result = await preparer("paye");
  select.mockResolvedValue({ data: [], error: null });
  await expect(result.current.validerBulletin("b")).resolves.toBe(false);
  expect(eq).toHaveBeenCalledWith("statut", "brouillon");
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("modifié ailleurs"));
});
