import { describe, expect, it } from "vitest";
import { checkNumbers, numericTokens, transcriptionMatchesTextLayer } from "../../src/lib/ingest/numbers";

describe("numericTokens", () => {
  it("finds integers, decimals and percentages in order", () => {
    expect(numericTokens("Fee of 2% on 30 days, capped at 99.9 units.")).toEqual(["2", "30", "99.9"]);
  });

  it("strips thousands separators, western and Indian", () => {
    expect(numericTokens("Total 1,250,000.50 of 12,50,000")).toEqual(["1250000.50", "1250000"]);
  });

  it("does not read a list of small numbers as one figure", () => {
    expect(numericTokens("clauses 1, 2 and 3,4")).toEqual(["1", "2", "3", "4"]);
    expect(numericTokens("in 2024,300 people")).toEqual(["2024", "300"]);
  });

  it("treats 5%, 5 % and 5 percent as the same figure", () => {
    expect(numericTokens("5%")).toEqual(numericTokens("5 percent"));
    expect(numericTokens("5 %")).toEqual(["5"]);
  });

  it("keeps the digits exact", () => {
    expect(numericTokens("2.0")).not.toEqual(numericTokens("2"));
    expect(numericTokens("a sentence ending in 30.")).toEqual(["30"]);
  });

  it("returns nothing for text without digits", () => {
    expect(numericTokens("no figures here")).toEqual([]);
  });
});

describe("the number check", () => {
  const textLayer = "Platform availability 99.9% Monthly 5% of fees. Incident response 30 minutes. Cap 1,500.";

  it("passes a transcription whose numbers all occur in the text layer", () => {
    const markdown = "| Platform availability | 99.9% | 5% |\n| Incident response | 30 minutes |\nCap 1500";
    expect(checkNumbers(markdown, textLayer)).toEqual({ total: 4, missing: [] });
    expect(transcriptionMatchesTextLayer(markdown, textLayer)).toBe(true);
  });

  it("fails a transcription with a misread digit", () => {
    const markdown = "| Platform availability | 99.5% | 5% |";
    expect(checkNumbers(markdown, textLayer).missing).toEqual(["99.5"]);
    expect(transcriptionMatchesTextLayer(markdown, textLayer)).toBe(false);
  });

  it("tolerates up to two stray numbers only on a dense page", () => {
    const figures = Array.from({ length: 60 }, (_, i) => String(1000 + i));
    const dense = figures.join(" ");
    expect(transcriptionMatchesTextLayer(`${dense} 7 8`, dense)).toBe(true);
    expect(transcriptionMatchesTextLayer(`${dense} 7 8 9`, dense)).toBe(false);
    expect(transcriptionMatchesTextLayer(`${figures.slice(0, 10).join(" ")} 7 8`, dense)).toBe(false);
  });

  it("passes text with no numbers at all", () => {
    expect(transcriptionMatchesTextLayer("Only words.", textLayer)).toBe(true);
  });
});
