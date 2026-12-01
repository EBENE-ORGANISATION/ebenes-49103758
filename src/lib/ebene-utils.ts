import textesFrancais from "@/i18n/locales/fr";
import { TauxFiscaux, TAUX_DEFAUT, Employe, Transaction, Facture, EcritureComptable } from "@/types/ebene";

export const formatMontant = (n: number): string => {
  const abs = Math.abs(Math.round(n));
  // Espace insécable avant « F » : le montant ne se coupe jamais en fin de ligne.
  return abs.toLocaleString("fr-FR") + "\u00a0F";
};

/**
 * Texte pour les PDF jsPDF : les polices standard (Helvetica, encodage
 * WinAnsi) n'ont ni l'espace fine insécable (U+202F, séparateur de milliers
 * du français) ni l'espace insécable (U+00A0) ; jsPDF bascule alors toute la
 * chaîne en UTF-16 et le montant devient illisible (« 2 1 6 / 8 0 8 »).
 */
const ESPACES_SPECIALES = new RegExp("[" + String.fromCharCode(0x202f, 0x00a0) + "]", "g");
export const textePdf = (s: string): string => s.replace(ESPACES_SPECIALES, " ");

/** Montant avec « - » s'il est négatif (soldes, écarts), sans « + » s'il est positif. */
export const formatSolde = (n: number): string =>
  (Math.round(n) < 0 ? "-" : "") + formatMontant(n);

/**
 * Date ISO (AAAA-MM-JJ, éventuellement suivie de l'heure) affichée à la
 * française : « 05/10/2026 ». Valeur vide → « — » ; autre format : inchangé.
 */
export const dateFr = (iso?: string | null): string => {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
};

export const formatMontantSigne = (n: number): string => {
  const sign = n >= 0 ? "+" : "-";
  return sign + " " + formatMontant(n);
};

export const moisKey = (annee: number, mois: number) => `${annee}-${mois}`;

/**
 * Période (année, mois) d'une pièce : celle de sa date (AAAA-MM-JJ), sinon la
 * période proposée. Une pièce se range dans le mois de sa date, pas dans le
 * mois affiché à l'écran (TVA du mois, exercice et son verrou de clôture).
 */
export const periodeDeDate = (date: string | null | undefined, annee: number, mois: number): [number, number] => {
  const m = /^(\d{4})-(\d{2})-\d{2}/.exec(date ?? "");
  if (!m) return [annee, mois];
  const a = Number(m[1]);
  const mo = Number(m[2]);
  return mo >= 1 && mo <= 12 ? [a, mo] : [annee, mois];
};

/**
 * Date au format AAAA-MM-JJ selon le fuseau LOCAL de l'appareil.
 * (toISOString() donne la date UTC : en UTC+1, entre minuit et 1 h, ou pour
 * une date créée à minuit local, elle tombe sur la veille.)
 */
export const isoLocal = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const todayISO = () => isoLocal(new Date());

export const escapeHtml = (str: string): string =>
  String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const newId = () => Date.now() + Math.floor(Math.random() * 1000);

// ─── TRANSACTIONS PRISES EN COMPTE ───────────────────────────────────────────
/**
 * Une transaction entre dans les totaux (comptabilité, fiscalité, tableau de
 * bord) si elle n'est pas rejetée et :
 *  - qu'elle est générée automatiquement (facture payée, salaires) — son
 *    document d'origine a déjà été traité ;
 *  - ou qu'elle a été validée par le chef comptable (ou est antérieure au
 *    workflow de validation : statut absent).
 * Les saisies manuelles « en validation » / « brouillon » n'y entrent pas.
 */
export const transactionComptabilisee = (t: Transaction): boolean => {
  if (t.statut === "rejete") return false;
  if (t.source === "facture" || t.source === "salaires") return true;
  return t.statut === undefined || t.statut === "valide";
};

