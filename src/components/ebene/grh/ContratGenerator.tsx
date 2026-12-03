import { Employe, MOIS_NOMS } from "@/types/ebene";
import { Button } from "@/components/ui/button";
import { Printer, X, FileDown, FileText } from "lucide-react";
import { formatMontant, tauxPourMois, dateFr } from "@/lib/ebene-utils";
import { pctTaux } from "@/lib/paie";
import { useTauxHistoriqueCourant } from "@/hooks/data/useTauxHistorique";
import { printElementById } from "@/lib/print";
import { Trans, useTranslation } from "react-i18next";
import { useEmployeur } from "@/hooks/useEmployeur";
import { exportElementToPDF, exportElementToWord } from "@/lib/exportDocs";
import { Bande, ChiffresCles, Marque, Pied, Signature, couleurDocument, page, lbl, SERIF, SANS } from "@/components/impression/styleDocument";
import { useSocieteDocument } from "@/components/impression/useSocieteDocument";
import { Fragment, type CSSProperties } from "react";
import { useTenant } from "@/hooks/useTenant";
import { decouperTexte, lireModele, modeleParDefaut, phraseDuree } from "@/lib/modeleContrat";

/** Titre d'article : couleur de la société, gras, juste au-dessus de son texte. */
const titreArticle = (couleur: string): CSSProperties => ({ fontSize: "14px", fontWeight: 700, color: couleur, margin: "12px 0 2px" });

const avecSautsDeLigne = (texte: string) => texte.split(/\r\n?|\n/).map((ligne, index) => (
  <Fragment key={index}>{index > 0 && <br />}{ligne}</Fragment>
));

interface Props {
  employe: Employe;
  societeId: string;
  onClose: () => void;
}

