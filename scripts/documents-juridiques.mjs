// Produit les pages publiques des documents juridiques à partir des sources
// Markdown de docs/juridique : public/confidentialite.html et public/cgu.html.
// Chaque version est aussi archivée sous public/juridique/<VERSION>/ : c'est
// l'adresse que présente la case d'acceptation (preuve du texte accepté).
// VERSION doit être égale à public.version_cgu() (migration SQL) : en cas de
// modification importante, changer les deux et republier.
// Usage : node scripts/documents-juridiques.mjs
// Convertisseur volontairement minimal : titres, paragraphes, listes (2 niveaux),
// tableaux, gras, italique et règles horizontales — ce qu'utilisent les sources.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const VERSION = "2026-11-28";

const DOCS = [
  { source: "docs/juridique/politique-confidentialite.md", cible: "public/confidentialite.html", autre: ["cgu", "Conditions générales d'utilisation"] },
  { source: "docs/juridique/cgu.md", cible: "public/cgu.html", autre: ["confidentialite", "Politique de confidentialité"] },
];

const echapper = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const enLigne = (s) =>
  echapper(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/\b(ebnservicess@gmail\.com)\b/g, '<a href="mailto:$1">$1</a>');

function versHtml(md) {
  const lignes = md.replace(/\r/g, "").split("\n");
  const html = [];
  let i = 0;
  while (i < lignes.length) {
    const l = lignes[i];
    if (!l.trim()) { i++; continue; }
    const titre = /^(#{1,3}) (.*)$/.exec(l);
    if (titre) {
      const n = titre[1].length;
      const numero = /^(\d+)\. /.exec(titre[2]);
      const id = numero ? ` id="section-${numero[1]}"` : "";
      html.push(`<h${n}${id}>${enLigne(titre[2])}</h${n}>`);
      i++;
      continue;
    }
    if (/^---+$/.test(l.trim())) { html.push("<hr>"); i++; continue; }
    if (l.startsWith("|")) {
      const rangs = [];
      while (i < lignes.length && lignes[i].startsWith("|")) rangs.push(lignes[i++]);
      const cellules = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => enLigne(c.trim()));
      const [entete, , ...corps] = rangs;
      html.push(
        "<div class=\"tableau\"><table><thead><tr>" + cellules(entete).map((c) => `<th>${c}</th>`).join("") + "</tr></thead><tbody>" +
          corps.map((r) => "<tr>" + cellules(r).map((c) => `<td>${c}</td>`).join("") + "</tr>").join("") +
          "</tbody></table></div>",
      );
      continue;
    }
    if (/^\s*- /.test(l)) {
      const items = [];
      while (i < lignes.length && /^\s*- /.test(lignes[i])) {
        const imbrique = /^\s{2,}- /.test(lignes[i]);
        const texte = enLigne(lignes[i].replace(/^\s*- /, ""));
        if (imbrique && items.length) items[items.length - 1].enfants.push(texte);
        else items.push({ texte, enfants: [] });
        i++;
      }
      html.push("<ul>" + items.map((it) => `<li>${it.texte}${it.enfants.length ? "<ul>" + it.enfants.map((e) => `<li>${e}</li>`).join("") + "</ul>" : ""}</li>`).join("") + "</ul>");
      continue;
    }
    const para = [];
    while (i < lignes.length && lignes[i].trim() && !/^(#|\||\s*- |---)/.test(lignes[i])) para.push(lignes[i++]);
    html.push(`<p>${enLigne(para.join(" "))}</p>`);
  }
  return html.join("\n");
}

const STYLE = `
:root{color-scheme:light dark;--fond:#fbfaf8;--texte:#1f1b18;--doux:#6b625c;--ligne:#e4ded8;--accent:#7a2e2a}
@media (prefers-color-scheme:dark){:root{--fond:#171412;--texte:#ece7e2;--doux:#a99f97;--ligne:#3a332e;--accent:#e0a39c}}
*{box-sizing:border-box}body{margin:0;background:var(--fond);color:var(--texte);font:16px/1.6 Poppins,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:52rem;margin:0 auto;padding:2rem 1.25rem 4rem}
nav{display:flex;flex-wrap:wrap;gap:.5rem 1.25rem;font-size:.9rem;margin-bottom:2rem}
a{color:var(--accent)}h1{font-size:1.9rem;line-height:1.25;margin:.5rem 0 .25rem}
h2{font-size:1.2rem;margin:2.25rem 0 .5rem;padding-top:1rem;border-top:1px solid var(--ligne)}
.tableau{overflow-x:auto;margin:1rem 0}table{border-collapse:collapse;width:100%;font-size:.92rem}
th,td{border:1px solid var(--ligne);padding:.5rem .65rem;text-align:left;vertical-align:top}th{background:color-mix(in srgb,var(--ligne) 45%,transparent)}
ul{padding-left:1.3rem}li{margin:.25rem 0}hr{border:0;border-top:1px solid var(--ligne);margin:2rem 0}
footer{margin-top:3rem;font-size:.85rem;color:var(--doux)}
@media print{nav,.imprimer{display:none}body{background:#fff;color:#000;font-size:11pt}main{max-width:none;padding:0}h2{break-after:avoid}tr{break-inside:avoid}a{color:#000}}
`;

mkdirSync(`public/juridique/${VERSION}`, { recursive: true });
for (const doc of DOCS) {
  const md = readFileSync(doc.source, "utf8");
  const titre = /^# (.*)$/m.exec(md)[1];
  const page = (prefixe) => `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${echapper(titre)}</title>
<meta name="description" content="${echapper(titre)} — EBENE SERVICES, Lomé (Togo).">
<link rel="icon" href="/favicon.png">
<style>${STYLE}</style>
</head>
<body>
<main>
<nav aria-label="Documents"><a href="/">← Ébène Suite</a><a href="${prefixe}/${doc.autre[0]}">${doc.autre[1]}</a></nav>
${versHtml(md)}
<footer>EBENE SERVICES — SARLU — RCCM TG-LFW-01-2026-B13-00075 — Adawlato, Lomé (Togo) — <a href="mailto:ebnservicess@gmail.com">ebnservicess@gmail.com</a></footer>
</main>
</body>
</html>
`;
  const archive = doc.cible.replace("public/", `public/juridique/${VERSION}/`);
  writeFileSync(doc.cible, page(""));
  writeFileSync(archive, page(`/juridique/${VERSION}`));
  console.log(`${doc.source} → ${doc.cible}, ${archive}`);
}