// ─── TVA DU MOIS À PARTIR DES TRANSACTIONS ───────────────────────────────────
export interface TvaTransactions {
  /** Chiffre d'affaires HT (factures : HT réel ; recettes manuelles : montant saisi). */
  caHT: number;
  /** Part du CA soumise à la TVA (factures et recettes « avec TVA »). */
  caTaxable: number;
  tvaCollectee: number;
  tvaDeductible: number;
}

/**
 * Calcule la TVA à partir des transactions prises en compte du mois.
 *  - Recette issue d'une facture : on reprend le HT et la TVA de la facture
 *    (le montant de la transaction est TTC ; une facture sans TVA n'en génère pas).
 *  - Recette manuelle : montant considéré HT, TVA au taux du mois (comportement historique).
 *  - TVA déductible : uniquement sur les achats fournisseurs. On reprend la
 *    ligne 4452 de l'écriture AC générée (`AC-<id>`) — absente si la facture
 *    d'achat était sans TVA. Sans écriture trouvée, TVA extraite du TTC.
 *    Salaires, charges sociales et autres dépenses n'ouvrent pas droit à déduction.
 */
export const tvaDepuisTransactions = (
  transactions: Transaction[],
  factures: Facture[],
  tauxTva: number,
  ecritures: EcritureComptable[] = [],
): TvaTransactions => {
  let caHT = 0;
  let caTaxable = 0;
  let tvaCollectee = 0;
  let tvaDeductible = 0;
  for (const t of transactions) {
    if (!transactionComptabilisee(t)) continue;
    const montant = Math.abs(t.m);
    if (t.type === "r") {
      const f = t.source === "facture" && t.factureId
        ? factures.find((x) => x.id === t.factureId)
        : undefined;
      if (f) {
        caHT += f.totalHT;
        if (f.avecTva) caTaxable += f.totalHT;
        tvaCollectee += f.avecTva ? f.totalTva : 0;
      } else {
        // Recette manuelle : montant TTC si « avec TVA », sinon hors TVA
        const ht = t.avecTva ? montant / (1 + tauxTva) : montant;
        caHT += ht;
        if (t.avecTva) caTaxable += ht;
        tvaCollectee += montant - ht;
      }
    } else if (t.source === "fournisseur") {
      const ac = ecritures.find((e) => e.journal === "AC" && e.numeroPiece === `AC-${t.id}`);
      tvaDeductible += ac
        ? (ac.lignes ?? [])
            .filter((l) => l.compte.startsWith("4452"))
            .reduce((s, l) => s + (l.debit || 0), 0)
        : montant - Math.round(montant / (1 + tauxTva));
    }
  }
  return { caHT, caTaxable, tvaCollectee, tvaDeductible };
};

// ─── PAIE TOGOLAISE ───────────────────────────────────────────────────────────
// Code du travail togolais & Convention collective interprofessionnelle

/** Taux horaire = salaire mensuel / 173,33 (Article 32 convention) */
export const tauxHoraire = (salaireBase: number, sursalaire = 0): number =>
  (salaireBase + sursalaire) / 173.33;

/** Prime d'ancienneté (convention collective interprofessionnelle) :
 * 2 % après 2 ans de présence, +1 % par année supplémentaire, plafond 25 %.
 * Seules les années COMPLÈTES comptent (2 ans → 2 %, 3 ans → 3 %, 4 ans 11 mois → 4 %). */
export const tauxAnciennete = (anneesPresence: number): number => {
  const annees = Math.floor(anneesPresence);
  if (annees < 2) return 0;
  return Math.min(0.02 + (annees - 2) * 0.01, 0.25);
};

export const calculerAnciennete = (dateEmbauche?: string, refDate = new Date()): number => {
  if (!dateEmbauche) return 0;
  const d = new Date(dateEmbauche);
  if (isNaN(d.getTime())) return 0;
  const diff = refDate.getTime() - d.getTime();
  return Math.max(0, diff / (365.25 * 24 * 3600 * 1000));
};

