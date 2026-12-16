import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { HashRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import Accueil from "./Accueil";

beforeEach(async () => {
  window.history.replaceState(null, "", "#/");
  await i18n.changeLanguage("fr");
});

afterEach(cleanup);

function RouteCourante() {
  const { pathname, hash } = useLocation();
  return <output data-testid="route">{pathname}{hash}</output>;
}

function monter() {
  return render(<HashRouter><Accueil /><RouteCourante /></HashRouter>);
}

describe("Accueil", () => {
  it("révèle la capture chargée et retire le masque en cas d’erreur", () => {
    monter();
    const image = screen.getByRole("img", { name: /Tableau de bord.*chiffre d'affaires/ });
    expect(image).toHaveClass("capture-en-attente");
    fireEvent.load(image);
    expect(image).toHaveClass("animate-revelation");
    fireEvent.error(image);
    expect(image).not.toHaveClass("capture-en-attente");
    expect(image).not.toHaveClass("animate-revelation");
  });

  it.each([
    ["fr", "Demander une démo", "Nous contacter", "Bonjour, je souhaite une démonstration d'Ébène Suite."],
    ["en", "Request a demo", "Contact us", "Hello, I would like a demo of Ébène Suite."],
  ])("ouvre WhatsApp avec le message encodé en %s", async (langue, libelle, nous, message) => {
    await i18n.changeLanguage(langue);
    monter();
    const demos = screen.getAllByRole("link", { name: libelle });
    expect(demos).toHaveLength(3);
    const contact = screen.getByRole("link", { name: nous });
    expect(contact).toHaveAttribute("href", "https://wa.me/22890361313");
    demos.forEach((lien) => expect(lien).toHaveAttribute("href", `https://wa.me/22890361313?text=${encodeURIComponent(message)}`));
    for (const lien of [...demos, contact]) {
      expect(lien).toHaveAttribute("target", "_blank");
      expect(lien).toHaveAttribute("rel", "noopener");
    }
  });

  it("dirige les deux liens de connexion vers #/auth", () => {
    monter();
    const liens = screen.getAllByRole("link", { name: "Se connecter" });
    expect(liens).toHaveLength(2);
    liens.forEach((lien) => expect(lien).toHaveAttribute("href", "#/auth"));
  });

  it.each(["fr", "en"])("évite les mentions de tarifs et de conseil en %s", async (langue) => {
    await i18n.changeLanguage(langue);
    expect(monter().container.textContent).not.toMatch(/\b(FCFA|prix|tarifs?|abonnements?|conseillers?|cabinet-conseil|pricing|subscriptions?|advis[eo]rs?)\b/i);
  });

  it("affiche les quatre taux de cotisation", () => {
    monter();
    const lignes = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(lignes.map((ligne) => within(ligne).getByRole("cell").textContent)).toEqual([
      "4 %", "17,5 %", "5 %", "5 %",
    ]);
  });

  it.each([
    ["fr", /Tableau de bord.*chiffre d'affaires/, /bulletins de paie du mois/, /Journal comptable.*écriture de paie/],
    ["en", /Dashboard.*revenue/, /monthly payslips/, /Accounting journal.*payroll entry/],
  ] as const)("affiche trois captures avec des alternatives en %s", async (langue, ...alternatives) => {
    await i18n.changeLanguage(langue);
    monter();
    const captures = screen.getByRole("main").querySelectorAll("img");
    expect(captures).toHaveLength(3);
    alternatives.forEach((alternative, index) => {
      expect(captures[index]).toHaveAccessibleName(alternative);
    });
  });

  it.each([
    ["fr", /^(Les modules|Le logiciel|Repères)$/i],
    ["en", /^(The modules|The software|At a glance)$/i],
  ] as const)("retire les anciens surtitres en %s", async (langue, surtitres) => {
    await i18n.changeLanguage(langue);
    monter();
    expect(screen.queryAllByText(surtitres)).toHaveLength(0);
    expect(screen.queryAllByText(/^accueil\..*surtitre$/)).toHaveLength(0);
  });

  it("propose les téléchargements Android et Windows", () => {
    monter();
    for (const [nom, chemin] of [["Android (.apk)", "/apk"], ["Windows (.exe)", "/windows"]]) {
      const liens = screen.getAllByRole("link", { name: nom });
      expect(liens).toHaveLength(2);
      liens.forEach((lien) => expect(lien).toHaveAttribute("href", chemin));
    }
  });

  it("fait défiler jusqu’aux modules sans changer la route", () => {
    monter();
    const cible = document.getElementById("modules");
    if (!cible) throw new Error("Section modules introuvable");
    const scrollIntoView = vi.fn();
    Object.defineProperty(cible, "scrollIntoView", { value: scrollIntoView });
    const entete = screen.getByRole("banner");
    fireEvent.click(within(entete).getByRole("button", { name: "Modules" }));
    expect(scrollIntoView).toHaveBeenCalledOnce();
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth" });
    expect(window.location.hash).toBe("#/");
    expect(screen.getByTestId("route")).toHaveTextContent(/^\/$/);
  });
});
