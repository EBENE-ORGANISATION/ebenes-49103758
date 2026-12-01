// Ventes reliées au stock — module pur. Décision du 8 octobre 2026 : les
// articles d'une facture sortent du stock à sa validation (refus si le stock
// est insuffisant) ; l'annulation de la facture les remet en stock.
import type { Article, LignePrestation } from "@/types/ebene";

/** Quantités vendues par article (lignes reliées au stock seulement). */
export const quantitesParArticle = (lignes: LignePrestation[]): Map<number, number> => {
  const q = new Map<number, number>();
  for (const l of lignes) {
    if (!l.articleId || !(l.quantite && l.quantite > 0)) continue;
    q.set(l.articleId, (q.get(l.articleId) ?? 0) + l.quantite);
  }
  return q;
};

export interface ManqueStock {
  articleId: number;
  designation: string;
  demande: number;
  disponible: number;
}

/** Articles dont le stock ne couvre pas la facture. */
export const manquesStock = (
  lignes: LignePrestation[],
  articles: Pick<Article, "id" | "designation" | "stock">[],
): ManqueStock[] =>
  [...quantitesParArticle(lignes)].flatMap(([articleId, demande]) => {
    const a = articles.find((x) => x.id === articleId);
    return a && demande > a.stock
      ? [{ articleId, designation: a.designation, demande, disponible: a.stock }]
      : [];
  });

export const messageManques = (manques: ManqueStock[]): string =>
  "Stock insuffisant pour valider la facture : " +
  manques.map((m) => `${m.designation} (${m.disponible} disponible(s), ${m.demande} facturé(s))`).join(", ") +
  ". Enregistrez d'abord l'entrée en stock.";
