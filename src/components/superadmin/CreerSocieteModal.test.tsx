import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import i18n from "@/i18n";
import { CreerSocieteModal } from "./CreerSocieteModal";

const simulation = vi.hoisted(() => ({ callSuperAdmin: vi.fn() }));
vi.mock("@/lib/superAdminApi", async (original) => ({
  ...(await original<typeof import("@/lib/superAdminApi")>()),
  callSuperAdmin: simulation.callSuperAdmin,
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }) },
}));
beforeAll(async () => { await i18n.changeLanguage("fr"); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const societe = { id: "s", slug: "test" };
const invite = { email: "a@exemple.invalid", method: "invite" };
it.each([
  ["invitation envoyée", { invited: { ...invite, email_envoye: true } }, /Un email d'invitation a été envoyé/],
  ["invitation non partie", { invited: { ...invite, email_envoye: false } }, /l'email d'invitation n'est pas parti/],
  ["compte existant", { invited: { ...invite, already_existed: true } }, /existait déjà/],
  ["création partielle", { warning: "Compte non créé" }, /Compte non créé/],
])("affiche le bon message : %s", async (_cas, reponse, attendu) => {
  simulation.callSuperAdmin.mockResolvedValue({ societe, ...reponse });
  render(<CreerSocieteModal open onOpenChange={() => {}} onCreated={() => {}} />);
  fireEvent.change(screen.getByPlaceholderText(i18n.t("creer.society_name_ph")), { target: { value: "Test" } });
  fireEvent.change(screen.getByPlaceholderText(i18n.t("creer.admin_email_ph")), { target: { value: "a@exemple.invalid" } });
  for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole("button", { name: i18n.t("creer.next") }));
  fireEvent.click(screen.getByRole("button", { name: i18n.t("creer.create_btn") }));
  const message = await screen.findByText((_texte, e) => e?.tagName === "P" && attendu.test(e.textContent ?? ""));
  expect(message).toBeInTheDocument();
  if (!/envoyé/.test(attendu.source)) expect(screen.queryByText(/a été envoyé/)).not.toBeInTheDocument();
});
