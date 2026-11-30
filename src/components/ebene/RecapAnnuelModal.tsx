import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DonneesMensuelles, MOIS_NOMS, Immobilisation, TauxFiscaux } from "@/types/ebene";
import { formatMontant, formatSolde, moisKey, tauxPourMois } from "@/lib/ebene-utils";
import { caHTMois, fluxTresorerieMois } from "@/lib/tableauDeBord";
import { useMemo, useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatCard } from "./StatCard";
import { Button } from "@/components/ui/button";
import { BarChart3, CalendarDays, TrendingUp, FileSpreadsheet } from "lucide-react";
import { exportGrandLivre } from "@/lib/exportSYSCOHADA";
import { toast } from "sonner";
import { useTenant } from "@/hooks/useTenant";
import { useTranslation } from "react-i18next";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  annee: number;
  donneesMensuelles: DonneesMensuelles;
  immobilisations?: Immobilisation[];
  tauxHistorique?: TauxFiscaux[];
}

export const RecapAnnuelModal = ({ open, onOpenChange, annee, donneesMensuelles, immobilisations = [], tauxHistorique }: Props) => {
  const { t } = useTranslation();
  const [moisSel, setMoisSel] = useState<number>(new Date().getMonth() + 1);
  const { currentSociete, societeConfig } = useTenant();

  const lignes = useMemo(() => {
    return MOIS_NOMS.map((nom, i) => {
      // Mêmes calculs que le tableau de bord : mouvements des comptes de trésorerie
      // (classe 5) des écritures comptabilisées, paie comprise
      const m = donneesMensuelles[moisKey(annee, i + 1)];
      const { entrees: rec, sorties: dep } = fluxTresorerieMois(m);
      const ca = m ? caHTMois(m, tauxPourMois(tauxHistorique, annee, i + 1).tva) : 0;
      const factures = (m?.factures || []).filter((f) => f.statut !== "proforma" && f.statut !== "annulee");
      return {
        mois: nom,
        moisNum: i + 1,
        ca,
        rec,
        dep,
        solde: rec - dep,
        nbFactures: factures.length,
        nbPayees: factures.filter((f) => f.statut === "payee").length,
      };
    });
  }, [annee, donneesMensuelles, tauxHistorique]);

  const totals = lignes.reduce(
    (a, l) => ({ ca: a.ca + l.ca, rec: a.rec + l.rec, dep: a.dep + l.dep, solde: a.solde + l.solde }),
    { ca: 0, rec: 0, dep: 0, solde: 0 }
  );

  const moisData = lignes.find((l) => l.moisNum === moisSel)!;

  const exportSyscohada = () => {
    try {
      exportGrandLivre(annee, donneesMensuelles, immobilisations, {
        nom: currentSociete?.nom ?? null,
        nif: societeConfig?.nif ?? null,
        rccm: societeConfig?.rccm ?? null,
      });
      toast.success(t("recap.export_ok", { annee }));
    } catch (e) {
      toast.error(t("recap.export_err"));
      console.error(e);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-2xl"><BarChart3 className="size-4" aria-hidden="true" /> {t("recap.title", { annee })}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-wrap gap-2 -mt-1">
          <Button
            size="sm"
            variant="outline"
            onClick={exportSyscohada}
            className="gap-1.5"
          >
            <FileSpreadsheet className="size-4" />
            {t("recap.export_btn")}
          </Button>
          <span className="text-xs text-muted-foreground self-center">
            {t("recap.export_hint")}
          </span>
        </div>

        <Tabs defaultValue="annuel" className="w-full">
          <TabsList className="grid grid-cols-2 w-full mb-4">
            <TabsTrigger value="mensuel"><CalendarDays className="size-4 mr-1" aria-hidden="true" /> {t("recap.tab_monthly")}</TabsTrigger>
            <TabsTrigger value="annuel"><TrendingUp className="size-4 mr-1" aria-hidden="true" /> {t("recap.tab_yearly")}</TabsTrigger>
          </TabsList>

          <TabsContent value="mensuel" className="space-y-4">
            <div>
              <label className="text-xs font-bold uppercase text-muted-foreground">{t("recap.month")}</label>
              <Select value={String(moisSel)} onValueChange={(v) => setMoisSel(Number(v))}>
                <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MOIS_NOMS.map((nom, i) => (
                    <SelectItem key={i + 1} value={String(i + 1)}>{nom} {annee}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <StatCard label={t("recap.ca_ht")} value={formatMontant(moisData.ca)} tone="info" />
              <StatCard label={t("recap.recettes")} value={formatMontant(moisData.rec)} tone="success" />
              <StatCard label={t("recap.depenses")} value={formatMontant(moisData.dep)} tone="destructive" />
              <StatCard
                label={t("recap.solde")}
                value={formatSolde(moisData.solde)}
                tone={moisData.solde >= 0 ? "info" : "destructive"}
              />
            </div>
            <div className="text-sm text-muted-foreground">
              {moisData.nbFactures > 0
                ? t("recap.invoices_summary", { paid: moisData.nbPayees, total: moisData.nbFactures })
                : t("recap.no_invoices")}
            </div>
          </TabsContent>

          <TabsContent value="annuel">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
              <StatCard label={t("recap.ca_ht_year", { annee })} value={formatMontant(totals.ca)} tone="info" />
              <StatCard label={t("recap.recettes_year", { annee })} value={formatMontant(totals.rec)} tone="success" />
              <StatCard label={t("recap.depenses_year", { annee })} value={formatMontant(totals.dep)} tone="destructive" />
              <StatCard
                label={t("recap.solde_year", { annee })}
                value={formatSolde(totals.solde)}
                tone={totals.solde >= 0 ? "info" : "destructive"}
              />
            </div>
            <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b-2 border-border text-xs uppercase text-muted-foreground">
                <th className="text-left py-2 px-2">{t("recap.month")}</th>
                <th className="text-right py-2 px-2">{t("recap.ca_ht")}</th>
                <th className="text-right py-2 px-2">{t("recap.recettes")}</th>
                <th className="text-right py-2 px-2">{t("recap.depenses")}</th>
                <th className="text-right py-2 px-2">{t("recap.solde")}</th>
                <th className="text-right py-2 px-2">{t("recap.factures")}</th>
              </tr>
            </thead>
            <tbody>
              {lignes.map((l) => (
                <tr key={l.mois} className="border-b border-border hover:bg-muted/30">
                  <td className="py-2 px-2 font-semibold">{l.mois}</td>
                  <td className="py-2 px-2 text-right amount">{formatMontant(l.ca)}</td>
                  <td className="py-2 px-2 text-right amount text-success">{formatMontant(l.rec)}</td>
                  <td className="py-2 px-2 text-right amount text-destructive">{formatMontant(l.dep)}</td>
                  <td className={`py-2 px-2 text-right amount ${l.solde >= 0 ? "text-info" : "text-destructive"}`}>
                    {formatSolde(l.solde)}
                  </td>
                  <td className="py-2 px-2 text-right text-xs text-muted-foreground">
                    {l.nbPayees}/{l.nbFactures}
                  </td>
                </tr>
              ))}
              <tr className="border-t-2 border-foreground font-bold">
                <td className="py-3 px-2">{t("recap.total_year", { annee })}</td>
                <td className="py-3 px-2 text-right amount">{formatMontant(totals.ca)}</td>
                <td className="py-3 px-2 text-right amount text-success">{formatMontant(totals.rec)}</td>
                <td className="py-3 px-2 text-right amount text-destructive">{formatMontant(totals.dep)}</td>
                <td className={`py-3 px-2 text-right amount ${totals.solde >= 0 ? "text-info" : "text-destructive"}`}>
                  {formatSolde(totals.solde)}
                </td>
                <td></td>
              </tr>
            </tbody>
          </table>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
};