/**
 * IRPP Togo — Barème officiel CGI, tranches annuelles ÷ 12 = mensuel (FCFA)
 *
 *  Annuel          →  Mensuel          Taux
 *  0 – 900 000     →  0 – 75 000        0 %
 *  900 001 – 3 M   →  75 001 – 250 000  3 %
 *  3 M   – 6 M     →  250 001 – 500 000 10 %
 *  6 M   – 9 M     →  500 001 – 750 000 15 %
 *  9 M   – 12 M    →  750 001 – 1 000 000 20 %
 *  12 M  – 15 M    →  1 000 001 – 1 250 000 25 %
 *  15 M  – 20 M    →  1 250 001 – 1 666 667 30 %
 *  > 20 M          →  > 1 666 667       35 %
 */
const TRANCHES_IRPP_MENSUEL = [
  { jusqua:     75_000, taux: 0.00 },
  { jusqua:    250_000, taux: 0.03 },
  { jusqua:    500_000, taux: 0.10 },
  { jusqua:    750_000, taux: 0.15 },
  { jusqua:  1_000_000, taux: 0.20 },
  { jusqua:  1_250_000, taux: 0.25 },
  { jusqua:  1_666_667, taux: 0.30 },
  { jusqua:   Infinity, taux: 0.35 },
];

/**
 * Calcule l'IRPP mensuel selon la méthode officielle du CGI togolais.
 *
 * ┌─────────────────────────────────────────────────────────────────────────┐
 * │  RB  = Revenu Brut COMPLET (base + sursalaire + ancienneté + HS +      │
 * │        primes + indemnité transport + logement + fonction…)             │
 * │                                                                         │
 * │  CNSS = RB × 9 %  (CNSS 4 % + AMU 5 %)                                │
 * │  NDCS = RB − CNSS                                                       │
 * │                                                                         │
 * │  Déduction forfaitaire :                                                │
 * │    Si NDCS ≤ 833 333 F/mois (= 10 000 000 annuel) →  DF = NDCS × 28 % │
 * │    Sinon                                           →  DF = 233 333      │
 * │    Soit : DF = min(NDCS × 28 %, 233 333 F/mois)                        │
 * │                                                                         │
 * │  CF  = 10 000 F/mois × personnes à charge                              │
 * │        (conjoint si marié + enfants, max 6 enfants)                    │
 * │  RNT = max(0, NDCS − DF − CF)                                          │
 * │                                                                         │
 * │  Déductions facultatives :                                              │
 * │   VI.  Intérêt prêt immobilier (montant mensuel réel)                  │
 * │  VII.  Assurance-vie ≤ (200 000 + 30 000 × enfants≤6) / 12 /mois      │
 * │ VIII.  Retraite complémentaire ≤ 6 % du RNT mensuel                    │
 * │                                                                         │
 * │  RNI = max(0, RNT − VI − VII − VIII)                                   │
 * │  IRPP = barème progressif mensuel sur RNI                               │
 * └─────────────────────────────────────────────────────────────────────────┘
 *
 * @param revenuBrut             RB mensuel COMPLET (transport inclus)
 * @param situation              Situation familiale
 * @param enfants                Nombre d'enfants à charge (max 6)
 * @param interetPretImmobilier  VI  — intérêt mensuel prêt immo (défaut 0)
 * @param assuranceVie           VII — prime mensuelle assurance-vie (défaut 0)
 * @param retraiteComplementaire VIII— cotisation mensuelle retraite (défaut 0)
 * @param cotisationsSalariales  CNSS + AMU réellement retenues sur le bulletin
 *                               (défaut : 9 % du RB, soit 4 % + 5 %)
 */
