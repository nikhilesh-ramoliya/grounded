import { describe, expect, it } from "vitest";
import { AiError } from "../../src/ai/provider";
import { type CitableSource, verifyAnswer } from "../../src/lib/answer/verify";

const lease: CitableSource = {
  label: "S1",
  lines: [
    "The lease starts on 1 March 2024.",
    "Rent is 1,250.50 per month.",
    "A late fee of 5 percent applies after 10 days.",
  ],
  tableHeader: null,
};

const revenue: CitableSource = {
  label: "S2",
  lines: ["Region: North | 2023: 1,200 | 2024: 1,450", "Region: South | 2023: 900 | 2024: 870"],
  tableHeader: "| Region | 2023 | 2024 |\n| --- | --- | --- |\nAll figures in thousands, as of 31 December",
};

const sources = [lease, revenue];

function reply(sentences: { text: string; cites: string[] }[], extra: { answerable?: boolean; conflict?: boolean } = {}) {
  return { answerable: extra.answerable ?? true, sentences, conflict: extra.conflict ?? false };
}

function answered(result: ReturnType<typeof verifyAnswer<CitableSource>>) {
  if (result.status !== "answered") throw new Error("expected an answered verdict");
  return result;
}

describe("verifyAnswer", () => {
  it("keeps a sentence that cites a real line, and resolves the id to that line", () => {
    const result = answered(verifyAnswer(reply([{ text: "Rent is due monthly.", cites: ["S1.2"] }]), sources));

    expect(result.sentences).toEqual([{ text: "Rent is due monthly.", cites: [{ source: lease, lineIndex: 1 }] }]);
    expect(result.notes).toEqual([]);
  });

  it("drops a sentence that cites nothing", () => {
    const result = answered(
      verifyAnswer(
        reply([
          { text: "The lease has a late fee.", cites: ["S1.3"] },
          { text: "Leases like this are common.", cites: [] },
        ]),
        sources,
      ),
    );

    expect(result.sentences.map((s) => s.text)).toEqual(["The lease has a late fee."]);
  });

  it("discards ids that were not in the sources, and drops the sentence when none is left", () => {
    const result = answered(
      verifyAnswer(
        reply([
          { text: "The lease has a late fee.", cites: ["S9.1", "S1.3", "S1.99", "S1.0", "S1", "page 4", ""] },
          { text: "The tenant may sublet.", cites: ["S7.1", "S2.3"] },
        ]),
        sources,
      ),
    );

    expect(result.sentences).toEqual([{ text: "The lease has a late fee.", cites: [{ source: lease, lineIndex: 2 }] }]);
  });

  it("accepts an id written with brackets or in lower case, once", () => {
    const result = answered(
      verifyAnswer(reply([{ text: "Rent is due monthly.", cites: ["[S1.2]", " s1.2 ", "S1.2"] }]), sources),
    );

    expect(result.sentences[0]?.cites).toEqual([{ source: lease, lineIndex: 1 }]);
  });

  it("drops a sentence whose number is not in the lines it cites", () => {
    const verdict = verifyAnswer(reply([{ text: "The late fee is 15 percent.", cites: ["S1.3"] }]), sources);

    expect(verdict.status).toBe("not_found");
  });

  it("does not let a number be borrowed from a line the sentence did not cite", () => {
    const verdict = verifyAnswer(reply([{ text: "In 2024 rent is 1,250.50 per month.", cites: ["S1.2"] }]), sources);

    expect(verdict.status).toBe("not_found");
  });

  it("checks numbers across all of a sentence's cited lines together", () => {
    const result = answered(
      verifyAnswer(reply([{ text: "From 1 March 2024 rent is 1,250.50 per month.", cites: ["S1.1", "S1.2"] }]), sources),
    );

    expect(result.sentences).toHaveLength(1);
  });

  it("accepts a number that is only in the table header of a cited row", () => {
    const result = answered(
      verifyAnswer(reply([{ text: "As of 31 December, North stood at 1,450 in 2024.", cites: ["S2.1"] }]), sources),
    );

    expect(result.sentences).toHaveLength(1);
  });

  it("does not accept a number from a table row that was not cited", () => {
    const verdict = verifyAnswer(reply([{ text: "North stood at 870 in 2024.", cites: ["S2.1"] }]), sources);

    expect(verdict.status).toBe("not_found");
  });

  it("treats spellings of one figure as equal: thousands separators and percent signs", () => {
    const result = answered(
      verifyAnswer(
        reply([
          { text: "Rent is 1250.50 per month.", cites: ["S1.2"] },
          { text: "North reached 1450.", cites: ["S2.1"] },
          { text: "The late fee is 5%.", cites: ["S1.3"] },
        ]),
        sources,
      ),
    );

    expect(result.sentences).toHaveLength(3);
    expect(result.notes).toEqual([]);
  });

  it("still tells different figures apart", () => {
    const verdict = verifyAnswer(
      reply([
        { text: "Rent is 1,250.5 per month.", cites: ["S1.2"] },
        { text: "Rent is 1,250 per month.", cites: ["S1.2"] },
        { text: "Rent is 250.50 per month.", cites: ["S1.2"] },
      ]),
      sources,
    );

    expect(verdict.status).toBe("not_found");
  });

  it("removes line ids the model wrote into the sentence, so they are neither shown nor read as figures", () => {
    const result = answered(
      verifyAnswer(reply([{ text: "A late fee applies [S1.3]. ", cites: ["S1.3"] }]), sources),
    );

    expect(result.sentences[0]?.text).toBe("A late fee applies.");
  });

  it("does not treat an id written into the sentence as a citation", () => {
    const verdict = verifyAnswer(reply([{ text: "A late fee applies [S1.3].", cites: [] }]), sources);

    expect(verdict.status).toBe("not_found");
  });

  it("is not found when every sentence is dropped", () => {
    const verdict = verifyAnswer(
      reply([
        { text: "The deposit is 3,000.", cites: ["S1.2"] },
        { text: "The landlord is Acme.", cites: ["S4.1"] },
        { text: "   ", cites: ["S1.1"] },
      ]),
      sources,
    );

    expect(verdict).toEqual({ status: "not_found" });
  });

  it("is not found when the model says the sources do not answer, whatever sentences it sent along", () => {
    const verdict = verifyAnswer(
      reply([{ text: "Rent is due monthly.", cites: ["S1.2"] }], { answerable: false }),
      sources,
    );

    expect(verdict).toEqual({ status: "not_found" });
  });

  it("is not found when an answerable reply has no sentences", () => {
    expect(verifyAnswer(reply([]), sources)).toEqual({ status: "not_found" });
  });

  it("notes that sentences were withheld when some, but not all, were dropped", () => {
    const result = answered(
      verifyAnswer(
        reply([
          { text: "Rent is 1,250.50 per month.", cites: ["S1.2"] },
          { text: "The deposit is 3,000.", cites: ["S1.2"] },
        ]),
        sources,
      ),
    );

    expect(result.sentences.map((s) => s.text)).toEqual(["Rent is 1,250.50 per month."]);
    expect(result.notes).toEqual(["sentences_withheld"]);
  });

  it("notes a conflict the model reported", () => {
    const result = answered(
      verifyAnswer(
        reply(
          [
            { text: "One table gives North 1,450 for 2024.", cites: ["S2.1"] },
            { text: "The lease starts in 2024.", cites: ["S1.1"] },
            { text: "Something unsupported.", cites: [] },
          ],
          { conflict: true },
        ),
        sources,
      ),
    );

    expect(result.notes).toEqual(["sentences_withheld", "sources_conflict"]);
  });

  it("only knows the sources it is given: an id from a withdrawn source is unknown", () => {
    const verdict = verifyAnswer(reply([{ text: "North stood at 1,450 in 2024.", cites: ["S2.1"] }]), [lease]);

    expect(verdict.status).toBe("not_found");
  });

  it.each([
    ["null", null],
    ["a string", "Rent is 1,250.50"],
    ["missing fields", { sentences: [] }],
    ["sentences of the wrong shape", { answerable: true, conflict: false, sentences: ["Rent is due."] }],
    ["cites of the wrong shape", { answerable: true, conflict: false, sentences: [{ text: "x", cites: "S1.1" }] }],
  ])("rejects a malformed reply (%s) as a provider failure, not as not found", (_name, malformed) => {
    expect(() => verifyAnswer(malformed, sources)).toThrowError(AiError);
    expect(() => verifyAnswer(malformed, sources)).toThrowError(expect.objectContaining({ kind: "bad_output" }));
  });
});
