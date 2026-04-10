import { describe, expect, it } from "vitest";
import { buildHighlightedParts } from "./highlight";

describe("buildHighlightedParts", () => {
  it("highlights matching words", () => {
    const parts = buildHighlightedParts("Neon light and cyberpunk city", ["neon", "cyberpunk"]);
    expect(parts.some((part) => part.highlighted)).toBe(true);
  });

  it("returns plain text when words are empty", () => {
    const parts = buildHighlightedParts("hello", []);
    expect(parts).toEqual([{ text: "hello", highlighted: false }]);
  });
});