export const calculerIRPP = (
  revenuBrut: number,
  situation: "celibataire" | "marie",
  enfants: number,
  interetPretImmobilier = 0,
  assuranceVie = 0,
  retraiteComplementaire = 0,
  cotisationsSalariales?: number,
): number => {
  if (revenuBrut <= 0) return 0;

  // ── 1. Cotisations sociales ──────────────────────────────────────────────
  // CNSS salarié + AMU salarié effectivement retenues (sinon 9 % du RB)
  const cotisationsSociales = cotisationsSalariales ?? revenuBrut * 0.09;

  // ── 2. NDCS ─────────────────────────────────────────────────────────────
  const ndcs = revenuBrut - cotisationsSociales;

  // ── 3. Déduction forfaitaire ─────────────────────────────────────────────
  // Plafond mensuel = 2 800 000 ÷ 12 = 233 333 F/mois
  // (équivalent : si NDCS ≤ 833 333/mois → DF = NDCS×28 %, sinon DF = 233 333)
  const deductionForfaitaire = Math.min(ndcs * 0.28, 233_333);

  // ── 4. Charges de famille (CF) ───────────────────────────────────────────
  // 120 000 F annuel par personne à charge ÷ 12 = 10 000 F/mois
  const personnesACharge = (situation === "marie" ? 1 : 0) + Math.min(enfants, 6);
  const chargeFamille = personnesACharge * 10_000;

  // ── 5. Revenu Net Taxable (RNT) ──────────────────────────────────────────
  const rnt = Math.max(0, ndcs - deductionForfaitaire - chargeFamille);

  // ── 6. Déductions VI, VII, VIII ──────────────────────────────────────────

  // VI — Intérêt prêt immobilier (montant réel, pas de plafond fixé par le CGI)
  const dedVI = Math.max(0, interetPretImmobilier);

  // VII — Assurance-vie : plafond = (200 000 + 30 000 × enfants ≤ 6) ÷ 12 /mois
  const plafondAssuranceVieAnnuel = 200_000 + 30_000 * Math.min(enfants, 6);
  const dedVII = Math.min(Math.max(0, assuranceVie), plafondAssuranceVieAnnuel / 12);

  // VIII — Retraite complémentaire : plafond = 6 % du RNT mensuel
  const dedVIII = Math.min(Math.max(0, retraiteComplementaire), rnt * 0.06);

  // ── 7. Revenu Net Imposable (RNI) ────────────────────────────────────────
  const rni = Math.max(0, rnt - dedVI - dedVII - dedVIII);

  // ── 8. Barème progressif mensuel ─────────────────────────────────────────
  let impot = 0;
  let prec = 0;
  for (const tr of TRANCHES_IRPP_MENSUEL) {
    if (rni > tr.jusqua) {
      impot += (tr.jusqua - prec) * tr.taux;
      prec = tr.jusqua;
    } else {
      impot += (rni - prec) * tr.taux;
      break;
    }
  }

  return Math.round(Math.max(0, impot));
};

/** Majoration des heures supplémentaires (Art. 32 convention) */
export const HS_TAUX = {
  jourSemaine: 1.2, // 41-48h
  jourSup: 1.4, // > 48h
  dimancheFerie: 1.65,
  nuitSemaine: 1.65,
  nuitDimancheFerie: 2.0,
};

export const formatJours = (j: number): string =>
  j.toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " j";

// ─── TAUX VERSIONNÉS PAR DATE D'EFFET ────────────────────────────────────────
/**
 * Retourne les taux applicables à une date donnée (le plus récent dont
 * dateEffet <= refDate). Garantit un fallback sur TAUX_DEFAUT.
 */
export const tauxApplicables = (
  historique: TauxFiscaux[] | undefined,
  refDateISO: string
): TauxFiscaux => {
  if (!historique || historique.length === 0) return TAUX_DEFAUT;
  const ref = new Date(refDateISO).getTime();
  const sorted = [...historique].sort(
    (a, b) => new Date(a.dateEffet).getTime() - new Date(b.dateEffet).getTime()
  );
  let chosen: TauxFiscaux = TAUX_DEFAUT;
  for (const t of sorted) {
    if (new Date(t.dateEffet).getTime() <= ref) chosen = t;
  }
  return chosen;
};

export const tauxPourMois = (
  historique: TauxFiscaux[] | undefined,
  annee: number,
  mois: number
): TauxFiscaux => {
  // on prend le dernier jour du mois pour appliquer un changement intervenu en cours de mois
  const ref = isoLocal(new Date(annee, mois, 0));
  return tauxApplicables(historique, ref);
};

