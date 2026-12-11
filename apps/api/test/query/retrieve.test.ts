import { afterAll, describe, expect, it } from "vitest";
import { disconnect, prisma, withUser } from "../../src/db/prisma";
import { hasReadyDocuments, buildKeywordQuery, retrieve, filterStillCurrent } from "../../src/services/retrieval.service";
import { createUser, embed, seedDocument, supersede } from "./helpers";

afterAll(() => disconnect());

function search(userId: string, query: string, documentIds: string[] = []) {
  return withUser(userId, (tx) => retrieve(tx, userId, { query, embedding: embed(query), documentIds }));
}

const text = (chunks: { lines: string[] }[]) => chunks.map((chunk) => chunk.lines.join(" "));

describe("buildKeywordQuery", () => {
  it("ORs the words of the question", () => {
    expect(buildKeywordQuery("What is the late payment fee?")).toBe("what | is | the | late | payment | fee");
  });

  it("keeps decimals whole and repeats nothing", () => {
    expect(buildKeywordQuery("Fee of 3.5% or 3.5 percent, v2")).toBe("fee | of | 3.5 | or | percent | v2");
  });

  it("lets no tsquery operator or quote through", () => {
    expect(buildKeywordQuery(`fee & !late | (rent) <-> 'x':* \\ "y"`)).toBe("fee | late | rent | x | y");
  });

  it("is null when the question has no word", () => {
    expect(buildKeywordQuery("?! ... &&")).toBeNull();
  });
});

describe("retrieve", () => {
  it("returns passages of current, ready versions only", async () => {
    const userId = await createUser();
    await seedDocument(userId, "Ready", [{ chunks: [{ lines: ["The warranty period is 24 months."] }] }]);
    await seedDocument(userId, "Processing", [
      { status: "processing", chunks: [{ lines: ["The warranty period is 12 months (still processing)."] }] },
    ]);
    await seedDocument(userId, "Queued", [
      { status: "queued", chunks: [{ lines: ["The warranty period is 6 months (queued)."] }] },
    ]);
    await seedDocument(userId, "Failed", [
      { status: "failed", chunks: [{ lines: ["The warranty period is 3 months (failed)."] }] },
    ]);

    const found = await search(userId, "warranty period months");

    expect(text(found)).toEqual(["The warranty period is 24 months."]);
    expect(found[0]).toMatchObject({ documentTitle: "Ready", versionNo: 1, kind: "text", pageSource: "plain" });
  });

  it("never returns a superseded version's passages, even while its rows still exist", async () => {
    const userId = await createUser();
    const { documentId } = await seedDocument(userId, "Policy", [
      { chunks: [{ lines: ["The warranty period is 12 months."] }] },
    ]);
    expect(text(await search(userId, "warranty period"))).toEqual(["The warranty period is 12 months."]);

    const v2 = await supersede(userId, documentId, {
      status: "processing",
      chunks: [{ lines: ["The warranty period is 36 months."] }],
    });
    const oldChunks = await prisma.chunk.count({ where: { versionId: { not: v2 }, documentId } });
    expect(oldChunks).toBe(1);
    expect(await search(userId, "warranty period")).toEqual([]);
    expect(await search(userId, "warranty period", [documentId])).toEqual([]);

    await prisma.documentVersion.updateMany({ where: { id: v2 }, data: { status: "ready" } });

    const found = await search(userId, "warranty period");
    expect(text(found)).toEqual(["The warranty period is 36 months."]);
    expect(found[0]?.versionNo).toBe(2);
  });

  it("never returns another user's passages, even when the scope names their document", async () => {
    const alice = await createUser();
    const bob = await createUser();
    const mine = await seedDocument(alice, "Alice notes", [{ chunks: [{ lines: ["Alice's salary is 50,000."] }] }]);
    const theirs = await seedDocument(bob, "Bob notes", [{ chunks: [{ lines: ["Bob's salary is 90,000."] }] }]);

    expect(text(await search(alice, "salary"))).toEqual(["Alice's salary is 50,000."]);
    expect(await search(alice, "salary", [theirs.documentId])).toEqual([]);
    expect(text(await search(alice, "salary", [theirs.documentId, mine.documentId]))).toEqual([
      "Alice's salary is 50,000.",
    ]);
  });

  it("honours the document scope", async () => {
    const userId = await createUser();
    const a = await seedDocument(userId, "A", [{ chunks: [{ lines: ["Notice period is 30 days in contract A."] }] }]);
    const b = await seedDocument(userId, "B", [{ chunks: [{ lines: ["Notice period is 60 days in contract B."] }] }]);
    await seedDocument(userId, "C", [{ chunks: [{ lines: ["Notice period is 90 days in contract C."] }] }]);

    expect(await search(userId, "notice period")).toHaveLength(3);
    expect(text(await search(userId, "notice period", [b.documentId]))).toEqual([
      "Notice period is 60 days in contract B.",
    ]);
    const two = await search(userId, "notice period", [a.documentId, b.documentId]);
    expect(new Set(two.map((chunk) => chunk.documentId))).toEqual(new Set([a.documentId, b.documentId]));
  });

  it("takes at most 4 passages from one document, unless the question is scoped to that document", async () => {
    const userId = await createUser();
    const clauses = (label: string, n: number) =>
      Array.from({ length: n }, (_, i) => ({ lines: [`Clause ${i + 1} of ${label} covers the termination fee.`] }));
    const big = await seedDocument(userId, "Big", [{ chunks: clauses("big", 10) }]);
    const small = await seedDocument(userId, "Small", [{ chunks: clauses("small", 2) }]);

    const unscoped = await search(userId, "termination fee");
    expect(unscoped.filter((chunk) => chunk.documentId === big.documentId)).toHaveLength(4);
    expect(unscoped.filter((chunk) => chunk.documentId === small.documentId)).toHaveLength(2);

    const bothNamed = await search(userId, "termination fee", [big.documentId, small.documentId]);
    expect(bothNamed.filter((chunk) => chunk.documentId === big.documentId)).toHaveLength(4);

    const single = await search(userId, "termination fee", [big.documentId]);
    expect(single).toHaveLength(10);
  });

  it("returns at most 12 passages overall", async () => {
    const userId = await createUser();
    for (let d = 0; d < 5; d += 1) {
      const chunks = Array.from({ length: 4 }, (_, i) => ({ lines: [`Insurance premium item ${d}-${i}.`] }));
      await seedDocument(userId, `Doc ${d}`, [{ chunks }]);
    }
    expect(await search(userId, "insurance premium")).toHaveLength(12);

    const one = await seedDocument(userId, "Long", [
      { chunks: Array.from({ length: 20 }, (_, i) => ({ lines: [`Insurance premium row ${i}.`] })) },
    ]);
    expect(await search(userId, "insurance premium", [one.documentId])).toHaveLength(12);
  });

  it("ranks a passage that both arms agree on above one found by the vector arm alone", async () => {
    const userId = await createUser();
    await seedDocument(userId, "Handbook", [
      {
        chunks: [
          { lines: ["Employees accrue vacation days every month."] },
          { lines: ["The cafeteria opens at eight."] },
          { lines: ["Parking permits are issued by the front desk."] },
        ],
      },
    ]);

    const found = await search(userId, "vacation days");

    // The vector arm returns every candidate; the keyword arm only the match.
    expect(found).toHaveLength(3);
    expect(found[0]?.lines).toEqual(["Employees accrue vacation days every month."]);
  });

  it("finds a passage by keyword through stemming and the heading path", async () => {
    const userId = await createUser();
    await seedDocument(userId, "Lease", [
      {
        chunks: [
          { headingPath: "Lease > Subletting", lines: ["The tenant needs written consent."] },
          { headingPath: "Lease > Pets", lines: ["Two cats are allowed."] },
        ],
      },
    ]);

    const found = await search(userId, "sublet");

    expect(found[0]).toMatchObject({ headingPath: "Lease > Subletting", lines: ["The tenant needs written consent."] });
  });

  it("returns a table passage with its header and row lines", async () => {
    const userId = await createUser();
    await seedDocument(userId, "Report", [
      {
        chunks: [
          {
            headingPath: "Revenue",
            tableHeader: "| Region | 2024 |\n| --- | --- |",
            lines: ["Region: North | 2024: 1,450", "Region: South | 2024: 870"],
            page: 7,
            pageSource: "vision",
          },
        ],
      },
    ]);

    const [chunk] = await search(userId, "revenue north region");

    expect(chunk).toMatchObject({
      kind: "table",
      tableHeader: "| Region | 2024 |\n| --- | --- |",
      lines: ["Region: North | 2024: 1,450", "Region: South | 2024: 870"],
      pageStart: 7,
      pageEnd: 7,
      pageSource: "vision",
      headingPath: "Revenue",
    });
  });

  it.each([
    ["SQL metacharacters", "'); DROP TABLE chunks; --"],
    ["tsquery operators", "fee & | ! ( ) : * <-> 'unbalanced"],
    ["only stop words", "the of and a"],
    ["no words at all", "?!"],
  ])("treats the question as plain words: %s", async (_name, question) => {
    const userId = await createUser();
    await seedDocument(userId, "Doc", [{ chunks: [{ lines: ["The fee is 10 dollars."] }] }]);

    // The vector arm still finds the only passage; the point is that nothing throws.
    expect(text(await search(userId, question))).toEqual(["The fee is 10 dollars."]);
  });
});

