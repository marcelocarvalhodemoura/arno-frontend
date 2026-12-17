import { describe, expect, it } from "vitest";
import { monthsLabel } from "./charge-months";

describe("monthsLabel", () => {
  it("descreve os meses cobrados em faixas", () => {
    expect(monthsLabel([3, 4, 5, 6, 7, 8, 9, 10, 11])).toBe("março a novembro");
    expect(monthsLabel([1, 3, 4, 5, 6, 7, 8, 9, 10, 11])).toBe("janeiro e março a novembro");
    expect(monthsLabel([3, 4, 5, 6, 7, 9, 10, 11, 12])).toBe("março a julho e setembro a dezembro");
    expect(monthsLabel([])).toBe("nenhum mês");
  });
});
