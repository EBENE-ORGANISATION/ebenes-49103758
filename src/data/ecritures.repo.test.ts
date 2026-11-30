import { expect, it, vi } from "vitest";
import { ecritures } from "./ecritures.repo";

const requete = vi.hoisted(() => ({
  eq: vi.fn().mockReturnThis(),
  update: vi.fn().mockReturnThis(),
  delete: vi.fn().mockReturnThis(),
  select: vi.fn().mockResolvedValue({ data: [], error: null }),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => requete } }));

it.each([
  ["update", () => ecritures.update(1, { statut: "valide" }, "societe")],
  ["remove", () => ecritures.remove(1, "societe")],
] as const)("%s échoue lorsque zéro ligne est retournée", async (_, mutation) => {
  requete.select.mockClear();
  await expect(mutation()).rejects.toThrow("Écriture introuvable ou déjà modifiée");
  expect(requete.select).toHaveBeenCalledWith("id");
});
