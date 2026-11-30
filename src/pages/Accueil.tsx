import { useState } from "react";
import { Check, Monitor, Smartphone } from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import tableauDeBord from "@/assets/accueil/tableau-de-bord.webp";
import bulletins from "@/assets/accueil/bulletins.webp";
import journal from "@/assets/accueil/journal.webp";
import type fr from "@/i18n/locales/fr";

const WHATSAPP = "22892450840";
const EMAIL = "ebnservicess@gmail.com";
const SITE = "https://ebnservicess.com";
const PHONE = "+228 92 45 08 40";

type Contenu = typeof fr.accueil;

const largeur = "mx-auto max-w-6xl px-5 sm:px-8";
const espacement = "py-14 sm:py-20";
const titreSection = "text-balance text-2xl font-semibold tracking-tight sm:text-4xl";
const capture = "w-full h-auto rounded-lg border max-w-[732px]";
const carte = "rounded-2xl border bg-zinc-50 dark:bg-card text-card-foreground";
const ancres = ["logiciel", "modules", "reperes", "contact"] as const;
function Telechargements({ contenu, className }: { contenu: Contenu["telechargement"]; className?: string }) {
  const lien = "inline-flex items-center gap-1.5 font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm";
  return (
    <p className={`flex flex-wrap items-center gap-x-4 gap-y-2 text-sm ${className ?? ""}`}>
      <span>{contenu.titre} :</span>
      <a href="/apk" className={lien}><Smartphone className="size-4" aria-hidden="true" />{contenu.android}</a>
      <a href="/windows" className={lien}><Monitor className="size-4" aria-hidden="true" />{contenu.windows}</a>
    </p>
  );
}

const groupes = [
  { id: "gestion", modules: [3, 4, 5, 6], capture: null },
  { id: "personnel", modules: [0, 7], capture: { src: bulletins, hauteur: 497, alt: "bulletins" } },
  { id: "comptabilite", modules: [1, 2, 8], capture: { src: journal, hauteur: 523, alt: "journal" } },
] as const;

function Navigation({ liens, libelle, className }: { liens: Contenu["navigation"]; libelle: string; className: string }) {
  return (
    <nav aria-label={libelle} className={className}>
      {ancres.map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" })}
          className="rounded-sm py-1 text-sm font-medium underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4"
        >
          {liens[id]}
        </button>
      ))}
    </nav>
  );
}

