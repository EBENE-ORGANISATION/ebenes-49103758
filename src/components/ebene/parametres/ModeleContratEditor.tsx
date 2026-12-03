import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { VARIABLES_CONTRAT, type ArticleContrat } from "@/lib/modeleContrat";

interface Props {
  articles: ArticleContrat[];
  disabled: boolean;
  onChange: (articles: ArticleContrat[] | null) => void;
}

export function ModeleContratEditor({ articles, disabled, onChange }: Props) {
  const { t } = useTranslation();
  const champs = useRef<Array<HTMLTextAreaElement | null>>([]);
  const actif = useRef(0);
  const modifier = (index: number, champ: keyof ArticleContrat, valeur: string) => {
    onChange(articles.map((article, i) => i === index ? { ...article, [champ]: valeur } : article));
  };
  const deplacer = (index: number, destination: number) => {
    const suivants = [...articles];
    [suivants[index], suivants[destination]] = [suivants[destination], suivants[index]];
    actif.current = destination;
    onChange(suivants);
  };
  const inserer = (nom: string) => {
    const index = Math.min(actif.current, articles.length - 1);
    const champ = champs.current[index];
    if (!champ) return;
    const jeton = `{{${nom}}}`;
    const debut = champ.selectionStart;
    modifier(index, "texte", champ.value.slice(0, debut) + jeton + champ.value.slice(champ.selectionEnd));
    requestAnimationFrame(() => {
      champ.focus();
      champ.setSelectionRange(debut + jeton.length, debut + jeton.length);
    });
  };

  return (
    <Card className="p-5 space-y-4">
      <h2 className="font-bold">{t("modele_contrat.titre")}</h2>
      <fieldset disabled={disabled} className="space-y-4">
        {articles.map(({ titre, texte }, index) => (
          <div key={index} className="space-y-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium">{t("modele_contrat.article", { n: index + 1 })}</h3>
              <div className="flex gap-1">
                <Button variant="outline" size="icon" disabled={index === 0} onClick={() => deplacer(index, index - 1)} aria-label={t("modele_contrat.monter")}>
                  <ArrowUp className="size-4" />
                </Button>
                <Button variant="outline" size="icon" disabled={index === articles.length - 1} onClick={() => deplacer(index, index + 1)} aria-label={t("modele_contrat.descendre")}>
                  <ArrowDown className="size-4" />
                </Button>
                <Button variant="outline" size="icon" disabled={articles.length === 1} onClick={() => {
                  actif.current = Math.min(index, articles.length - 2);
                  onChange(articles.filter((_, i) => i !== index));
                }} aria-label={t("modele_contrat.supprimer")} className="text-muted-foreground hover:text-destructive hover:bg-destructive/10">
                  <Trash2 className="size-4" />
                </Button>
              </div>
            </div>
            <Input value={titre} aria-label={t("modele_contrat.titre_article")} placeholder={t("modele_contrat.titre_article")} onChange={(e) => modifier(index, "titre", e.target.value)} />
            <Textarea
              ref={(el) => { champs.current[index] = el; }}
              value={texte}
              rows={3}
              aria-label={t("modele_contrat.texte_article")}
              placeholder={t("modele_contrat.texte_article")}
              onFocus={() => { actif.current = index; }}
              onChange={(e) => modifier(index, "texte", e.target.value)}
            />
          </div>
        ))}
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{t("modele_contrat.variables")}</p>
          <div className="flex flex-wrap gap-1">
            {VARIABLES_CONTRAT.map((nom) => (
              <Button key={nom} variant="outline" size="sm" onMouseDown={(e) => e.preventDefault()} onClick={() => inserer(nom)} title={t(`modele_contrat.jetons.${nom}`)}>
                {`{{${nom}}}`}
              </Button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={articles.length >= 40} onClick={() => onChange([...articles, { titre: "", texte: "" }])} className="gap-1.5">
            <Plus className="size-4" /> {t("modele_contrat.ajouter")}
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="sm">{t("modele_contrat.retablir")}</Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("modele_contrat.retablir")}</AlertDialogTitle>
                <AlertDialogDescription>{t("modele_contrat.confirmation")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("modele_contrat.annuler")}</AlertDialogCancel>
                <AlertDialogAction onClick={() => { actif.current = 0; onChange(null); }}>{t("modele_contrat.retablir")}</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </fieldset>
    </Card>
  );
}