// ─── INDEMNITÉS FIN DE CONTRAT (Code travail + convention TG) ────────────────
/**
 * Préavis légal selon catégorie CCIT / ancienneté.
 *  - Agents d'exécution (E1-E6) : 15 j (< 1 an), 30 j (1-5 ans), 60 j (> 5 ans)
 *  - Agents de maîtrise (M1-M4) : 30 j (< 1 an), 60 j (1-5 ans), 90 j (> 5 ans)
 *  - Cadres (C1-C4) : 90 jours quelle que soit l'ancienneté
 */
export const dureePreavis = (categorie: string | undefined, anneesPresence: number): number => {
  const cat = (categorie || "E1").toUpperCase();
  const famille = cat.charAt(0); // E, M ou C
  if (famille === "C") return 90;
  if (famille === "M") {
    if (anneesPresence < 1) return 30;
    if (anneesPresence <= 5) return 60;
    return 90;
  }
  // famille E (exécution) — défaut
  if (anneesPresence < 1) return 15;
  if (anneesPresence <= 5) return 30;
  return 60;
};

/**
 * Salaire mensuel de référence des indemnités de fin de contrat (décision du
 * 8 octobre 2026) : salaire de base + sursalaire + prime d'ancienneté
 * acquise à la date de rupture.
 */
export const salaireReferenceFinContrat = (
  employe: Pick<Employe, "salaire" | "sursalaire">,
  anneesPresence: number,
): number => {
  const base = employe.salaire || 0;
  return base + (employe.sursalaire || 0) + base * tauxAnciennete(anneesPresence);
};

export const indemnitePreavis = (employe: Employe, anneesPresence: number): number => {
  const jours = dureePreavis(employe.categorie, anneesPresence);
  const salaireJournalier = salaireReferenceFinContrat(employe, anneesPresence) / 30;
  return jours * salaireJournalier;
};

/**
 * Indemnité de licenciement (Art. 32 Conv. interprof. Togo) :
 * % du salaire mensuel moyen × nb d'années :
 *  - 35% pour les 5 premières années
 *  - 40% de la 6e à la 10e année
 *  - 45% au-delà de 10 ans
 * Aucune indemnité si moins d'un an d'ancienneté ou faute lourde.
 */
export const indemniteLicenciement = (
  salaireMoyenMensuel: number,
  anneesPresence: number,
  fauteLourde = false
): number => {
  if (fauteLourde || anneesPresence < 1) return 0;
  let total = 0;
  const annees = anneesPresence;
  const t1 = Math.min(annees, 5);
  total += salaireMoyenMensuel * 0.35 * t1;
  if (annees > 5) {
    const t2 = Math.min(annees - 5, 5);
    total += salaireMoyenMensuel * 0.4 * t2;
  }
  if (annees > 10) {
    const t3 = annees - 10;
    total += salaireMoyenMensuel * 0.45 * t3;
  }
  return total;
};

/**
 * Indemnité de départ à la retraite : 75 % de l'indemnité de licenciement
 * (Convention interprofessionnelle Togo).
 */
export const indemniteRetraite = (
  salaireMoyenMensuel: number,
  anneesPresence: number
): number => indemniteLicenciement(salaireMoyenMensuel, anneesPresence, false) * 0.75;

/**
 * Indemnité compensatrice de congés payés.
 * Droit : 2,5 jours/mois travaillé. soldeJours = jours acquis - jours pris.
 */
export const indemniteConges = (employe: Employe, soldeJours: number): number => {
  if (soldeJours <= 0) return 0;
  const salaireJournalier = (employe.salaire + (employe.sursalaire || 0)) / 30;
  return soldeJours * salaireJournalier;
};

/**
 * Calcule la déduction pour congés sans solde sur un mois donné.
 * Base 30 jours / mois ; déduit (salaire+sursalaire)/30 × jours sans solde.
 */
