import { describe, expect, it } from "vitest";
import { detectType, extractDocumentText } from "./text";

/** Builds a minimal one-page PDF with the given text (correct xref offsets). */
function tinyPdf(text: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

describe("uploaded file handling", () => {
  it("reads text from a real PDF", async () => {
    const pdf = tinyPdf("Quotation total INR 82128");
    expect(detectType("quote.pdf", pdf)).toBe("application/pdf");
    expect(await extractDocumentText("application/pdf", pdf)).toContain("Quotation total INR 82128");
  });

  it("accepts text and markdown", async () => {
    expect(detectType("policy.md", Buffer.from("# Policy\nRule 1"))).toBe("text/markdown");
    expect(detectType("notes.txt", Buffer.from("hello"))).toBe("text/plain");
    expect(await extractDocumentText("text/plain", Buffer.from("  hello\r\nworld  "))).toBe("hello\nworld");
  });

  it("judges files by content, not by name", () => {
    expect(() => detectType("invoice.pdf", Buffer.from("not really a pdf"))).toThrow(/not a valid PDF/);
    expect(() => detectType("quote.txt", tinyPdf("x"))).toThrow(/content is PDF/);
    expect(() => detectType("tool.exe", Buffer.from("MZ..."))).toThrow(/Only PDF, TXT and Markdown/);
    expect(() => detectType("data.txt", Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe]))).toThrow(/not valid UTF-8/);
  });

  it("rejects empty documents and broken PDFs", async () => {
    await expect(extractDocumentText("text/plain", Buffer.from("   \n "))).rejects.toMatchObject({ code: "EMPTY_DOCUMENT" });
    await expect(extractDocumentText("application/pdf", Buffer.from("%PDF-1.4 garbage"))).rejects.toMatchObject({ code: "UNREADABLE_FILE" });
  });
});
