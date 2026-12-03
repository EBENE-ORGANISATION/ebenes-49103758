import type { TFunction } from "i18next";

export type ArticleContrat = { titre: string; texte: string };

export const VARIABLES_CONTRAT = [
  "employe", "poste", "qualification", "categorie", "echelon", "date_embauche",
  "date_fin", "duree", "salaire", "sursalaire", "indemnites", "num_cnss",
  "cnss_salarie", "cnss_employeur", "amu_salarie", "amu_employeur",
] as const;

const sansBalises = (texte: string) => texte.replace(/<\/?\d+>/g, "");

export function modeleParDefaut(t: TFunction): ArticleContrat[] {
  const variables: Record<string, (typeof VARIABLES_CONTRAT)[number]> = {
    qualif: "qualification", cat: "categorie", ech: "echelon", num: "num_cnss",
    cnssSal: "cnss_salarie", cnssEmp: "cnss_employeur", amuSal: "amu_salarie", amuEmp: "amu_employeur",
  };
  return Array.from({ length: 7 }, (_, index) => {
    const n = index + 1;
    const titre = t(`grh_contrat.art${n}`).replace(/^Article \d+ — /, "");
    if (n === 2) return { titre, texte: "{{duree}}" };
    const texte = sansBalises(t(`grh_contrat.art${n}_body`, { skipInterpolation: true }))
      .replace(/{{(\w+)}}/g, (jeton, nom: string) => Object.prototype.hasOwnProperty.call(variables, nom) ? `{{${variables[nom]}}}` : jeton);
    return { titre, texte: n === 3 ? texte + "{{indemnites}}" : texte };
  });
}

export function phraseDuree(t: TFunction, type: string, date: string, fin: string): string {
  const variante = type === "cdd" && fin ? "cdd" : type === "essai" ? "essai" : "cdi";
  return sansBalises(t(`grh_contrat.art2_body_${variante}`, { date, fin }));
}

export function lireModele(valeur: unknown): ArticleContrat[] | null {
  if (!Array.isArray(valeur) || valeur.length < 1 || valeur.length > 40) return null;
  const articles: ArticleContrat[] = [];
  for (const article of valeur) {
    if (!article || typeof article !== "object" || Array.isArray(article)) return null;
    const { titre, texte } = article as Partial<ArticleContrat>;
    if (typeof titre !== "string" || typeof texte !== "string"
      || [...titre].length > 200 || [...texte].length > 10000) return null;
    articles.push({ titre, texte });
  }
  // jsonb::text sépare les éléments et les propriétés par une espace.
  const json = JSON.stringify(valeur).replace(/"(?:[^"\\]|\\.)*"|[:,]/g,
    (token) => token.startsWith('"') ? token : token + " ");
  return new TextEncoder().encode(json).length <= 100000 ? articles : null;
}

export function decouperTexte(texte: string, valeurs: Readonly<Record<string, string>>) {
  return texte.split(/({{[^{}]+}})/g).filter(Boolean).map((segment) => {
    const variable = segment.slice(2, -2);
    return segment.startsWith("{{") && segment.endsWith("}}") && Object.prototype.hasOwnProperty.call(valeurs, variable)
      ? { variable, valeur: valeurs[variable] }
      : { texte: segment };
  });
}