export const deductionCongesSansSolde = (
  base: number,
  sursalaire: number,
  joursSansSolde: number
): number => {
  if (joursSansSolde <= 0) return 0;
  return ((base + sursalaire) / 30) * joursSansSolde;
};

// ─── MATRICULE AUTOMATIQUE ───────────────────────────────────────────────────
/**
 * Format demandé : NNNN-A (4 chiffres séquentiels + lettre).
 * On part du plus grand numéro existant + 1, on incrémente la lettre une
 * fois 9999 atteint (9999-A → 0001-B, etc.).
 */
export const genererMatricule = (employes: Employe[]): string => {
  const re = /^(\d{1,4})-([A-Z])$/;
  let maxN = 0;
  let maxLettre = "A";
  employes.forEach((e) => {
    const m = (e.matricule || "").match(re);
    if (!m) return;
    const n = parseInt(m[1], 10);
    const l = m[2];
    if (l > maxLettre || (l === maxLettre && n > maxN)) {
      maxN = n;
      maxLettre = l;
    }
  });
  let n = maxN + 1;
  let lettre = maxLettre;
  if (n > 9999) {
    n = 1;
    lettre = String.fromCharCode(lettre.charCodeAt(0) + 1);
  }
  return `${String(n).padStart(4, "0")}-${lettre}`;
};
/**
 * Message à afficher pour une erreur de la base : les contrôles de gestion
 * (quatre yeux, facture engagée) ont un message explicite, sinon `defaut`.
 */
