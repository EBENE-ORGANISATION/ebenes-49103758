import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ProtectedRoute } from "./ProtectedRoute";

const auth = vi.hoisted(() => ({ user: null as { id: string } | null, roles: [], loading: false }));
const dejaConnecte = vi.hoisted(() => vi.fn(() => false));
const plateforme = vi.hoisted(() => vi.fn(() => "web"));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth, navigateurDejaConnecte: dejaConnecte }));
vi.mock("@/lib/platform", () => ({ platform: plateforme }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

function monter({ chemin = "/", visiteur = true } = {}) {
  render(
    <MemoryRouter initialEntries={[chemin]}>
      <Routes>
        <Route path="/auth" element={<p>Connexion</p>} />
        <Route path={chemin} element={
          <ProtectedRoute visiteur={visiteur ? <p>Accueil public</p> : undefined}>
            <p>Application</p>
          </ProtectedRoute>
        } />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  auth.user = null;
  auth.loading = false;
  dejaConnecte.mockReturnValue(false);
  plateforme.mockReturnValue("web");
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("ProtectedRoute", () => {
  it("affiche l’accueil au nouveau visiteur web", () => {
    monter();
    expect(screen.getByText("Accueil public")).toBeInTheDocument();
  });

  it("redirige vers la connexion sans contenu visiteur", () => {
    monter({ visiteur: false });
    expect(screen.getByText("Connexion")).toBeInTheDocument();
  });

  it.each(["android", "electron"])("redirige vers la connexion sur %s", (cible) => {
    plateforme.mockReturnValue(cible);
    monter();
    expect(screen.getByText("Connexion")).toBeInTheDocument();
  });

  it("affiche l’application à un utilisateur connecté", () => {
    auth.user = { id: "membre" };
    monter();
    expect(screen.getByText("Application")).toBeInTheDocument();
    expect(screen.queryByText("Accueil public")).not.toBeInTheDocument();
  });

  it("affiche le chargement pendant la récupération de la session", () => {
    auth.loading = true;
    monter();
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByText("Accueil public")).not.toBeInTheDocument();
  });

  it.each(["/?code=abc", "/?token_hash=abc", "/#error=otp_expired", "/#error_description=expired", "/#access_token=abc"])(
    "redirige vers la connexion pour un retour %s",
    (url) => {
      window.history.replaceState(null, "", url);
      monter();
      expect(screen.getByText("Connexion")).toBeInTheDocument();
    },
  );

  it("redirige vers la connexion sur un navigateur déjà utilisé", () => {
    dejaConnecte.mockReturnValue(true);
    monter();
    expect(screen.getByText("Connexion")).toBeInTheDocument();
  });

  it("redirige vers la connexion depuis le cabinet", () => {
    monter({ chemin: "/cabinet" });
    expect(screen.getByText("Connexion")).toBeInTheDocument();
  });

  it("redirige vers la connexion dans la PWA installée", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(display-mode: standalone)" }));
    monter();
    expect(screen.getByText("Connexion")).toBeInTheDocument();
  });
});
