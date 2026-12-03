import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { decouperTexte, lireModele, modeleParDefaut, phraseDuree } from "./modeleContrat";

const t = i18n.getFixedT("fr");

describe("modèle de contrat", () => {
  it("reprend les sept articles existants avec les variables du poste et de la durée", () => {
    const articles = modeleParDefaut(t);
    expect(articles).toHaveLength(7);
    expect(articles[0].titre).toBe("Engagement");
    expect(articles[0].texte).toContain("{{poste}}");
    expect(articles[1].texte).toBe("{{duree}}");
  });

  it("découpe les variables connues, inconnues et accolées", () => {
    expect(decouperTexte("Poste : {{poste}}{{nom}} {{xxx}}", { poste: "Agent", nom: "Awa" })).toEqual([
      { texte: "Poste : " },
      { variable: "poste", valeur: "Agent" },
      { variable: "nom", valeur: "Awa" },
      { texte: " " },
      { texte: "{{xxx}}" },
    ]);
  });

  it.each([
    ["cdd", "31/12/2026", "cdd"],
    ["cdd", "", "cdi"],
    ["essai", "", "essai"],
    ["cdi", "", "cdi"],
    ["stage", "", "cdi"],
    ["interim", "", "cdi"],
  ])("choisit la phrase de durée pour %s avec date de fin %s", (type, fin, variante) => {
    const date = "01/12/2026";
    const attendu = t(`grh_contrat.art2_body_${variante}`, { date, fin }).replace(/<\/?1>/g, "");
    expect(phraseDuree(t, type, date, fin)).toBe(attendu);
  });

  it.each([{}, [], [{}], [null], [{ titre: 1, texte: "b" }], [{ titre: "a" }]])("rejette le modèle invalide %#", (valeur) => {
    expect(lireModele(valeur)).toBeNull();
  });

  it("compte les points de code et mesure les octets du JSON", () => {
    const titre = "é".repeat(199) + String.fromCodePoint(0x1f600);
    expect(lireModele([{ titre, texte: "" }])).toEqual([{ titre, texte: "" }]);
    expect(lireModele([{ titre: titre + "é", texte: "" }])).toBeNull();
    const texte = "é".repeat(9999);
    expect(lireModele(Array.from({ length: 4 }, () => ({ titre: "", texte })))).not.toBeNull();
    expect(lireModele(Array.from({ length: 5 }, () => ({ titre: "", texte })))).toBeNull();
  });
});
