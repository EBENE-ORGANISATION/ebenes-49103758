import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nextProvider } from "react-i18next";
import i18n from "@/i18n";
import type { Employe } from "@/types/ebene";
import { dateFr, formatMontant, tauxPourMois } from "@/lib/ebene-utils";
import { pctTaux } from "@/lib/paie";
import { ContratGenerator } from "./ContratGenerator";

const tenant = vi.hoisted(() => ({ societeConfig: null as Record<string, unknown> | null }));
vi.mock("@/hooks/useTenant", () => ({ useTenant: () => tenant }));
vi.mock("@/hooks/useEmployeur", () => ({ useEmployeur: () => ({ nom: "Société" }) }));
vi.mock("@/hooks/data/useTauxHistorique", () => ({ useTauxHistoriqueCourant: () => [] }));

const employe: Employe = {
  id: 1, nom: "Awa", poste: "Agent", situation: "celibataire", enfants: 0, salaire: 90000,
  typeContrat: "cdd", dateEmbauche: "2026-12-03", dateFinContrat: "2026-12-31",
  qualification: "Comptable", categorie: "E2", echelon: 2, sursalaire: 10000, numCnss: "CNSS-123",
  indemniteTransport: 1000, indemniteLogement: 2000, indemniteFonction: 3000,
};

async function afficher(langue: string, fiche = employe) {
  const instance = i18n.cloneInstance({ lng: langue });
  await instance.changeLanguage(langue);
  return render(
    <I18nextProvider i18n={instance}>
      <ContratGenerator employe={fiche} societeId="societe-a" onClose={vi.fn()} />
    </I18nextProvider>,
  );
}

describe("ContratGenerator", () => {
  it.each([
    ["fr", true], ["fr", false], ["en", true], ["en", false],
  ] as const)("reproduit chaque article du contrat historique en %s (fiche complète : %s)", async (langue, complet) => {
    tenant.societeConfig = null;
    const t = i18n.getFixedT(langue);
    const fiche = complet ? employe : {
      ...employe, qualification: undefined, sursalaire: undefined, numCnss: undefined,
      indemniteTransport: undefined, indemniteLogement: undefined, indemniteFonction: undefined,
    };
    await afficher(langue, fiche);
    const aujourdHui = new Date();
    const taux = tauxPourMois([], aujourdHui.getFullYear(), aujourdHui.getMonth() + 1);
    const attendus = [
      t("grh_contrat.art1_body", {
        poste: fiche.poste, qualif: complet ? ` (${fiche.qualification})` : "", cat: fiche.categorie, ech: fiche.echelon,
      }),
      t("grh_contrat.art2_body_cdd", { date: dateFr(fiche.dateEmbauche!), fin: dateFr(fiche.dateFinContrat!) }),
      t("grh_contrat.art3_body", {
        salaire: formatMontant(fiche.salaire),
        sursalaire: complet ? t("grh_contrat.art3_sursalaire", { val: formatMontant(fiche.sursalaire!) }) : "",
      }),
      t("grh_contrat.art4_body"),
      t("grh_contrat.art5_body"),
      t("grh_contrat.art6_body", {
        num: fiche.numCnss || t("grh_contrat.cnss_to_assign"),
        cnssSal: pctTaux(taux.cnssSal), cnssEmp: pctTaux(taux.cnssEmp),
        amuSal: pctTaux(taux.amuSal), amuEmp: pctTaux(taux.amuEmp),
      }),
      t("grh_contrat.art7_body"),
    ];
    attendus.forEach((texte, index) => {
      const titre = screen.getByText(t(`grh_contrat.art${index + 1}`));
      expect(titre.nextElementSibling?.textContent).toBe(texte.replace(/<\/?\d+>/g, ""));
    });
    const liste = screen.getByText(t("grh_contrat.art3")).nextElementSibling?.nextElementSibling;
    expect(liste?.tagName).toBe("UL");
    expect(within(liste as HTMLElement).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      ...(complet ? [
        t("grh_contrat.art3_transport", { val: formatMontant(1000) }),
        t("grh_contrat.art3_logement", { val: formatMontant(2000) }),
        t("grh_contrat.art3_fonction", { val: formatMontant(3000) }),
      ] : []),
      t("grh_contrat.art3_anc"),
    ]);
    expect(screen.getByRole("button", { name: "PDF" })).toBeEnabled();
  });

  it("numérote la clause ajoutée et rend le texte, les sauts de ligne et les indemnités", async () => {
    tenant.societeConfig = {
      societe_id: "societe-a",
      modele_contrat: [
        { titre: "Emploi", texte: "{{poste}}" },
        { titre: "Clause ajoutée", texte: "{{duree}}\n<b>Texte</b>{{indemnites}}Après la liste" },
      ],
      mention_contrat: "Mention de la société",
    };
    await afficher("fr");
    const avant = screen.getByText("Article 2 — Clause ajoutée").nextElementSibling;
    expect(avant?.querySelector("strong")?.textContent).toBe("Le présent contrat prend effet le 03/12/2026 et prendra fin le 31/12/2026.");
    expect(avant?.querySelector("br")).toBeInTheDocument();
    expect(avant?.querySelector("b")).toBeNull();
    expect(avant?.textContent).toContain("<b>Texte</b>");
    const liste = avant?.nextElementSibling;
    expect(liste?.tagName).toBe("UL");
    expect(liste?.nextElementSibling).toHaveTextContent("Après la liste");
    expect(liste?.nextElementSibling?.nextElementSibling).toHaveTextContent("Mention de la société");
  });

  it("désactive les trois exports avec la configuration d’une autre société", async () => {
    tenant.societeConfig = { societe_id: "societe-b", modele_contrat: [{ titre: "Autre société", texte: "" }] };
    await afficher("fr");
    for (const name of ["Imprimer", "PDF", "Word"]) expect(screen.getByRole("button", { name })).toBeDisabled();
    expect(screen.getByText("Article 1 — Engagement")).toBeInTheDocument();
  });
});
