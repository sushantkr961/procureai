import { extractText, getDocumentProxy } from "unpdf";
import { HttpError } from "../../lib/errors";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_TEXT_CHARS = 200_000;

export type SupportedType = "application/pdf" | "text/plain" | "text/markdown";

/**
 * Decides the file type from its content and extension, not from the
 * browser-supplied MIME type, which the client controls.
 */
export function detectType(fileName: string, bytes: Buffer): SupportedType {
  const ext = fileName.toLowerCase().split(".").pop();
  const isPdf = bytes.subarray(0, 5).toString("latin1") === "%PDF-";
  if (isPdf) {
    if (ext !== "pdf") throw new HttpError(415, "UNSUPPORTED_FILE", "File content is PDF but the name is not .pdf");
    return "application/pdf";
  }
  if (ext === "pdf") throw new HttpError(415, "UNSUPPORTED_FILE", "This .pdf file is not a valid PDF");
  if (ext !== "txt" && ext !== "md" && ext !== "markdown") {
    throw new HttpError(415, "UNSUPPORTED_FILE", "Only PDF, TXT and Markdown files are supported");
  }
  // Text files must be valid UTF-8 without binary control characters.
  const text = bytes.toString("utf8");
  if (text.includes("�") || /[\u0000-\u0008\u000E-\u001F]/.test(text)) {
    throw new HttpError(415, "UNSUPPORTED_FILE", "Text file is not valid UTF-8 text");
  }
  return ext === "txt" ? "text/plain" : "text/markdown";
}

export async function extractDocumentText(type: SupportedType, bytes: Buffer): Promise<string> {
  let text: string;
  if (type === "application/pdf") {
    try {
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      const out = await extractText(pdf, { mergePages: true });
      text = Array.isArray(out.text) ? out.text.join("\n") : out.text;
    } catch {
      throw new HttpError(422, "UNREADABLE_FILE", "Could not read text from this PDF");
    }
  } else {
    text = bytes.toString("utf8");
  }
  text = text.replace(/\r\n/g, "\n").trim();
  if (!text) throw new HttpError(422, "EMPTY_DOCUMENT", "No text found. Scanned PDFs are not supported yet.");
  return text.slice(0, MAX_TEXT_CHARS);
}
