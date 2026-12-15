import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import App from "./App";

vi.mock("@/lib/platform", () => ({ isAndroid: () => true }));
vi.mock("@/lib/appVersion", () => ({ default: "1.0.0" }));
vi.mock("@/hooks/useAuth", () => ({ AuthProvider: ({ children }: React.PropsWithChildren) => children }));
vi.mock("./pages/Index", () => ({ default: () => null }));
vi.mock("./pages/Auth", () => ({ default: () => null }));
vi.mock("@/components/ProtectedRoute", () => ({ ProtectedRoute: () => null }));
vi.mock("@/components/auth/ForceChangePasswordGate", () => ({ ForceChangePasswordGate: () => null }));
vi.mock("@/components/auth/MfaGate", () => ({ MfaGate: () => null }));
vi.mock("@/components/auth/MfaEnrollRequiredGate", () => ({ MfaEnrollRequiredGate: () => null }));
vi.mock("@/components/auth/AcceptationCguGate", () => ({ AcceptationCguGate: () => null }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function demarrerAndroid(canal?: string) {
  vi.useFakeTimers();
  vi.stubEnv("VITE_CANAL", canal);
  const requete = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ tag_name: "v2.0.0", assets: [{ name: "Ebene-Suite.apk", browser_download_url: "https://ebnservicess.com/apk" }] }),
  });
  vi.stubGlobal("fetch", requete);
  render(<App />);
  await act(() => vi.advanceTimersByTimeAsync(6000));
  return requete.mock.calls.map(([url]) => url);
}

const github = expect.stringMatching(/^https:\/\/api\.github\.com\//);

it("ne contacte pas GitHub sur Play", async () => {
  expect(await demarrerAndroid("play")).not.toContainEqual(github);
});

it("affiche la mise à jour APK hors Play", async () => {
  expect(await demarrerAndroid()).toContainEqual(github);
  expect(screen.getByText("Mise à jour disponible")).toBeInTheDocument();
});
