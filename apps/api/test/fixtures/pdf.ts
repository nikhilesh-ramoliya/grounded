import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

export interface TableSpec {
  caption?: string;
  header: string[];
  rows: string[][];
}

export interface PageSpec {
  heading?: string;
  paragraphs?: string[];
  table?: TableSpec;
  after?: string[];
  // No text layer at all, like a scan.
  blank?: boolean;
}

const PAGE = { width: 612, height: 792, margin: 56 };

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > maxWidth && line) {
      out.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) out.push(line);
  return out;
}

function drawParagraphs(page: PDFPage, font: PDFFont, paragraphs: string[], startY: number): number {
  let y = startY;
  const size = 11;
  for (const paragraph of paragraphs) {
    for (const line of wrap(paragraph, font, size, PAGE.width - 2 * PAGE.margin)) {
      page.drawText(line, { x: PAGE.margin, y, size, font });
      y -= 15;
    }
    y -= 8;
  }
  return y;
}

// Tables are drawn as ruled lines and positioned cell text, the way a report generator writes them.
function drawTable(page: PDFPage, font: PDFFont, bold: PDFFont, table: TableSpec, startY: number): number {
  let y = startY;
  const size = 10;
  const rowHeight = 18;
  const width = PAGE.width - 2 * PAGE.margin;
  const colWidth = width / table.header.length;
  const line = rgb(0.6, 0.6, 0.6);

  if (table.caption) {
    page.drawText(table.caption, { x: PAGE.margin, y, size: 11, font: bold });
    y -= 18;
  }

  const drawRow = (cells: string[], f: PDFFont) => {
    page.drawLine({ start: { x: PAGE.margin, y: y + 12 }, end: { x: PAGE.margin + width, y: y + 12 }, thickness: 0.5, color: line });
    cells.forEach((cell, i) => {
      page.drawText(cell, { x: PAGE.margin + i * colWidth + 4, y, size, font: f });
    });
    y -= rowHeight;
  };

  drawRow(table.header, bold);
  for (const row of table.rows) drawRow(row, font);
  page.drawLine({ start: { x: PAGE.margin, y: y + 12 }, end: { x: PAGE.margin + width, y: y + 12 }, thickness: 0.5, color: line });
  for (let i = 0; i <= table.header.length; i++) {
    const x = PAGE.margin + i * colWidth;
    page.drawLine({ start: { x, y: startY - (table.caption ? 18 : 0) + 12 }, end: { x, y: y + 12 }, thickness: 0.5, color: line });
  }
  return y - 10;
}

export async function makePdf(pages: PageSpec[], options: { title?: string } = {}): Promise<Buffer> {
  const doc = await PDFDocument.create();
  if (options.title) doc.setTitle(options.title);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  for (const spec of pages) {
    const page = doc.addPage([PAGE.width, PAGE.height]);
    if (spec.blank) continue;
    let y = PAGE.height - PAGE.margin;
    if (spec.heading) {
      page.drawText(spec.heading, { x: PAGE.margin, y, size: 16, font: bold });
      y -= 30;
    }
    if (spec.paragraphs?.length) y = drawParagraphs(page, font, spec.paragraphs, y);
    if (spec.table) y = drawTable(page, font, bold, spec.table, y);
    if (spec.after?.length) drawParagraphs(page, font, spec.after, y);
  }
  return Buffer.from(await doc.save());
}

export function agreementPages(fee = "2%"): PageSpec[] {
  return [
    {
      heading: "Master Services Agreement",
      paragraphs: [
        "This agreement is made between Northwind Traders Ltd (the Supplier) and Contoso Retail plc (the Customer).",
        `The Supplier charges a management fee of ${fee} of monthly revenue, invoiced on the first business day of each month.`,
        "Either party may terminate this agreement by giving 60 days written notice to the other party.",
        "Invoices are payable within 30 days of the invoice date. Late payments accrue interest at 4% above the base rate.",
      ],
    },
    {
      heading: "Schedule 1: Service Levels",
      paragraphs: ["The Supplier will meet the following service levels in each calendar quarter."],
      table: {
        caption: "Table 1. Service levels and credits",
        header: ["Service", "Target", "Measured", "Credit"],
        rows: [
          ["Platform availability", "99.9%", "Monthly", "5% of fees"],
          ["Incident response", "30 minutes", "Per incident", "2% of fees"],
          ["Incident resolution", "8 hours", "Per incident", "3% of fees"],
          ["Data export requests", "5 business days", "Per request", "1% of fees"],
          ["Scheduled maintenance notice", "72 hours", "Per event", "None"],
        ],
      },
      after: ["Service credits are capped at 15% of the fees payable in the relevant quarter."],
    },
  ];
}
