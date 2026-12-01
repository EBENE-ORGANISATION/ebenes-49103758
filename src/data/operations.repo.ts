import { supabase } from "@/lib/supabase";
import { periodeDeDate } from "@/lib/ebene-utils";
import type { BulletinPaieRecord, EcritureComptable, Facture, Immobilisation, MouvementStock, Transaction } from "@/types/ebene";
import type { Json } from "@/integrations/supabase/types";
import { fromTransaction } from "./transactions.repo";
import { fromEcriture } from "./ecritures.repo";
import { fromMouvement } from "./mouvementsStock.repo";
import { fromImmobilisation } from "./immobilisations.repo";

type Pieces = Omit<EcritureComptable, "id">[];
export type LigneInventaire = { article_id: number; physique: number };
export type PatchCession = Pick<Immobilisation, "dateCession" | "valeurCession" | "plusMoinsValue">;

const lignesComptables = (sid: string, pieces: Pieces, annee = 0, mois = 0) =>
  pieces.map((e) => {
    const [a, m] = periodeDeDate(e.date, e.annee ?? annee, e.mois ?? mois);
    return fromEcriture({ ...e, annee: a, mois: m }, a, m, sid);
  });

const factureAttendue = (f: Facture): Json => {
  const [annee, mois] = periodeDeDate(f.date, f.annee ?? 0, f.mois ?? 0);
  return {
    numero: f.numero, client: f.client, date: f.date,
    annee: f.annee ?? annee, mois: f.mois ?? mois,
    lignes: f.lignes as unknown as Json,
    reduction: f.reduction ?? 0, avec_tva: f.avecTva ?? false,
    total_ht: Number(f.totalHT), total_tva: Number(f.totalTva), total_ttc: Number(f.totalTtc),
    taxe_sejour: Number(f.taxeSejour ?? 0), activite_id: f.activiteId ?? null,
  };
};