describe("hasReadyDocuments", () => {
  it("is true only when a current version is ready", async () => {
    const userId = await createUser();
    const other = await createUser();
    await seedDocument(other, "Someone else's", [{ chunks: [{ lines: ["Ready, but not yours."] }] }]);
    const check = () => withUser(userId, (tx) => hasReadyDocuments(tx, userId));

    expect(await check()).toBe(false);

    const { documentId } = await seedDocument(userId, "Mine", [{ status: "processing", chunks: [] }]);
    expect(await check()).toBe(false);

    await prisma.documentVersion.updateMany({ where: { documentId }, data: { status: "ready" } });
    expect(await check()).toBe(true);

    await supersede(userId, documentId, { status: "queued", chunks: [] });
    expect(await check()).toBe(false);
  });
});

describe("filterStillCurrent", () => {
  it("keeps only passages whose version is still current and ready, and never sees another user's", async () => {
    const userId = await createUser();
    const other = await createUser();
    const kept = await seedDocument(userId, "Kept", [{ chunks: [{ lines: ["Kept."] }] }]);
    const replaced = await seedDocument(userId, "Replaced", [{ chunks: [{ lines: ["Old."] }] }]);
    const foreign = await seedDocument(other, "Foreign", [{ chunks: [{ lines: ["Foreign."] }] }]);
    await supersede(userId, replaced.documentId, { status: "queued", chunks: [] });

    const passages = [kept, replaced, foreign].map((doc) => ({ versionId: doc.versionIds[0]! }));
    const current = await withUser(userId, (tx) => filterStillCurrent(tx, userId, passages));

    expect(current).toEqual([{ versionId: kept.versionIds[0] }]);
  });
});
