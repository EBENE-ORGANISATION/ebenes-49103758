import { useQueryClient } from "@tanstack/react-query";
import { operations } from "@/data/operations.repo";
import { logAction } from "@/lib/audit";
import { toast } from "sonner";
import { useCallback, useState } from "react";
import { ecrituresPaie } from "@/lib/ecrituresPaie";
import { supabase } from "@/lib/supabase";
import { calculerPaie, sansSoldeEnregistre, totauxBulletinEdite } from "@/lib/paie";
import { messageErreur, tauxPourMois, todayISO } from "@/lib/ebene-utils";
import { useTauxHistorique } from "@/hooks/data/useTauxHistorique";
import type { BulletinPaieRecord, Employe, MoisData, Transaction } from "@/types/ebene";
import { embaucheAvantFinMois } from "@/lib/tableauDeBord";

export { type BulletinPaieRecord };

export const useBulletinsPaie = (societeId: string | null) => {
  const qc = useQueryClient();
  const { tauxHistorique } = useTauxHistorique(societeId);
  const [bulletins, setBulletins] = useState<BulletinPaieRecord[]>([]);
  const [loading, setLoading] = useState(false);

  // ─── Chargement ────────────────────────────────────────────────────────────
  const loadBulletins = useCallback(
    async (annee: number, mois: number) => {
      if (!societeId) return;
      setLoading(true);
      try {
        const data = await qc.fetchQuery({
          queryKey: ["bulletins_paie", societeId, annee, mois],
          staleTime: 0,
          retry: false,
          queryFn: async () => {
            const { data, error } = await supabase
              .from("bulletins_paie")
              .select("*")
              .eq("societe_id", societeId)
              .eq("annee", annee)
              .eq("mois", mois)
              .order("employe_nom", { ascending: true });
            if (error) throw error;
            return (data ?? []) as BulletinPaieRecord[];
          },
        });
        setBulletins(data);
      } catch {
        setBulletins([]);
      } finally {
        setLoading(false);
      }
    },
    [societeId, qc]
  );

  // Charge tous les bulletins d'un employé (portail)
  const loadBulletinsEmploye = useCallback(
    async (employeUserId: string): Promise<BulletinPaieRecord[]> => {
      if (!societeId) return [];
      const { data } = await supabase
        .from("bulletins_paie")
        .select("*")
        .eq("societe_id", societeId)
        .eq("employe_user_id", employeUserId)
        .order("annee", { ascending: false })
        .order("mois", { ascending: false });
      return (data ?? []) as BulletinPaieRecord[];
    },
    [societeId]
  );

  // ─── Génération ────────────────────────────────────────────────────────────
  const genererBulletin = useCallback(
    async (employe: Employe, moisData: MoisData, annee: number, mois: number): Promise<boolean> => {
      if (!societeId) return false;
      const c = calculerPaie(employe, moisData, annee, mois, tauxPourMois(tauxHistorique, annee, mois));
      const totalRetenues =
        Math.round(c.cnssSal) + Math.round(c.amuSal) + Math.round(c.irpp)
        + Math.round(c.retenuesDiverses) + Math.round(c.deductionSansSolde);
      const row = {
        employe_id:       employe.id,
        employe_nom:      employe.nom,
        employe_user_id:  employe.userId ?? null,
        societe_id:       societeId,
        mois,
        annee,
        salaire_base:     Math.round(c.base),
        sursalaire:       Math.round(c.sursalaire),
        prime_anciennete: Math.round(c.primeAnciennete),
        hs_montant:       Math.round(c.hsMontant),
        primes_diverses:  Math.round(c.primesDiverses),
        indemnites:       Math.round(c.indemnites),
        brut:             Math.round(c.brut),
        cnss_sal:         Math.round(c.cnssSal),
        amu_sal:          Math.round(c.amuSal),
        irpp:             Math.round(c.irpp),
        retenues_diverses:Math.round(c.retenuesDiverses),
        // Total = somme des retenues arrondies : les congés sans solde, déduits
        // de ce total à l'affichage et en comptabilité, tombent juste.
        total_retenues:   totalRetenues,
        net_a_payer:      Math.round(c.brut) - totalRetenues,
        cnss_pat:         Math.round(c.cnssEmp),
        amu_pat:          Math.round(c.amuEmp),
        cout_employeur:   Math.round(c.coutEmployeur),
        statut:           "brouillon",
      };
      // Vérifie si un bulletin existe déjà pour cet employé/période
      // (évite de dépendre d'une contrainte UNIQUE côté DB pour le upsert)
      const { data: existing } = await supabase
        .from("bulletins_paie")
        .select("id, statut")
        .eq("employe_id", employe.id)
        .eq("societe_id", societeId)
        .eq("mois", mois)
        .eq("annee", annee)
        .maybeSingle();

      let error;
      if (existing?.id) {
        // Ne régénère pas un bulletin déjà validé ou payé
        if (existing.statut !== "brouillon") return true;
        ({ error } = await supabase
          .from("bulletins_paie")
          .update(row)
          .eq("id", existing.id)
          .eq("societe_id", societeId));
      } else {
        ({ error } = await supabase
          .from("bulletins_paie")
          .insert(row));
      }

      if (error) {
        console.error("[genererBulletin] Supabase error:", {
          message: error.message,
          code: error.code,
          details: error.details,
          hint: error.hint,
          existingId: existing?.id ?? null,
          row,
        });
      }
      return !error;
    },
    [societeId, tauxHistorique]
  );

  const genererTousBulletins = useCallback(
    async (
      employes: Employe[],
      getMois: (a: number, m: number) => MoisData,
      annee: number,
      mois: number
    ): Promise<{ ok: number; err: number }> => {
      if (!societeId) return { ok: 0, err: 0 };
      // Fiches validées, salariés déjà embauchés à la fin du mois
      const actifs = employes.filter(
        (e) => (!e.statutValidation || e.statutValidation === "valide") && embaucheAvantFinMois(e, annee, mois)
      );
      let ok = 0;
      let err = 0;
      for (const emp of actifs) {
        const moisData = getMois(annee, mois);
        const success = await genererBulletin(emp, moisData, annee, mois);
        if (success) ok++;
        else err++;
      }
      return { ok, err };
    },
    [societeId, genererBulletin]
  );

  // ─── Workflow ──────────────────────────────────────────────────────────────
  const validerBulletin = useCallback(
    async (id: string): Promise<boolean> => {
      if (!societeId) return false;
      const { data, error } = await supabase
        .from("bulletins_paie")
        .update({ statut: "valide" })
        .eq("id", id)
        .eq("societe_id", societeId)
        .eq("statut", "brouillon")
        .select("id");
      if (!error && !data?.length) {
        toast.error("Bulletin déjà validé, payé ou modifié ailleurs : rechargez la page");
        return false;
      }
      if (error) {
        toast.error("Erreur lors de la validation");
        return false;
      }
      setBulletins((prev) => prev.map((b) => (b.id === id ? { ...b, statut: "valide" } : b)));
      return true;
    },
    [societeId]
  );

  const payerBulletin = useCallback(
    async (
      id: string,
      /** Activité de l'employé : la paie y est comptée (null : sans activité). */
      activiteId: string | null = null,
    ): Promise<{ paye: boolean; comptaComplete: boolean }> => {
      if (!societeId) return { paye: false, comptaComplete: false };
      const bulletin = bulletins.find((b) => b.id === id);
      if (!bulletin) return { paye: false, comptaComplete: false };

      // Intégration comptable, à la date du paiement : la trésorerie ne voit
      // sortir que le net versé ; cotisations et IRPP restent dus (431, 433,
      // 447) jusqu'à leur reversement.
      const datePaiement = todayISO();
      const transaction: Omit<Transaction, "id"> = {
        date: datePaiement,
        desc: `Salaire net — ${bulletin.employe_nom} (${bulletin.mois}/${bulletin.annee})`,
        type: "d",
        // Égal au net du bulletin : payer_bulletin compare au montant en base.
        m: -Number(bulletin.net_a_payer),
        source: "salaires",
        auto: true,
        statut: "valide",
        activiteId,
      };
      try {
        const pieces = ecrituresPaie(bulletin, datePaiement).map((e) => ({ ...e, activiteId }));
        const transactionId = await operations.payerBulletin(societeId, bulletin, transaction, pieces);
        void logAction("INSERT", "transactions", transactionId, null, { ...transaction, id: transactionId }, societeId);
      } catch (error) {
        toast.error(messageErreur(error, "Erreur lors du paiement"));
        return { paye: false, comptaComplete: false };
      }
      const paidAt = new Date().toISOString();
      await Promise.all(["transactions", "ecritures_comptables", "bulletins_paie"].map((table) =>
        qc.invalidateQueries({ queryKey: [table, societeId] }),
      ));

      // Email via Edge Function (best-effort)
      supabase.functions
        .invoke("admin-users", {
          body: {
            action: "send_bulletin_email",
            bulletin_id: id,
          },
        })
        .catch(() => undefined);

      setBulletins((prev) =>
        prev.map((b) =>
          b.id === id ? { ...b, statut: "paye", paid_at: paidAt } : b
        )
      );
      return { paye: true, comptaComplete: true };
    },
    [bulletins, societeId, qc]
  );

  const supprimerBulletin = useCallback(async (id: string): Promise<boolean> => {
    if (!societeId) return false;
    const { error } = await supabase
      .from("bulletins_paie")
      .delete()
      .eq("id", id)
      .eq("societe_id", societeId);
    if (!error) {
      setBulletins((prev) => prev.filter((b) => b.id !== id));
    }
    return !error;
  }, [societeId]);

  // ─── Édition manuelle ──────────────────────────────────────────────────────
  // Recalcule brut, total_retenues, net_a_payer, charges patronales et coût
  // employeur à partir des champs éditables, avec les règles de calculerPaie
  // (voir totauxBulletinEdite) et les taux du mois.
  const updateBulletin = useCallback(
    async (
      id: string,
      patch: Partial<
        Pick<
          BulletinPaieRecord,
          | "salaire_base"
          | "sursalaire"
          | "prime_anciennete"
          | "hs_montant"
          | "primes_diverses"
          | "indemnites"
          | "cnss_sal"
          | "amu_sal"
          | "irpp"
          | "retenues_diverses"
        >
      >
    ): Promise<boolean> => {
      if (!societeId) return false;
      const current = bulletins.find((b) => b.id === id);
      if (!current) return false;
      if (current.statut !== "brouillon") return false;

      const next = { ...current, ...patch };
      const champs = {
        salaire_base: Math.round(next.salaire_base),
        sursalaire: Math.round(next.sursalaire),
        prime_anciennete: Math.round(next.prime_anciennete),
        hs_montant: Math.round(next.hs_montant),
        primes_diverses: Math.round(next.primes_diverses),
        indemnites: Math.round(next.indemnites),
        cnss_sal: Math.round(next.cnss_sal),
        amu_sal: Math.round(next.amu_sal),
        irpp: Math.round(next.irpp),
        retenues_diverses: Math.round(next.retenues_diverses),
      };
      const updated = {
        ...champs,
        ...totauxBulletinEdite(
          champs,
          sansSoldeEnregistre(current),
          tauxPourMois(tauxHistorique, current.annee, current.mois),
        ),
      };

      const { error } = await supabase
        .from("bulletins_paie")
        .update(updated)
        .eq("id", id)
        .eq("societe_id", societeId);
      if (error) return false;
      setBulletins((prev) => prev.map((b) => (b.id === id ? { ...b, ...updated } : b)));
      return true;
    },
    [bulletins, societeId, tauxHistorique]
  );

  return {
    bulletins,
    loading,
    loadBulletins,
    loadBulletinsEmploye,
    genererBulletin,
    genererTousBulletins,
    validerBulletin,
    payerBulletin,
    supprimerBulletin,
    updateBulletin,
  };
};

export default useBulletinsPaie;
