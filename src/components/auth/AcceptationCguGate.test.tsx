import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AcceptationCguGate } from "./AcceptationCguGate";

const { auth, rpc, info } = vi.hoisted(() => ({
  auth: {
    user: { id: "membre" },
    loading: false,
    mustChangePassword: false,
    recuperationMotDePasse: false,
    mfaRequired: false,
    isSuperAdmin: false,
    mfaFactorId: null,
  },
  rpc: vi.fn(),
  info: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("sonner", () => ({ toast: { info, error: vi.fn() } }));

const version = "2026-11-28";
const statut = (acceptee: boolean, versionCourante = version) => ({
  data: [{ version_courante: versionCourante, acceptee }],
  error: null,
});

beforeEach(() => {
  auth.user = { id: "membre" };
  auth.mustChangePassword = false;
  auth.mfaRequired = false;
  auth.isSuperAdmin = false;
  rpc.mockReset();
  info.mockClear();
});

afterEach(cleanup);

describe("AcceptationCguGate", () => {
  it("ne présente aucune modale si la version est déjà acceptée", async () => {
    rpc.mockResolvedValueOnce(statut(true));
    await act(async () => { render(<AcceptationCguGate />); });
    expect(rpc).toHaveBeenCalledWith("statut_cgu");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each(["mustChangePassword", "mfaRequired", "isSuperAdmin"] as const)(
    "attend la fin de l’étape d’authentification %s",
    (condition) => {
      auth[condition] = true;
      render(<AcceptationCguGate />);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it("présente les liens versionnés et active le bouton après confirmation", async () => {
    rpc.mockResolvedValueOnce(statut(false));
    render(<AcceptationCguGate />);
    await screen.findByRole("dialog");

    expect(screen.getByRole("link", { name: "acceptation_cgu.conditions" })).toHaveAttribute(
      "href", `https://ebnservicess.com/juridique/${version}/cgu`,
    );
    expect(screen.getByRole("link", { name: "acceptation_cgu.confidentialite" })).toHaveAttribute(
      "href", `https://ebnservicess.com/juridique/${version}/confidentialite`,
    );
    const bouton = screen.getByRole("button", { name: "acceptation_cgu.accepter" });
    expect(bouton).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(bouton).toBeEnabled();
  });

  it("enregistre la version affichée puis ferme la modale", async () => {
    rpc.mockResolvedValueOnce(statut(false)).mockResolvedValueOnce({ error: null });
    render(<AcceptationCguGate />);
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "acceptation_cgu.accepter" }));

    expect(rpc).toHaveBeenCalledWith("accepter_cgu", {
      _version: version,
      _user_agent: navigator.userAgent,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("relit le statut et décoche la case si la version a changé", async () => {
    const nouvelleVersion = "2026-12-01";
    rpc.mockResolvedValueOnce(statut(false))
      .mockResolvedValueOnce({ error: { code: "22023" } })
      .mockResolvedValueOnce(statut(false, nouvelleVersion));
    render(<AcceptationCguGate />);
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "acceptation_cgu.accepter" }));

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "acceptation_cgu.conditions" })).toHaveAttribute(
        "href", `https://ebnservicess.com/juridique/${nouvelleVersion}/cgu`,
      );
    });
    expect(rpc).toHaveBeenNthCalledWith(3, "statut_cgu");
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("button", { name: "acceptation_cgu.accepter" })).toBeDisabled();
    expect(info).toHaveBeenCalledWith("acceptation_cgu.mise_a_jour");
  });

  it("relance la lecture au retour du réseau après une erreur", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "hors ligne" } })
      .mockResolvedValueOnce(statut(false));
    await act(async () => { render(<AcceptationCguGate />); });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent(window, new Event("online"));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(rpc).toHaveBeenNthCalledWith(2, "statut_cgu");
  });

  it("ignore une réponse de lecture reçue après un changement de compte", async () => {
    let terminerLecture: (resultat: ReturnType<typeof statut>) => void = () => {};
    rpc.mockReturnValueOnce(new Promise((resolve) => { terminerLecture = resolve; }))
      .mockResolvedValueOnce(statut(false));
    const { rerender } = render(<AcceptationCguGate />);
    auth.user = { id: "autre-membre" };
    rerender(<AcceptationCguGate />);
    await screen.findByRole("dialog");

    await act(async () => { terminerLecture(statut(true)); });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });
});
