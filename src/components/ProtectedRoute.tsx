import { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth, AppRole, navigateurDejaConnecte } from "@/hooks/useAuth";
import { platform } from "@/lib/platform";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

function retourConnexion(search: string, hash: string, routeSearch: string) {
  return [search, hash.slice(1), routeSearch].some((query) => {
    const params = new URLSearchParams(query);
    return ["code", "token_hash", "error", "error_description", "access_token"].some((key) => params.has(key));
  });
}

interface Props {
  children: ReactNode;
  visiteur?: ReactNode;
  requireRoles?: AppRole[]; // OR-logic
}

export const ProtectedRoute = ({ children, requireRoles, visiteur }: Props) => {
  const { user, roles, loading } = useAuth();
  const location = useLocation();
  const { t } = useTranslation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 role="status" aria-label={t("accueil.chargement")} className="size-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) {
    if (
      visiteur != null &&
      platform() === "web" &&
      !window.matchMedia?.("(display-mode: standalone)").matches &&
      location.pathname === "/" &&
      !navigateurDejaConnecte() &&
      !retourConnexion(window.location.search, window.location.hash, location.search)
    ) {
      return <>{visiteur}</>;
    }
    return <Navigate to="/auth" replace />;
  }

  if (requireRoles && requireRoles.length > 0) {
    const ok = requireRoles.some((r) => roles.includes(r));
    if (!ok) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
          <h1 className="text-2xl font-bold mb-2">{t("protected_route.denied_title")}</h1>
          <p className="text-muted-foreground">{t("protected_route.denied_msg")}</p>
        </div>
      );
    }
  }

  return <>{children}</>;
};