import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { EcritureComptable } from "@/types/ebene";
import { JournalEcritures } from "./JournalEcritures";

vi.mock("@/hooks/usePeutValider", () => ({ usePeutValider: () => () => true, MESSAGE_QUATRE_YEUX: "" }));
afterEach(cleanup);

const ecritures: EcritureComptable[] = [1, 2].map((id) => ({
  id, numeroPiece: `OD-${id}`, journal: "OD", libelle: `Écriture ${id}`,
  statut: "brouillon", lignes: [{ id: 1, compte: "521", intitule: `Ligne ${id}`, debit: 0, credit: 0 }],
}));

const declencheur = (id: number) => screen.getByRole("button", { name: new RegExp(`OD-${id}`) });
const actions = (id: number) => {
  const entete = within(declencheur(id).parentElement!);
  return ["Valider", "Rejeter", "Supprimer"].map((nom) => entete.getByRole("button", { name: nom }));
};

it("ouvre et referme le détail depuis un bouton natif accessible au clavier", () => {
  render(<JournalEcritures ecritures={ecritures} />);
  const bouton = declencheur(1);
  expect(bouton).toBeInstanceOf(HTMLButtonElement);
  expect(bouton).toHaveAttribute("type", "button");
  bouton.focus();
  expect(bouton).toHaveFocus();
  fireEvent.click(bouton, { detail: 0 });
  expect(bouton).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText("Ligne 1")).toBeVisible();
  fireEvent.click(bouton);
  expect(bouton).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText("Ligne 1")).toBeNull();
});

it("referme le premier détail à l’ouverture du second", () => {
  render(<JournalEcritures ecritures={ecritures} />);
  fireEvent.click(declencheur(1));
  fireEvent.click(declencheur(2));
  expect(screen.queryByText("Ligne 1")).toBeNull();
  expect(screen.getByText("Ligne 2")).toBeVisible();
});

function attendre() {
  let terminer!: () => void;
  const promise = new Promise<void>((resolve) => { terminer = resolve; });
  return { promise, terminer };
}

it("verrouille indépendamment chaque écriture sans ouvrir son détail", async () => {
  const premiere = attendre();
  const deuxieme = attendre();
  const onValider = vi.fn().mockReturnValueOnce(premiere.promise).mockReturnValueOnce(deuxieme.promise);
  render(<JournalEcritures ecritures={ecritures} isChefCompta onValider={onValider}
    onRejeter={vi.fn()} onSupprimer={vi.fn()} />);
  const actions1 = actions(1);
  const actions2 = actions(2);
  fireEvent.click(actions1[0]);
  expect(onValider).toHaveBeenCalledWith(1);
  expect(declencheur(1)).toHaveAttribute("aria-expanded", "false");
  actions1.forEach((action) => expect(action).toBeDisabled());
  expect(actions1[0].querySelector(".animate-spin")).toBeInTheDocument();
  actions2.forEach((action) => expect(action).toBeEnabled());
  fireEvent.click(actions2[0]);
  actions2.forEach((action) => expect(action).toBeDisabled());
  await act(async () => premiere.terminer());
  actions1.forEach((action) => expect(action).toBeEnabled());
  actions2.forEach((action) => expect(action).toBeDisabled());
  await act(async () => deuxieme.terminer());
  actions2.forEach((action) => expect(action).toBeEnabled());
});
