/**
 * AcceptationCguGate
 * ─────────────────────────────────────────────────────────────────────────────
 * Affiche la modale obligatoire d’acceptation des CGU après les étapes
 * de connexion, de changement de mot de passe et de double authentification.
 * Le statut et la confirmation sont propres au compte connecté.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

type StatutCgu = Database["public"]["Functions"]["statut_cgu"]["Returns"][number];

export const AcceptationCguGate = () => {
  const {
    user, loading, mustChangePassword, recuperationMotDePasse,
    mfaRequired, isSuperAdmin, mfaFactorId, signOut,
  } = useAuth();

  if (loading || !user || mustChangePassword || recuperationMotDePasse
    || mfaRequired || (isSuperAdmin && !mfaFactorId)) return null;

  return <AcceptationCguSession key={user.id} signOut={signOut} />;
};

function AcceptationCguSession({ signOut }: { signOut?: () => Promise<void> }) {
  const { t } = useTranslation();
  const [statut, setStatut] = useState<StatutCgu | null>(null);
  const [confirmation, setConfirmation] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const active = useRef(false);
  const lectureNecessaire = statut === null;

  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    if (!lectureNecessaire) return;

    let annulee = false;
    let enCours = false;
    const lireStatut = async () => {
      if (annulee || enCours) return;
      enCours = true;
      try {
        const { data, error } = await supabase.rpc("statut_cgu");
        if (!annulee && !error && data?.[0]) setStatut(data[0]);
      } catch {
        // Les événements réseau et visibilité permettent de retenter la lecture.
      } finally {
        enCours = false;
      }
    };
    const relireSiVisible = () => {
      if (document.visibilityState === "visible") void lireStatut();
    };

    void lireStatut();
    window.addEventListener("online", lireStatut);
    document.addEventListener("visibilitychange", relireSiVisible);
    return () => {
      annulee = true;
      window.removeEventListener("online", lireStatut);
      document.removeEventListener("visibilitychange", relireSiVisible);
    };
  }, [lectureNecessaire]);

  if (!statut || statut.acceptee) return null;

  const accepter = async () => {
    if (!confirmation || envoi) return;
    setEnvoi(true);
    try {
      const { error } = await supabase.rpc("accepter_cgu", {
        _version: statut.version_courante,
        _user_agent: navigator.userAgent,
      });
      if (!active.current) return;
      if (!error) {
        setStatut({ ...statut, acceptee: true });
      } else if (error.code === "22023") {
        setConfirmation(false);
        setStatut(null);
        toast.info(t("acceptation_cgu.mise_a_jour"));
      } else {
        toast.error(t("acceptation_cgu.erreur"));
      }
    } catch {
      if (active.current) toast.error(t("acceptation_cgu.erreur"));
    } finally {
      if (active.current) setEnvoi(false);
    }
  };

  const juridique = `https://ebnservicess.com/juridique/${encodeURIComponent(statut.version_courante)}`;

  return (
    <Dialog.Root open>
      <Dialog.Portal>
        <Dialog.Content
          className="fixed inset-0 z-[9998] flex items-start sm:items-center justify-center bg-black/80 backdrop-blur-sm overflow-y-auto p-4"
          onEscapeKeyDown={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <div className="bg-background border rounded-2xl shadow-2xl w-full max-w-2xl my-4 p-6 sm:p-8 space-y-4">
            <div className="space-y-1">
              <Dialog.Title className="text-xl font-bold">{t("acceptation_cgu.titre")}</Dialog.Title>
              <Dialog.Description className="text-sm text-muted-foreground">
                {t("acceptation_cgu.introduction")}
              </Dialog.Description>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
              <a className="text-primary underline" href={`${juridique}/cgu`} target="_blank" rel="noopener">
                {t("acceptation_cgu.conditions")}
              </a>
              <a className="text-primary underline" href={`${juridique}/confidentialite`} target="_blank" rel="noopener">
                {t("acceptation_cgu.confidentialite")}
              </a>
            </div>
            <div className="flex items-start gap-2">
              <Checkbox
                id="acceptation-cgu"
                checked={confirmation}
                onCheckedChange={(checked) => setConfirmation(checked === true)}
                disabled={envoi}
              />
              <Label htmlFor="acceptation-cgu">{t("acceptation_cgu.confirmation")}</Label>
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
              <Button variant="ghost" onClick={() => signOut ? signOut() : supabase.auth.signOut()}>
                {t("acceptation_cgu.deconnexion")}
              </Button>
              <Button disabled={!confirmation || envoi} onClick={accepter}>
                {t("acceptation_cgu.accepter")}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
