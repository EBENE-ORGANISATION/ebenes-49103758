import { describe, it, expect } from "vitest";
import { manquesStock, quantitesParArticle } from "./venteStock";

const lignes = [
  { description: "Ramette A4", montant: 30000, articleId: 1, quantite: 10, prixUnitaire: 3000 },
  { description: "Pose", montant: 50000 },
  { description: "Ramette A4 (suite)", montant: 6000, articleId: 1, quantite: 2, prixUnitaire: 3000 },
  { description: "Stylos", montant: 5000, articleId: 2, quantite: 50, prixUnitaire: 100 },
];
const articles = [
  { id: 1, designation: "Ramette A4", stock: 12, prixAchat: 2500 },
  { id: 2, designation: "Stylos", stock: 20, prixAchat: 60 },
];

describe("ventes reliées au stock", () => {
  it("additionne les quantités par article, ignore les prestations", () => {
    expect([...quantitesParArticle(lignes)]).toEqual([[1, 12], [2, 50]]);
  });

  it("signale les articles dont le stock ne couvre pas la facture", () => {
    expect(manquesStock(lignes, articles)).toEqual([{ articleId: 2, designation: "Stylos", demande: 50, disponible: 20 }]);
  });

  it("ignore les articles absents du cache", () => {
    expect(manquesStock(lignes, articles.slice(0, 1))).toEqual([]);
  });
});