export const operations = {
  async validerFacture(sid: string, f: Facture, pieces: Pieces) {
    const { error } = await supabase.rpc("valider_facture", {
      p_societe: sid, p_facture: f.id, p_attendu: factureAttendue(f),
      p_ecritures: lignesComptables(sid, pieces),
    });
    if (error) throw error;
  },

  async encaisserFacture(sid: string, f: Facture, t: Omit<Transaction, "id">, pieces: Pieces) {
    const { data, error } = await supabase.rpc("encaisser_facture", {
      p_societe: sid, p_facture: f.id, p_attendu: factureAttendue(f),
      p_transaction: fromTransaction(t, ...periodeDeDate(t.date, f.annee ?? 0, f.mois ?? 0), sid),
      p_ecritures: lignesComptables(sid, pieces),
    });
    if (error) throw error;
    return data;
  },

  async annulerFacture(sid: string, id: number, date: string) {
    const { error } = await supabase.rpc("annuler_facture", {
      p_societe: sid, p_facture: id, p_date: date,
    });
    if (error) throw error;
  },

  async convertirProforma(sid: string, f: Facture, numero: string, date: string, pieces: Pieces) {
    const { error } = await supabase.rpc("convertir_proforma", {
      p_societe: sid, p_facture: f.id, p_attendu: factureAttendue(f),
      p_numero: numero, p_date: date, p_ecritures: lignesComptables(sid, pieces),
    });
    if (error) throw error;
  },

  async convertirDevis(sid: string, id: number, numero: string, date: string) {
    const { data, error } = await supabase.rpc("convertir_devis", {
      p_societe: sid, p_devis: id, p_numero: numero, p_date: date,
    });
    if (error) throw error;
    return data;
  },

  async supprimerMouvement(sid: string, id: number) {
    const { error } = await supabase.rpc("supprimer_mouvement", {
      p_societe: sid, p_mouvement: id,
    });
    if (error) throw error;
  },

  async enregistrerTransaction(sid: string, annee: number, mois: number, t: Omit<Transaction, "id">, pieces: Pieces) {
    const { data, error } = await supabase.rpc("enregistrer_transaction", {
      p_societe: sid,
      p_transaction: fromTransaction(t, ...periodeDeDate(t.date, annee, mois), sid),
      p_ecritures: lignesComptables(sid, pieces, annee, mois),
    });
    if (error) throw error;
    return data;
  },

  async payerBulletin(sid: string, b: BulletinPaieRecord, t: Omit<Transaction, "id">, pieces: Pieces) {
    const { data, error } = await supabase.rpc("payer_bulletin", {
      p_societe: sid,
      p_bulletin: b.id,
      p_attendu: {
        net_a_payer: Number(b.net_a_payer), brut: Number(b.brut),
        cnss_sal: Number(b.cnss_sal), amu_sal: Number(b.amu_sal), irpp: Number(b.irpp),
        retenues_diverses: Number(b.retenues_diverses), cnss_pat: Number(b.cnss_pat),
        amu_pat: Number(b.amu_pat), employe_id: Number(b.employe_id),
        mois: Number(b.mois), annee: Number(b.annee),
      },
      p_transaction: fromTransaction(t, ...periodeDeDate(t.date, b.annee, b.mois), sid),
      p_ecritures: lignesComptables(sid, pieces, b.annee, b.mois),
    });
    if (error) throw error;
    return data;
  },

  async mouvementStock(sid: string, annee: number, mois: number, m: Omit<MouvementStock, "id">) {
    const { data, error } = await supabase.rpc("mouvement_stock", {
      p_societe: sid,
      p_mouvement: fromMouvement(m, ...periodeDeDate(m.date, annee, mois), sid),
    });
    if (error) throw error;
    return data;
  },

  async achatStock(sid: string, annee: number, mois: number, t: Omit<Transaction, "id">, m: Omit<MouvementStock, "id">, pieces: Pieces) {
    const { data, error } = await supabase.rpc("achat_stock", {
      p_societe: sid,
      p_transaction: fromTransaction(t, ...periodeDeDate(t.date, annee, mois), sid),
      p_mouvement: fromMouvement(m, ...periodeDeDate(m.date, annee, mois), sid),
      p_ecritures: lignesComptables(sid, pieces, annee, mois),
    });
    if (error) throw error;
    return data;
  },

  async transfererStock(sid: string, source: number, destination: string, quantite: number, date: string, nomOrigine: string, nomDestination: string, reference: string | null) {
    const { error } = await supabase.rpc("transferer_stock", {
      p_societe: sid, p_article_source: source, p_activite_destination: destination,
      p_quantite: quantite, p_date: date, p_motif_sortie: `Transfert vers ${nomDestination}`,
      p_motif_entree: `Transfert depuis ${nomOrigine}`, p_reference: reference,
    });
    if (error) throw error;
  },

  async validerInventaire(sid: string, date: string, reference: string, lignes: LigneInventaire[]) {
    const { data, error } = await supabase.rpc("valider_inventaire", {
      p_societe: sid, p_date: date, p_reference: reference, p_lignes: lignes,
    });
    if (error) throw error;
    return data;
  },

  async ajouterImmobilisation(sid: string, i: Omit<Immobilisation, "id">, pieces: Pieces) {
    const { data, error } = await supabase.rpc("ajouter_immobilisation", {
      p_societe: sid, p_immobilisation: fromImmobilisation(i, sid),
      p_ecritures: lignesComptables(sid, pieces),
    });
    if (error) throw error;
    return data;
  },

  async cederImmobilisation(sid: string, id: number, patch: PatchCession, pieces: Pieces) {
    const { error } = await supabase.rpc("ceder_immobilisation", {
      p_societe: sid, p_immobilisation: id,
      p_patch: {
        societe_id: sid, date_cession: patch.dateCession, valeur_cession: patch.valeurCession,
        plus_moins_value: patch.plusMoinsValue,
      },
      p_ecritures: lignesComptables(sid, pieces),
    });
    if (error) throw error;
  },
};
