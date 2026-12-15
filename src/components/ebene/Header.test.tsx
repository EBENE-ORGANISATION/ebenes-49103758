import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { Header } from "./Header";

vi.mock("@/hooks/data/useCabinet", () => ({ useCabinet: () => ({}) }));
vi.mock("@/hooks/useTenant", () => ({ useTenant: () => ({}) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ roles: [], canFeature: () => false }) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (cle: string) => cle }) }));
vi.mock("@/components/LanguageSwitcher", () => ({ LanguageSwitcher: () => null }));
vi.mock("@/components/ActiviteSwitcher", () => ({ ActiviteSwitcher: () => null }));
vi.mock("@/components/SocieteSwitcher", () => ({ SocieteSwitcher: () => null }));

it("ouvre la procédure de suppression depuis le menu sans privilèges", async () => {
  const ouvrir = vi.spyOn(window, "open").mockReturnValue(null);
  render(<MemoryRouter>
    <Header onExport={vi.fn()} onImport={vi.fn()} onShowRecap={vi.fn()} onShowArchives={vi.fn()} />
  </MemoryRouter>);
  fireEvent.keyDown(screen.getByRole("button", { name: "Menu" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "common.supprimer_compte" }));
  expect(ouvrir).toHaveBeenCalledWith("https://ebnservicess.com/confidentialite#section-11", "_blank", "noopener");
  ouvrir.mockRestore();
});
