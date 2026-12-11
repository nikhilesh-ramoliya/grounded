import { describe, expect, it } from "vitest";
import { draftReply, notFoundDraft } from "../../src/lib/answer/draft";
import { labelSources, type RetrievedChunk, type Source } from "../../src/lib/answer/prompt";

function chunk(n: number, overrides: Partial<RetrievedChunk> = {}): RetrievedChunk {
  return {
    chunkId: `00000000-0000-4000-8000-00000000000${n}`,
    documentId: `00000000-0000-4000-8000-0000000000a${n}`,
    versionId: `00000000-0000-4000-8000-0000000000b${n}`,
    documentTitle: `Document ${n}`,
    versionNo: 1,
    kind: "text",
    headingPath: "",
    pageStart: 1,
    pageEnd: 1,
    pageSource: "plain",
    lines: [`Line one of ${n}.`, `Line two of ${n}.`, `Line three of ${n}.`],
    tableHeader: null,
    ...overrides,
  };
}

const table = chunk(3, {
  kind: "table",
  tableHeader: "| Region | 2024 |\n| --- | --- |",
  lines: ["Region: North | 2024: 1,450", "Region: South | 2024: 870"],
});
const sources: Source[] = labelSources([chunk(1), chunk(2), table]);

describe("draftReply", () => {
  it("builds one citation per passage used, in order of first use, quoting the stored lines", () => {
    const draft = draftReply(
      {
        answerable: true,
        conflict: false,
        sentences: [
          { text: "Second document, third line.", cites: ["S2.3"] },
          { text: "Both documents.", cites: ["S1.1", "S2.1"] },
          { text: "Second document again.", cites: ["S2.3", "S2.1"] },
        ],
      },
      sources,
    );

    expect(draft.status).toBe("answered");
    expect(draft.content).toBe("Second document, third line. Both documents. Second document again.");
    expect(draft.sentences).toEqual([
      { text: "Second document, third line.", citations: [0] },
      { text: "Both documents.", citations: [1, 0] },
      { text: "Second document again.", citations: [0] },
    ]);
    expect(draft.citations.map(({ index, kind, source, quote }) => ({ index, kind, label: source.label, quote }))).toEqual([
      // All lines of S2 that any sentence cited, in document order.
      { index: 0, kind: "support", label: "S2", quote: "Line one of 2.\nLine three of 2." },
      { index: 1, kind: "support", label: "S1", quote: "Line one of 1." },
    ]);
  });

  it("puts the table header above the cited rows of a table passage", () => {
    const draft = draftReply(
      { answerable: true, conflict: false, sentences: [{ text: "South reached 870 in 2024.", cites: ["S3.2"] }] },
      sources,
    );

    expect(draft.citations[0]?.quote).toBe("| Region | 2024 |\n| --- | --- |\nRegion: South | 2024: 870");
  });

  it("never takes quote text from the model", () => {
    const draft = draftReply(
      {
        answerable: true,
        conflict: false,
        sentences: [{ text: "The model's own wording.", cites: ["S1.2"], quote: "A quote the model made up." }],
      },
      sources,
    );

    expect(draft.citations.map((citation) => citation.quote)).toEqual(["Line two of 1."]);
  });

  it("falls back to not found, with the closest passages, when nothing survives verification", () => {
    const draft = draftReply(
      { answerable: true, conflict: true, sentences: [{ text: "Unsupported.", cites: ["S8.1"] }] },
      sources,
    );

    expect(draft.status).toBe("not_found");
    expect(draft.sentences).toEqual([]);
    expect(draft.notes).toEqual([]);
    expect(draft.citations.map((citation) => citation.kind)).toEqual(["related", "related", "related"]);
  });
});

describe("notFoundDraft", () => {
  it("shows at most three passages, each as its opening lines within 400 characters", () => {
    const long = chunk(4, { lines: ["a".repeat(150), "b".repeat(150), "c".repeat(150)] });
    const oneHugeLine = chunk(5, { lines: ["d".repeat(900)] });

    const draft = notFoundDraft(labelSources([long, oneHugeLine, chunk(1), chunk(2)]));

    expect(draft.citations.map(({ index, kind, quote }) => ({ index, kind, quote }))).toEqual([
      { index: 0, kind: "related", quote: `${"a".repeat(150)}\n${"b".repeat(150)}` },
      { index: 1, kind: "related", quote: "d".repeat(400) },
      { index: 2, kind: "related", quote: "Line one of 1.\nLine two of 1.\nLine three of 1." },
    ]);
  });

  it("has no citations when nothing was retrieved", () => {
    expect(notFoundDraft([])).toMatchObject({ status: "not_found", citations: [], sentences: [], notes: [] });
  });
});