export const ContratGenerator = ({ employe, societeId, onClose }: Props) => {
  const { t } = useTranslation();
  const { societeConfig } = useTenant();
  const config = societeConfig?.societe_id === societeId ? societeConfig : null;
  const exportBloque = societeConfig !== null && !config;
  const articles = lireModele(config?.modele_contrat) ?? modeleParDefaut(t);
  const employeur = useEmployeur();
  const societe = useSocieteDocument();
  const couleur = couleurDocument(societe.couleur);
  const art = titreArticle(couleur);
  const historiqueTaux = useTauxHistoriqueCourant();
  const today = new Date();
  // Taux de cotisation en vigueur à la date du contrat (historique de la société)
  const taux = tauxPourMois(historiqueTaux, today.getFullYear(), today.getMonth() + 1);
  const dateStr = `${today.getDate()} ${MOIS_NOMS[today.getMonth()]} ${today.getFullYear()}`;

  const typeLabel: Record<string, string> = {
    cdi: t("grh_contrat.type_cdi"),
    cdd: t("grh_contrat.type_cdd"),
    essai: t("grh_contrat.type_essai"),
    stage: t("grh_contrat.type_stage"),
    interim: t("grh_contrat.type_interim"),
  };

  const ct = employe.typeContrat || "cdi";
  const date = employe.dateEmbauche ? dateFr(employe.dateEmbauche) : "...";
  const fin = employe.dateFinContrat ? dateFr(employe.dateFinContrat) : "";
  const valeurs = {
    employe: employe.nom,
    poste: employe.poste,
    qualification: employe.qualification ? ` (${employe.qualification})` : "",
    categorie: employe.categorie || "E1",
    echelon: String(employe.echelon || 1),
    date_embauche: date,
    date_fin: fin,
    duree: phraseDuree(t, ct, date, fin),
    salaire: formatMontant(employe.salaire),
    sursalaire: (employe.sursalaire || 0) > 0
      ? t("grh_contrat.art3_sursalaire", { val: formatMontant(employe.sursalaire!) })
      : "",
    num_cnss: employe.numCnss || t("grh_contrat.cnss_to_assign"),
    cnss_salarie: pctTaux(taux.cnssSal),
    cnss_employeur: pctTaux(taux.cnssEmp),
    amu_salarie: pctTaux(taux.amuSal),
    amu_employeur: pctTaux(taux.amuEmp),
  };
  const indemnites = [
    { montant: employe.indemniteTransport, cle: "grh_contrat.art3_transport" },
    { montant: employe.indemniteLogement, cle: "grh_contrat.art3_logement" },
    { montant: employe.indemniteFonction, cle: "grh_contrat.art3_fonction" },
  ].flatMap(({ montant, cle }) => montant && montant > 0 ? [t(cle, { val: formatMontant(montant) })] : []);
  indemnites.push(t("grh_contrat.art3_anc"));
  const filename = `Contrat_${employe.nom.replace(/\s+/g, "_")}`;
  const exportPDF = async () => {
    const el = document.getElementById("print-area");
    if (el) await exportElementToPDF(el, filename);
  };
  const exportWord = async () => {
    const el = document.getElementById("print-area");
    if (el) await exportElementToWord(el, filename);
  };

  return (
    <div className="modal-overlay">
      <div className="modal-box w-full max-w-[860px]">
        <div className="flex items-center justify-between mb-4 no-print">
          <h2 className="text-xl font-bold">{t("grh_contrat.title")}</h2>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={exportBloque} onClick={() => printElementById("print-area", `Contrat ${employe.nom}`)} className="gap-1.5">
              <Printer className="size-4" /> {t("grh_contrat.print")}
            </Button>
            <Button size="sm" variant="outline" disabled={exportBloque} onClick={exportPDF} className="gap-1.5">
              <FileDown className="size-4" /> PDF
            </Button>
            <Button size="sm" variant="outline" disabled={exportBloque} onClick={exportWord} className="gap-1.5">
              <FileText className="size-4" /> Word
            </Button>
            <Button size="sm" variant="ghost" onClick={onClose}><X className="size-4" /></Button>
          </div>
        </div>

        <div className="overflow-x-auto">
        <div id="print-area" data-page-a4="" style={page({ padding: "46px 60px 90px", fontFamily: SERIF, fontSize: "13.5px", lineHeight: 1.55 })}>
          <Bande couleur={couleur} />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "24px", fontFamily: SANS }}>
            <div style={{ display: "flex", gap: "12px", alignItems: "center" }}>
              <Marque societe={societe} taille={44} />
              <div style={{ display: "flex", flexDirection: "column" }}>
                <span style={{ fontWeight: 700, fontSize: "14px" }}>{employeur.nom}</span>
                <span style={lbl}>{[employeur.nif && `NIF ${employeur.nif}`, societe.rccm && `RCCM ${societe.rccm}`].filter(Boolean).join(" · ")}</span>
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
              <span style={{ fontWeight: 700, fontSize: "12px", letterSpacing: "0.06em" }}>{t("grh_contrat.republic")}</span>
              <span style={lbl}>{t("grh_contrat.motto")}</span>
            </div>
          </div>

          <div style={{ marginTop: "30px", display: "flex", flexDirection: "column", gap: "2px" }}>
            <span style={{ fontSize: "26px", fontWeight: 700, color: couleur, lineHeight: 1.15 }}>{typeLabel[ct]}</span>
            <span style={lbl}>Code du travail du Togo · Convention collective interprofessionnelle</span>
          </div>

          <div style={{ fontFamily: SANS }}>
            <ChiffresCles
              items={[
                { label: "Emploi", valeur: employe.poste || "—" },
                { label: "Classification", valeur: `${employe.categorie || "E1"}, échelon ${employe.echelon || 1}` },
                { label: "Prise d'effet", valeur: employe.dateEmbauche ? dateFr(employe.dateEmbauche) : "—" },
                { label: "Salaire de base", valeur: <span style={{ color: couleur }}>{formatMontant(employe.salaire)}</span>, accent: true },
              ]}
            />
          </div>

          <div style={{ marginTop: "16px", display: "flex", flexDirection: "column", gap: "8px" }}>
          <p style={{ ...lbl, fontWeight: 600, letterSpacing: "0.06em", margin: 0 }}>{t("grh_contrat.parties")}</p>
          <p>
            <Trans
              i18nKey="grh_contrat.employer"
              values={{
                nom: employeur.nom,
                nif: employeur.nif ? t("grh_contrat.employer_nif", { nif: employeur.nif }) : "",
                representant: !employeur.representant
                  ? ""
                  : employeur.fonctionRepresentant
                    ? t("grh_contrat.employer_rep_fonction", { nom: employeur.representant, fonction: employeur.fonctionRepresentant })
                    : t("grh_contrat.employer_rep", { nom: employeur.representant }),
              }}
              components={[<strong key="0" />, <span key="1" />, <strong key="2" />]}
            />
          </p>
          <p style={{ margin: 0 }}>{t("grh_contrat.one_part")}</p>
          <p style={{ ...lbl, fontWeight: 600, letterSpacing: "0.06em", margin: 0 }}>{t("grh_contrat.and")}</p>
          <p>
            <strong>{employe.nom}</strong>
            {employe.dateNaissance && t("grh_contrat.born_on", { date: dateFr(employe.dateNaissance) })}
            {employe.lieuNaissance && t("grh_contrat.born_at", { lieu: employe.lieuNaissance })}
            {employe.nationalite && t("grh_contrat.of_nat", { nat: employe.nationalite })}
            {employe.cni && t("grh_contrat.holder", { num: employe.cni })}
            {employe.adresse && t("grh_contrat.living", { adr: employe.adresse })}
            <Trans i18nKey="grh_contrat.worker_label" components={[<span key="0" />, <strong key="1" />]} />
          </p>
          <p style={{ margin: 0 }}>{t("grh_contrat.other_part")}</p>
          <p style={{ margin: 0 }}>{t("grh_contrat.agreed")}</p>
          </div>

          {articles.map(({ titre, texte }, index) => (
            <Fragment key={index}>
              <p style={art}>{t("modele_contrat.article", { n: index + 1 })} — {titre}</p>
              {texte.split(/({{indemnites}})/g).filter(Boolean).map((partie, i) => partie === "{{indemnites}}" ? (
                <ul key={i} style={{ margin: "4px 0 0", paddingLeft: "22px" }}>
                  {indemnites.map((ligne) => <li key={ligne}><strong>{ligne}</strong></li>)}
                </ul>
              ) : (
                <p key={i}>
                  {decouperTexte(partie, valeurs).map((segment, j) => (
                    <Fragment key={j}>
                      {"variable" in segment ? <strong>{avecSautsDeLigne(segment.valeur)}</strong> : avecSautsDeLigne(segment.texte)}
                    </Fragment>
                  ))}
                </p>
              ))}
            </Fragment>
          ))}
          {config?.mention_contrat?.trim() && <p>{avecSautsDeLigne(config.mention_contrat)}</p>}

          <p style={{ marginTop: "18px" }}>{t("grh_contrat.signed_at", { date: dateStr })}</p>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "40px", marginTop: "18px", fontFamily: SANS }}>
            <Signature titre={t("grh_contrat.sign_employer")} precision={employeur.representant || undefined} hauteur={80} />
            <Signature titre={t("grh_contrat.sign_worker")} precision={`${employe.nom}, précédé de « Lu et approuvé »`} hauteur={80} />
          </div>

          <div style={{ fontFamily: SANS }}>
            <Pied gauche="Paraphes — Employeur : ______  Travailleur : ______" droite="Fait en deux exemplaires originaux" />
          </div>
        </div>
        </div>
      </div>
    </div>
  );
};