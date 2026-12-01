import { describe, expect, it } from "vitest";
import { ecartAjustement } from "./stock";

describe("ecartAjustement", () => {
  it.each([
    ["Inventaire X (écart : +3)", 3],
    ["(écart : -2)", -2],
    ["(écart : 1,5)", 1.5],
    ["Casse", null],
  ])("%s → %s", (motif, attendu) => {
    expect(ecartAjustement(motif)).toBe(attendu);
  });
});
