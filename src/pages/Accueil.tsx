import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type fr from "@/i18n/locales/fr";

const WHATSAPP = "22892450840";
const EMAIL = "ebnservicess@gmail.com";
const PHONE = "+228 92 45 08 40";

const largeur = "mx-auto max-w-6xl px-5 sm:px-8";

function Section({ titre, texte, children }: { titre: string; texte?: string; children: ReactNode }) {
  return (
    <section className="border-t py-10 sm:py-14">
      <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{titre}</h2>
      {texte && <p className="mt-3 max-w-prose text-muted-foreground">{texte}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

function Descriptions({ items, className }: { items: { titre: string; texte: string }[]; className?: string }) {
  return (
    <ul className={className}>
      {items.map(({ titre, texte }) => (
        <li key={titre}>
          <h3 className="font-semibold">{titre}</h3>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{texte}</p>
        </li>
      ))}
    </ul>
  );
}

export default function Accueil() {
  const { t } = useTranslation();
  const a = t("accueil", { returnObjects: true }) as typeof fr.accueil;
  const whatsapp = `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(a.contact.message)}`;

  async function copierEmail() {
    try {
      await navigator.clipboard.writeText(EMAIL);
      toast.success(a.contact.copie);
    } catch {
      toast.error(a.contact.erreur);
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b">
        <div className={`${largeur} flex items-center justify-between gap-3 py-4`}>
          <img src="/branding/ebene-suite-logo.svg" alt={a.marque} className="h-8 w-auto min-w-0 dark:hidden" />
          <img src="/branding/ebene-suite-logo-light.svg" alt={a.marque} className="hidden h-8 w-auto min-w-0 dark:block" />
          <Button asChild variant="outline" className="shrink-0">
            <Link to="/auth">{a.connexion}</Link>
          </Button>
        </div>
      </header>

      <main>
        <section className="bg-muted/50">
          <div className={`${largeur} py-12 sm:py-20`}>
            <h1 className="max-w-3xl text-balance text-3xl font-bold leading-tight tracking-tight sm:text-5xl">{a.titre}</h1>
            <p className="mt-5 max-w-3xl leading-relaxed text-muted-foreground sm:text-lg">{a.intro}</p>
            <div className="mt-7 flex flex-col gap-3 sm:flex-row">
              <Button asChild size="lg">
                <a href={whatsapp} target="_blank" rel="noopener">{a.contact.demo}</a>
              </Button>
              <Button asChild size="lg" variant="outline">
                <Link to="/auth">{a.connexion}</Link>
              </Button>
            </div>
            <ul className="mt-8 grid gap-2 border-t pt-5 text-sm text-muted-foreground sm:grid-cols-2 lg:grid-cols-4">
              {a.reperes.map((repere) => <li key={repere}>{repere}</li>)}
            </ul>
          </div>
        </section>

        <div className={largeur}>
          <Section titre={a.probleme.titre} texte={a.probleme.texte}>
            <div className="space-y-3 rounded-lg border bg-card p-5 text-card-foreground sm:p-6">
              <h3 className="font-semibold">{a.probleme.exemple}</h3>
              <p className="flex flex-wrap items-center gap-2 text-sm">
                {a.probleme.flux.map((texte, index) => (
                  <span key={index} className={index % 2 === 0 ? "rounded-md bg-primary/10 px-2 py-1 font-medium" : "text-muted-foreground"}>{texte}</span>
                ))}
              </p>
              <p className="text-sm leading-relaxed text-muted-foreground">{a.probleme.resultat}</p>
            </div>
          </Section>

          <Section titre={a.profils.titre} texte={a.profils.texte}>
            <Descriptions items={a.profils.items} className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3" />
          </Section>

          <Section titre={a.modules.titre} texte={a.modules.texte}>
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {a.modules.items.map(({ titre, pour, points }) => (
                <li key={titre} className="rounded-lg border bg-card p-5 text-card-foreground">
                  <h3 className="font-semibold">{titre}</h3>
                  <p className="mt-1 text-sm font-medium">{pour}</p>
                  <ul className="mt-3 list-disc space-y-1 pl-5 text-sm leading-relaxed text-muted-foreground">
                    {points.map((point) => <li key={point}>{point}</li>)}
                  </ul>
                </li>
              ))}
            </ul>
          </Section>

          <Section titre={a.etapes.titre} texte={a.etapes.texte}>
            <ol className="divide-y border-y">
              {a.etapes.items.map(({ titre, texte }, index) => (
                <li key={titre} className="flex gap-4 py-4">
                  <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">{index + 1}</span>
                  <div>
                    <h3 className="font-semibold">{titre}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{texte}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Section>

          <Section titre={a.benefices.titre}>
            <table role="table" aria-label={a.benefices.titre} className="w-full border-collapse text-left text-sm">
              <thead role="rowgroup" className="max-sm:sr-only">
                <tr role="row">
                  {a.benefices.colonnes.map((colonne) => <th key={colonne} role="columnheader" scope="col" className="border-b p-3">{colonne}</th>)}
                </tr>
              </thead>
              <tbody role="rowgroup" className="max-sm:block">
                {a.benefices.lignes.map(([benefice, avant, apres]) => (
                  <tr key={benefice} role="row" className="border-b max-sm:grid max-sm:gap-2 max-sm:py-3">
                    <th role="rowheader" scope="row" className="align-top font-semibold sm:p-3">{benefice}</th>
                    {[avant, apres].map((texte, index) => (
                      <td key={texte} role="cell" className="align-top leading-relaxed text-muted-foreground sm:p-3">
                        <span aria-hidden="true" className="block font-medium text-foreground sm:hidden">{a.benefices.colonnes[index + 1]}</span>
                        {texte}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>

          <div className="grid sm:grid-cols-2 sm:gap-8">
            <Section titre={a.securite.titre}>
              <Descriptions items={a.securite.items} className="space-y-4" />
            </Section>
            <Section titre={a.utilisation.titre}>
              <Descriptions items={a.utilisation.items} className="space-y-4" />
              <div className="mt-5 flex flex-col flex-wrap gap-2 sm:flex-row">
                <Button asChild variant="outline"><a href="/apk">{a.utilisation.android}</a></Button>
                <Button asChild variant="outline"><a href="/windows">{a.utilisation.windows}</a></Button>
              </div>
            </Section>
          </div>

          <Section titre={a.limites.titre}>
            <ul className="list-disc space-y-2 rounded-r-lg border-l-4 border-primary bg-muted py-4 pl-9 pr-4 text-sm leading-relaxed">
              {a.limites.points.map((point) => <li key={point}>{point}</li>)}
            </ul>
          </Section>

          <Section titre={a.contact.titre}>
            <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:gap-8">
              <Button asChild>
                <a href={whatsapp} target="_blank" rel="noopener">WhatsApp · {PHONE}</a>
              </Button>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">{a.contact.email}</span>
                <span className="select-text break-all text-sm font-medium">{EMAIL}</span>
                <Button type="button" variant="outline" size="sm" onClick={copierEmail}>{a.contact.copier}</Button>
              </div>
            </div>
          </Section>
        </div>
      </main>

      <footer className="border-t bg-muted/50">
        <div className={`${largeur} space-y-2 py-8`}>
          <p className="font-semibold">{a.marque}</p>
          <p className="text-sm text-muted-foreground">{a.pied}</p>
        </div>
      </footer>
    </div>
  );
}