export default function Accueil() {
  const [captureEtat, setCaptureEtat] = useState<"attente" | "prete" | "erreur">("attente");
  const { t } = useTranslation();
  const a = t("accueil", { returnObjects: true }) as Contenu;
  const whatsapp = `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(a.contact.message)}`;
  const lienDemo = <a href={whatsapp} target="_blank" rel="noopener">{a.contact.demo}</a>;

  async function copierEmail() {
    try {
      await navigator.clipboard.writeText(EMAIL);
      toast.success(a.contact.copie);
    } catch {
      toast.error(a.contact.erreur);
    }
  }

  return (
    <div className="min-h-screen bg-white dark:bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b bg-white dark:bg-background">
        <div className={`${largeur} flex items-center justify-between gap-2 py-3 sm:gap-4`}>
          <img src="/branding/ebene-suite-logo.svg" alt={a.marque} className="h-9 w-auto min-w-0 object-contain sm:h-11 dark:hidden" />
          <img src="/branding/ebene-suite-logo-light.svg" alt={a.marque} className="hidden h-9 w-auto min-w-0 object-contain sm:h-11 dark:block" />
          <Navigation liens={a.navigation} libelle={a.navigationPrincipale} className="ml-auto hidden items-center gap-4 lg:flex" />
          <div className="flex shrink-0 items-center gap-2">
            <Button asChild variant="outline" size="sm" className="max-sm:px-2 max-sm:text-xs">
              <Link to="/auth">{a.connexion}</Link>
            </Button>
            <Button asChild size="sm" className="max-sm:px-2 max-sm:text-xs">{lienDemo}</Button>
          </div>
        </div>
      </header>

      <main>
        <section className="bg-zinc-50 dark:bg-card">
          <div className={`${largeur} grid items-center gap-10 py-14 sm:py-20 lg:grid-cols-[1.2fr_1fr] lg:gap-12 lg:py-24`}>
            <div>
              <h1 className="text-balance text-3xl font-bold leading-tight tracking-tight sm:text-5xl">{a.titre}</h1>
              <p className="mt-5 max-w-prose leading-relaxed text-muted-foreground">{a.intro}</p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Button asChild>{lienDemo}</Button>
                <Button asChild variant="outline"><Link to="/auth">{a.connexion}</Link></Button>
              </div>
              <Telechargements contenu={a.telechargement} className="mt-6 text-muted-foreground" />
            </div>
            <img src={tableauDeBord} width={732} height={518} alt={a.captures.tableauDeBord} decoding="async"
              ref={(img) => {
                if (img?.complete) setCaptureEtat(img.naturalWidth > 0 ? "prete" : "erreur");
              }}
              onLoad={() => setCaptureEtat("prete")}
              onError={() => setCaptureEtat("erreur")}
              className={`${capture} ${captureEtat === "prete" ? "animate-revelation" : captureEtat === "attente" ? "capture-en-attente" : ""}`}
            />
          </div>
        </section>

        <section id="modules" aria-label={a.modules.libelle} className="scroll-mt-24 bg-zinc-50 dark:bg-card">
          <div className={`${largeur} ${espacement}`}>
            <h2 className={`${titreSection} max-w-2xl`}>{a.modules.titre}</h2>
            <p className="mt-4 max-w-prose text-muted-foreground">{a.modules.texte}</p>
            <div className="mt-8 space-y-8">
              {groupes.map((groupe) => (
                <div key={groupe.id} className="grid items-start gap-5 border-t pt-6 lg:grid-cols-2 lg:gap-8">
                  <div className={groupe.capture ? undefined : "lg:col-span-2"}>
                    <h3 className="text-xl font-semibold">{a.modules.groupes[groupe.id]}</h3>
                    <ul className="mt-4 grid gap-4 sm:grid-cols-2">
                      {groupe.modules.map((index) => {
                        const { titre, texte } = a.modules.items[index];
                        return (
                          <li key={titre} className="text-sm leading-relaxed">
                            <strong>{titre}</strong>
                            <p className="mt-1 text-muted-foreground">{texte}</p>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                  {groupe.capture && (
                    <img src={groupe.capture.src} width={732} height={groupe.capture.hauteur}
                      alt={a.captures[groupe.capture.alt]} loading="lazy" decoding="async" className={capture} />
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="logiciel" aria-labelledby="titre-logiciel" className="scroll-mt-24 border-y bg-zinc-50 dark:bg-card text-card-foreground">
          <div className={`${largeur} ${espacement} grid gap-8 md:grid-cols-2 md:gap-12`}>
            <div>
              <h2 id="titre-logiciel" className={titreSection}>{a.marque}</h2>
              <p className="mt-4 max-w-prose text-muted-foreground">{a.logiciel.texte}</p>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Button asChild>{lienDemo}</Button>
                <Button asChild variant="outline"><a href="/apk">{a.logiciel.android}</a></Button>
                <Button asChild variant="outline"><a href="/windows">{a.logiciel.windows}</a></Button>
              </div>
            </div>
            <ul className="space-y-4">
              {a.logiciel.atouts.map(([debut, suite]) => (
                <li key={debut} className="flex items-start gap-3 text-sm leading-relaxed">
                  <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
                  <span><strong>{debut}</strong>{suite}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className={`${largeur} ${espacement}`}>
          <h2 className={titreSection}>{a.etapes.titre}</h2>
          <ol className="mt-8 grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            {a.etapes.items.map(({ titre, texte }, index) => (
              <li key={titre} className="flex gap-3 border-t py-4">
                <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-sm font-semibold text-primary-foreground">{index + 1}</span>
                <div>
                  <h3 className="text-balance font-semibold">{titre}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{texte}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section id="reperes" aria-labelledby="titre-reperes" className="scroll-mt-24 border-t bg-zinc-50 dark:bg-card">
          <div className={`${largeur} ${espacement}`}>
            <h2 id="titre-reperes" className={titreSection}>{a.reperes.titre}</h2>
            <p className="mt-4 text-muted-foreground">{a.reperes.texte}</p>
            <div className="mt-8 grid items-start gap-5 md:grid-cols-[1.1fr_1fr]">
              <div className={`${carte} p-5 sm:p-6`}>
                <table className="w-full text-left text-sm">
                  <caption className="pb-4 text-left text-base font-semibold">{a.reperes.tableau}</caption>
                  <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th scope="col" className="pb-2">{a.reperes.cotisation}</th>
                      <th scope="col" className="pb-2 text-right">{a.reperes.taux}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {a.reperes.lignes.map(([cotisation, taux]) => (
                      <tr key={cotisation} className="border-t">
                        <th scope="row" className="py-3 pr-3 font-medium">{cotisation}</th>
                        <td className="whitespace-nowrap py-3 text-right font-semibold tabular-nums">{taux}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{a.reperes.sources}</p>
              </div>
              <aside className={`${carte} p-5 sm:p-6`}>
                <h3 className="text-balance font-semibold">{a.limites.titre}</h3>
                <ul className="mt-3 list-disc space-y-3 pl-5 text-sm leading-relaxed text-muted-foreground">
                  {a.limites.points.map((point) => <li key={point}>{point}</li>)}
                </ul>
              </aside>
            </div>
          </div>
        </section>

        <section id="contact" aria-labelledby="titre-contact" className="scroll-mt-24 bg-primary text-primary-foreground">
          <div className={`${largeur} grid items-center gap-6 py-12 sm:py-16 lg:grid-cols-2 lg:gap-10`}>
            <div>
              <h2 id="titre-contact" className={titreSection}>{a.contact.titre}</h2>
              <p className="mt-3 max-w-prose leading-relaxed">{a.contact.texte}</p>
            </div>
            <div className="flex flex-col items-start gap-3">
              <Button asChild className="bg-primary-foreground text-primary hover:bg-primary-foreground/90 focus-visible:ring-primary-foreground focus-visible:ring-offset-primary">
                <a href={whatsapp} target="_blank" rel="noopener">WhatsApp : {PHONE}</a>
              </Button>
              <div className="flex max-w-full flex-wrap items-center gap-2">
                <span className="sr-only">{a.contact.email}</span>
                <span className="select-text break-all text-sm font-medium">{EMAIL}</span>
                <Button type="button" variant="outline" size="sm" onClick={copierEmail} className="border-primary-foreground bg-transparent hover:bg-primary-foreground hover:text-primary focus-visible:ring-primary-foreground focus-visible:ring-offset-primary">
                  {a.contact.copier}
                </Button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-foreground text-background dark:border-t dark:bg-card dark:text-card-foreground">
        <div className={`${largeur} py-8 sm:py-10`}>
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div>
              <p className="font-semibold">{a.marque}</p>
              <p className="mt-1 text-sm">{a.lieu}</p>
              <Telechargements contenu={a.telechargement} className="mt-4" />
            </div>
            <Navigation liens={a.navigation} libelle={a.navigationPied} className="flex flex-wrap gap-x-5 gap-y-1" />
          </div>
          <p className="mt-6 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <span>{a.droits}</span>
            <a href={`${SITE}/confidentialite`} target="_blank" rel="noopener" className="underline-offset-2 hover:underline">{t("auth_page.confidentialite")}</a>
            <a href={`${SITE}/cgu`} target="_blank" rel="noopener" className="underline-offset-2 hover:underline">{t("auth_page.cgu")}</a>
          </p>
        </div>
      </footer>
    </div>
  );
}
