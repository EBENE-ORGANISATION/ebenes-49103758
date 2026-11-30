import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { useBulletinsPaie } from "./useBulletinsPaie";

const { select, eq, update, invoke } = vi.hoisted(() => ({ select: vi.fn(), eq: vi.fn(), update: vi.fn(), invoke: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { from: () => ({ select, update }), functions: { invoke } } }));
vi.mock("@/hooks/data/useTauxHistorique", () => ({ useTauxHistorique: () => ({ tauxHistorique: [] }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

async function preparer(statut = "valide") {
  const bulletin = { id: "b", statut, employe_nom: "Test", annee: 2026, mois: 1, net_a_payer: 100 };
  eq.mockReturnValue({ eq, select, order: async () => ({ data: [bulletin] }) });
  select.mockReturnValueOnce({ eq });
  update.mockReturnValue({ eq });
  invoke.mockResolvedValue({});
  const { result } = renderHook(() => useBulletinsPaie("s"));
  await act(async () => result.current.loadBulletins(2026, 1));
  return result;
}

it.each([null, { message: "Refus" }])("paiement non confirmé : aucun effet secondaire (%j)", async (error) => {
  const result = await preparer();
  select.mockResolvedValue({ data: [], error });
  const depense = vi.fn();
  const ecriture = vi.fn();
  await expect(result.current.payerBulletin("b", depense, ecriture)).resolves.toEqual({ paye: false, comptaComplete: false });
  expect(eq).toHaveBeenCalledWith("statut", "valide");
  expect(select).toHaveBeenCalledWith("id");
  expect(depense).not.toHaveBeenCalled();
  expect(ecriture).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalled();
});

it("confirme le paiement en signalant une comptabilité incomplète", async () => {
  const result = await preparer();
  select.mockResolvedValue({ data: [{ id: "b" }], error: null });
  const depense = vi.fn(async () => "ok" as const);
  const ecriture = vi.fn(async () => false);
  await act(async () => {
    await expect(result.current.payerBulletin("b", depense, ecriture)).resolves.toEqual({ paye: true, comptaComplete: false });
  });
  expect(ecriture).toHaveBeenCalled();
  expect(invoke).toHaveBeenCalledOnce();
});

it("la validation refuse un bulletin déjà payé", async () => {
  const result = await preparer("paye");
  select.mockResolvedValue({ data: [], error: null });
  await expect(result.current.validerBulletin("b")).resolves.toBe(false);
  expect(eq).toHaveBeenCalledWith("statut", "brouillon");
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("modifié ailleurs"));
});
