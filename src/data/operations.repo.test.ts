import { beforeEach, expect, it, vi } from "vitest";
import { messageErreur } from "@/lib/ebene-utils";
import { ecritureAcquisitionImmo, ecrituresDeTransaction } from "@/lib/ecrituresTresorerie";
import type { BulletinPaieRecord, Immobilisation, MouvementStock, Transaction } from "@/types/ebene";
import { operations } from "./operations.repo";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc } }));

beforeEach(() => { rpc.mockReset().mockResolvedValue({ data: 7, error: null }); });

const date = "2026-11-30";
const transaction: Omit<Transaction, "id"> = {
  date, desc: "Achat", type: "d", m: -100, source: "fournisseur", fournisseur: "Test", compte: "601",
};
const mouvement: Omit<MouvementStock, "id"> = { date, articleId: 1, type: "entree", quantite: 2, prixUnitaire: 50 };
const immo: Omit<Immobilisation, "id"> = {
  libelle: "Mobilier", dateAcquisition: date, valeurOrigine: 100, dureeAmortissement: 5,
  methode: "lineaire", comptesSYSCOHADA: { actif: "24", amortissementCumule: "284", dotation: "6813" },
};
const ligne = { societe_id: "s", annee: 2026, mois: 11, date };
const pieces = ecrituresDeTransaction(transaction, "{id}", 0, 2026, 11);

it("sérialise la transaction, l’achat et le mouvement à la période de leur date", async () => {
  await operations.enregistrerTransaction("s", 2025, 1, transaction, pieces);
  await operations.achatStock("s", 2025, 1, transaction, mouvement, pieces);
  await operations.mouvementStock("s", 2025, 1, mouvement);
  const p_transaction = expect.objectContaining({ ...ligne, montant: -100 });
  const p_ecritures = [
    expect.objectContaining({ ...ligne, numero_piece: "AC-{id}" }),
    expect.objectContaining({ ...ligne, numero_piece: "TR-{id}" }),
  ];
  const p_mouvement = expect.objectContaining({ ...ligne, article_id: 1, transaction_id: null, prix_unitaire: 50 });
  expect(rpc).toHaveBeenNthCalledWith(1, "enregistrer_transaction", { p_societe: "s", p_transaction, p_ecritures });
  expect(rpc).toHaveBeenNthCalledWith(2, "achat_stock", { p_societe: "s", p_transaction, p_mouvement, p_ecritures });
  expect(rpc).toHaveBeenNthCalledWith(3, "mouvement_stock", { p_societe: "s", p_mouvement });
});

it("envoie exactement les onze valeurs numériques du bulletin chargé", async () => {
  const attendu = {
    net_a_payer: 100, brut: 130, cnss_sal: 10, amu_sal: 4, irpp: 15, retenues_diverses: 1,
    cnss_pat: 18, amu_pat: 6, employe_id: 42, mois: 10, annee: 2026,
  };
  const b = { id: "bulletin", ...attendu, statut: "valide" } as BulletinPaieRecord;
  await operations.payerBulletin("s", b, transaction, pieces);
  expect(rpc).toHaveBeenCalledWith("payer_bulletin", {
    p_societe: "s", p_bulletin: "bulletin", p_attendu: attendu,
    p_transaction: expect.objectContaining({ ...ligne, montant: -100 }),
    p_ecritures: expect.arrayContaining([expect.objectContaining(ligne)]),
  });
});

it("transmet uniquement les informations nécessaires au transfert", async () => {
  await operations.transfererStock("s", 1, "dst", 3, "2026-11-30", "Origine", "Destination", null);
  expect(rpc).toHaveBeenCalledWith("transferer_stock", {
    p_societe: "s", p_article_source: 1, p_activite_destination: "dst", p_quantite: 3,
    p_date: "2026-11-30", p_motif_sortie: "Transfert vers Destination",
    p_motif_entree: "Transfert depuis Origine", p_reference: null,
  });
});

it("transmet les quantités physiques et renvoie le nombre d’ajustements", async () => {
  const lignes = [{ article_id: 1, physique: 0 }];
  await expect(operations.validerInventaire("s", date, "INV", lignes)).resolves.toBe(7);
  expect(rpc).toHaveBeenCalledWith("valider_inventaire", { p_societe: "s", p_date: date, p_reference: "INV", p_lignes: lignes });
});

it("sérialise l’acquisition et la cession avec leurs écritures", async () => {
  const acquisition = ecritureAcquisitionImmo({ ...immo, compteActif: "24" }, "{id}", "521");
  await operations.ajouterImmobilisation("s", immo, [acquisition]);
  await operations.cederImmobilisation("s", 1, { dateCession: date, valeurCession: 0, plusMoinsValue: -100 }, [
    { ...acquisition, numeroPiece: "CES-1" },
  ]);
  expect(rpc).toHaveBeenNthCalledWith(1, "ajouter_immobilisation", {
    p_societe: "s", p_immobilisation: expect.objectContaining({ societe_id: "s", date_acquisition: date, valeur_origine: 100 }),
    p_ecritures: [expect.objectContaining({ ...ligne, numero_piece: "IM-{id}" })],
  });
  expect(rpc).toHaveBeenNthCalledWith(2, "ceder_immobilisation", {
    p_societe: "s", p_immobilisation: 1,
    p_patch: { societe_id: "s", date_cession: date, valeur_cession: 0, plus_moins_value: -100 },
    p_ecritures: [expect.objectContaining({ ...ligne, numero_piece: "CES-1" })],
  });
});

