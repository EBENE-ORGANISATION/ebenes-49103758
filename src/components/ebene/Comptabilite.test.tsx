import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { TAUX_DEFAUT, type MoisData } from "@/types/ebene";
import { Comptabilite } from "./Comptabilite";

vi.mock("@/hooks/useTenant", () => ({ useTenant: () => ({ currentSociete: null }) }));
vi.mock("@/hooks/data/useActivites", () => ({ useActivites: () => ({ activitesActives: [] }) }));
vi.mock("@/hooks/useActiviteFilter", () => ({ useActiviteFilter: () => ({ currentActiviteId: null }) }));
vi.mock("@/hooks/usePeutValider", () => ({ usePeutValider: () => () => true, MESSAGE_QUATRE_YEUX: "" }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const data: MoisData = {
  transactions: [], factures: [], primes: {},
  ecritures: [{ id: 1, journal: "OD", numeroPiece: "OD-1", libelle: "Test", statut: "brouillon", lignes: [] }],
};
const props = { data, annee: 2026, mois: 1, employes: [], taux: TAUX_DEFAUT };
const ouvrirOnglet = (nom: RegExp) => fireEvent.mouseDown(screen.getByRole("tab", { name: nom }), { button: 0, ctrlKey: false });

it.each([false, true])("attend le résultat de la validation (%s)", async (succes) => {
  let terminer!: (ok: boolean) => void;
  const reponse = new Promise<boolean>((resolve) => { terminer = resolve; });
  const onValiderEcriture = vi.fn(() => reponse);
  render(<Comptabilite {...props} isChefCompta onValiderEcriture={onValiderEcriture} />);
  ouvrirOnglet(/Journal/);
  fireEvent.click(screen.getByRole("button", { name: "Valider" }));
  expect(onValiderEcriture).toHaveBeenCalledWith(1);
  expect(toast.success).not.toHaveBeenCalled();
  await act(async () => terminer(succes));
  if (succes) expect(toast.success).toHaveBeenCalledWith("Écriture validée");
  else expect(toast.success).not.toHaveBeenCalled();
});

it("conserve la saisie guidée après un refus du serveur", async () => {
  let terminer!: (ok: boolean) => void;
  const reponse = new Promise<boolean>((resolve) => { terminer = resolve; });
  const onAddEcriture = vi.fn(() => reponse);
  render(<Comptabilite {...props} onAddEcriture={onAddEcriture} />);
  ouvrirOnglet(/Saisie/);
  fireEvent.click(screen.getByRole("button", { name: "Saisie guidée" }));
  fireEvent.click(screen.getAllByRole("button", { name: /vente/i })[0]);
  const montant = screen.getByRole("spinbutton");
  fireEvent.change(montant, { target: { value: "1000" } });
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(onAddEcriture).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "Enregistrement…" })).toBeDisabled();
  await act(async () => terminer(false));
  expect(montant).toBeVisible();
  expect(montant).toHaveValue(1000);
  expect(screen.getByRole("button", { name: "Enregistrer" })).toBeEnabled();
  expect(toast.success).not.toHaveBeenCalled();
});
