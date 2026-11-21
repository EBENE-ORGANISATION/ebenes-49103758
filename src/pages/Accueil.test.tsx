import { cleanup, render, screen } from "@testing-library/react";
import { HashRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import Accueil from "./Accueil";

beforeEach(async () => {
  await i18n.changeLanguage("fr");
});

afterEach(cleanup);

function monter() {
  return render(<HashRouter><Accueil /></HashRouter>);
}

describe("Accueil", () => {
  it.each([
    ["fr", "Demander une démonstration", "Bonjour, je souhaite une démonstration d'Ébène Suite."],
    ["en", "Request a demo", "Hello, I would like a demo of Ébène Suite."],
  ])("ouvre WhatsApp avec le message encodé en %s", async (langue, libelle, message) => {
    await i18n.changeLanguage(langue);
    monter();
    const lien = screen.getByRole("link", { name: libelle });
    expect(lien).toHaveAttribute("href", `https://wa.me/22892450840?text=${encodeURIComponent(message)}`);
    expect(lien).toHaveAttribute("target", "_blank");
    expect(lien).toHaveAttribute("rel", "noopener");
  });

  it("dirige les deux liens de connexion vers #/auth", () => {
    monter();
    const liens = screen.getAllByRole("link", { name: "Se connecter" });
    expect(liens).toHaveLength(2);
    liens.forEach((lien) => expect(lien).toHaveAttribute("href", "#/auth"));
  });

  it.each(["fr", "en"])("présente l’application sans mentions commerciales en %s", async (langue) => {
    await i18n.changeLanguage(langue);
    expect(monter().container.textContent).not.toMatch(/\b(FCFA|prix|tarifs?|abonnements?|pricing|subscriptions?)\b/i);
  });
});
