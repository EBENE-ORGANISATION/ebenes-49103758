import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { IconeBascule } from "./icone-bascule";

afterEach(cleanup);

it.each([false, true])("bascule les icônes quand actif vaut %s", (actif) => {
  render(<IconeBascule actif={actif} de="Copier" vers="Copié" />);
  expect(screen.getByText(actif ? "Copié" : "Copier")).toHaveClass("opacity-100");
  const inactive = screen.getByText(actif ? "Copier" : "Copié");
  expect(inactive).toHaveClass("opacity-0");
  expect(inactive).toHaveAttribute("aria-hidden", "true");
});