it.each([
  ["BULLETIN_DEJA_PAYE", "Bulletin déjà payé"],
  ["BULLETIN_MODIFIE", "Bulletin modifié"],
  ["ECRITURES_PAIE_INVALIDES", "Les écritures de paie ne correspondent pas au bulletin"],
  ["STOCK_INSUFFISANT", "Détail du serveur"],
  ["ARTICLE_INTROUVABLE", "Article introuvable"],
  ["DESTINATION_AMBIGUE", "fusionnez les doublons"],
  ["MOUVEMENT_INVALIDE", "Mouvement de stock invalide"],
  ["INVENTAIRE_INVALIDE", "Inventaire invalide"],
  ["IMMOBILISATION_NON_ACTIVE", "Immobilisation introuvable"],
  ["PIECE_DIVERGENTE", "Détail du serveur"],
  ["PIECE_INVALIDE", "Numéro de pièce incomplet"],
  ["insufficient_privilege", "Vous n’avez pas les droits nécessaires"],
  ["SOCIETE_INCOHERENTE", "société de l’opération"],
])("traduit %s à partir du message PostgREST", (message, attendu) => {
  expect(messageErreur({ code: message === "insufficient_privilege" ? "42501" : "P0001", message, details: "Détail du serveur" }, "Échec")).toContain(attendu);
});

it("traduit le code PostgREST d’une fonction indisponible", () => {
  expect(messageErreur({ code: "PGRST202", message: "Unknown function" }, "Échec"))
    .toBe("Fonction indisponible sur le serveur : la mise à jour de la base n'est pas encore appliquée");
});

it("transmet les paramètres des six opérations atomiques", async () => {
  const f = {
    id: 3, numero: "FAC-3", client: "Test", date, annee: 2026, mois: 11,
    lignes: [{ description: "Article", montant: 100, quantite: 1, articleId: 2 }],
    statut: "en_attente", totalHT: 100, totalTva: 0, totalTtc: 100,
  } as const;
  const facture = { ...f, lignes: [...f.lignes], reduction: 0, avecTva: false };
  const recette = { date, desc: "Facture", type: "r", m: 100, source: "facture", factureId: 3, tresorerie: "521" } as const;
  const base = { p_societe: "s", p_facture: 3 };
  const p_attendu = {
    numero: "FAC-3", client: "Test", date, annee: 2026, mois: 11, lignes: f.lignes,
    reduction: 0, avec_tva: false, total_ht: 100, total_tva: 0, total_ttc: 100, taxe_sejour: 0, activite_id: null,
  };
  const vente = { ...pieces[0], journal: "VE", numeroPiece: "VE-FAC-3", factureId: 3, date } as const;
  const p_ecritures = [expect.objectContaining({ ...ligne, facture_id: 3, numero_piece: "VE-FAC-3" })];

  await operations.validerFacture("s", facture, [vente]);
  await expect(operations.encaisserFacture("s", facture, recette, [vente])).resolves.toBe(7);
  await operations.annulerFacture("s", 3, date);
  await operations.convertirProforma("s", facture, "FAC-4", date, []);
  await expect(operations.convertirDevis("s", 8, "FAC-5", date)).resolves.toBe(7);
  await operations.supprimerMouvement("s", 9);

  expect(rpc.mock.calls).toEqual([
    ["valider_facture", { ...base, p_attendu, p_ecritures }],
    ["encaisser_facture", { ...base, p_attendu, p_ecritures, p_transaction: expect.objectContaining({
      ...ligne, type: "r", montant: 100, source: "facture", facture_id: 3, tresorerie: "521",
    }) }],
    ["annuler_facture", { ...base, p_date: date }],
    ["convertir_proforma", { ...base, p_attendu, p_numero: "FAC-4", p_date: date, p_ecritures: [] }],
    ["convertir_devis", { p_societe: "s", p_devis: 8, p_numero: "FAC-5", p_date: date }],
    ["supprimer_mouvement", { p_societe: "s", p_mouvement: 9 }],
  ]);
});

it.each([
  ["FACTURE_INTROUVABLE", "Facture introuvable"],
  ["FACTURE_DEJA_VALIDEE", "déjà validée"],
  ["FACTURE_ANNULEE", "est annulée"],
  ["FACTURE_MODIFIEE", "Détail du serveur"],
  ["FACTURE_DEJA_PAYEE", "déjà payée"],
  ["FACTURE_NON_ENCAISSABLE", "ne peut pas être encaissée"],
  ["FACTURE_DEJA_ANNULEE", "déjà annulée"],
  ["FACTURE_NON_PROFORMA", "proforma"],
  ["DEVIS_NON_CONVERTIBLE", "Détail du serveur"],
  ["MOUVEMENT_NON_ANNULABLE", "Détail du serveur"],
  ["DROIT_INSUFFISANT", "Détail du serveur"],
  ["EXERCICE_CLOTURE: 2026", "Cet exercice est clôturé"],
])("affiche le message attendu pour %s", (message, attendu) => {
  const code = message === "DROIT_INSUFFISANT" ? "42501" : "P0001";
  expect(messageErreur({ code, message, details: "Détail du serveur" }, "Échec")).toContain(attendu);
});