export const messageErreur = (e: unknown, defaut: string, estCabinet = false): string => {
  if (e && typeof e === "object" && "code" in e && e.code === "PGRST116") {
    return "Élément introuvable ou déjà modifié ailleurs : rechargez la page";
  }
  const msg = String((e as { message?: string })?.message ?? e ?? "");
  const { code, details } = (e ?? {}) as { code?: string; details?: string };
  if (code === "PGRST202") {
    return "Fonction indisponible sur le serveur : la mise à jour de la base n'est pas encore appliquée";
  }
  switch (msg) {
    case "BULLETIN_DEJA_PAYE": return "Bulletin déjà payé ou non validé : rechargez la page.";
    case "BULLETIN_MODIFIE": return "Bulletin modifié depuis son affichage : rechargez la page.";
    case "ECRITURES_PAIE_INVALIDES": return "Les écritures de paie ne correspondent pas au bulletin : rechargez la page et réessayez.";
    case "STOCK_INSUFFISANT": return details || "Stock insuffisant.";
    case "ARTICLE_INTROUVABLE": return "Article introuvable ou supprimé : rechargez la page.";
    case "DESTINATION_AMBIGUE": return "Plusieurs articles de même référence dans l’activité de destination : fusionnez les doublons.";
    case "MOUVEMENT_INVALIDE": return "Mouvement de stock invalide.";
    case "INVENTAIRE_INVALIDE": return "Inventaire invalide : vérifiez les articles et les quantités saisies.";
    case "IMMOBILISATION_NON_ACTIVE": return "Immobilisation introuvable ou non active.";
    case "FACTURE_INTROUVABLE": return "Facture introuvable ou supprimée : rechargez la page.";
    case "FACTURE_DEJA_VALIDEE": return "Cette facture est déjà validée.";
    case "FACTURE_ANNULEE": return "Cette facture est annulée.";
    case "FACTURE_MODIFIEE": return details || "Cette facture a été modifiée : rechargez la page.";
    case "FACTURE_DEJA_PAYEE": return "Cette facture est déjà payée.";
    case "FACTURE_NON_ENCAISSABLE": return "Cette facture ne peut pas être encaissée. Vérifiez qu’elle est validée et en attente de paiement.";
    case "FACTURE_DEJA_ANNULEE": return "Cette facture est déjà annulée.";
    case "FACTURE_NON_PROFORMA": return "Cette facture n’est plus une proforma.";
    case "DEVIS_NON_CONVERTIBLE": return details || "Ce devis ne peut pas être converti en facture.";
    case "MOUVEMENT_NON_ANNULABLE": return details || "Ce mouvement de stock ne peut pas être annulé.";
    case "DROIT_INSUFFISANT": return details || "Vous n’avez pas les droits nécessaires pour effectuer cette opération.";
    case "PIECE_DIVERGENTE": return details || "Une pièce existe avec un contenu différent : vérifiez-la dans le journal.";
    case "PIECE_INVALIDE": return "Numéro de pièce incomplet.";
    case "insufficient_privilege": return "Vous n’avez pas les droits nécessaires pour effectuer cette opération.";
    case "SOCIETE_INCOHERENTE": return "Une ligne ou un élément lié ne correspond pas à la société de l’opération.";
  }
  if (msg === "Écriture introuvable ou déjà modifiée") return msg;
  if (msg.includes("QUATRE_YEUX")) {
    return "Vous ne pouvez pas valider votre propre saisie : un autre responsable (ou l'administrateur) doit le faire.";
  }
  if (estCabinet && (msg.includes("EXERCICE_CLOTURE") || msg.includes("EXERCICE_REOUVERTURE"))) {
    return textesFrancais.erreurs_cabinet.exercice_clos;
  }
  if (msg.includes("EXERCICE_CLOTURE")) {
    return "Cet exercice est clôturé : plus aucune saisie n'est possible (un administrateur peut le rouvrir).";
  }
  if (msg.includes("EXERCICE_REOUVERTURE")) {
    return "Seul un administrateur peut rouvrir un exercice clôturé.";
  }
  if (msg.includes("FACTURE_NON_VALIDEE")) {
    return "La facture doit d'abord être validée par le chef comptable avant d'être encaissée.";
  }
  if (msg.includes("ecritures_piece_unique")) {
    return "Cette pièce est déjà passée en comptabilité : elle n'est pas enregistrée une seconde fois.";
  }
  if (msg.includes("NUMERO_DEJA_UTILISE")) {
    return msg.replace(/^.*NUMERO_DEJA_UTILISE:\s*/, "Numéro déjà émis : ") + ". Le compteur ne peut pas revenir en arrière dans l'année.";
  }
  if (msg.includes("FACTURE_ENGAGEE")) {
    return "Une facture validée, payée ou annulée ne peut pas être supprimée : annulez-la.";
  }
  if (msg.includes("CABINET_VALIDATION")) {
    return "Votre mission dans ce dossier ne permet pas de valider : un autre collaborateur ou le client doit le faire.";
  }
  if (msg.includes("CABINET_PAIEMENT")) {
    return "Votre mission dans ce dossier ne couvre pas la comptabilité : le paiement du salaire revient au client ou à un collaborateur en tenue complète.";
  }
  if (msg.includes("SOCIETE_IMMUABLE")) {
    return "Une pièce ne peut pas être déplacée vers une autre société.";
  }
  // Autres refus de l'espace cabinet (fonctions cabinet_*, cabinet-ops) :
  // « CABINET_<CODE>: <texte en français> » ; on affiche le texte.
  const messagesCabinet: Record<string, string> = {
    CABINET_DEJA_CONNECTE: "Ce membre s’est déjà connecté : désactivez-le, ou demandez au super-administrateur de le détacher.",
    CABINET_SOI_MEME: "Un responsable ne se détache pas lui-même du cabinet.",
    CABINET_RESPONSABLE: "Un responsable actif ne se détache pas : changez d’abord son rôle ou désactivez-le.",
    CABINET_QUOTA_JOUR: "Limite de 20 tentatives d’ajout par jour atteinte. Réessayez plus tard.",
  };
  for (const [code, texte] of Object.entries(messagesCabinet)) if (msg.includes(code)) return texte;
  const cabinet = msg.match(/CABINET_[A-Z_]+:\s*([\s\S]+)$/);
  if (cabinet && cabinet[1].trim()) {
    return cabinet[1].trim();
  }
  return defaut;
};
