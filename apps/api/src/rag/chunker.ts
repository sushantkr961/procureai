/**
 * Splits markdown/text policies into chunks that keep their section heading,
 * so every retrieved passage can be cited as "Document › Section".
 */

export interface Chunk {
  index: number;
  heading: string | null;
  content: string;
}

export interface ChunkOptions {
  maxChars?: number;
  overlapChars?: number;
}

export function chunkText(text: string, opts: ChunkOptions = {}): Chunk[] {
  const maxChars = Math.max(50, opts.maxChars ?? 900);
  // The overlap must be smaller than a chunk, or splitting never moves forward.
  const overlap = Math.min(Math.max(0, opts.overlapChars ?? 120), Math.floor(maxChars / 2));
  const lines = text.replace(/\r\n/g, "\n").split("\n");

  // 1. Group lines into sections by markdown heading.
  const sections: { heading: string | null; body: string[] }[] = [];
  let current: { heading: string | null; body: string[] } = { heading: null, body: [] };
  for (const line of lines) {
    const h = /^(#{1,4})\s+(.+)$/.exec(line.trim());
    if (h) {
      if (current.body.join("").trim()) sections.push(current);
      current = { heading: h[2]!.trim(), body: [] };
    } else {
      current.body.push(line);
    }
  }
  if (current.body.join("").trim()) sections.push(current);

  // 2. Split long sections on paragraph/sentence boundaries with a small overlap.
  const chunks: Chunk[] = [];
  for (const section of sections) {
    const body = section.body.join("\n").trim();
    for (const piece of splitLong(body, maxChars, overlap)) {
      chunks.push({ index: chunks.length, heading: section.heading, content: piece });
    }
  }
  return chunks;
}

function splitLong(text: string, max: number, overlap: number): string[] {
  if (text.length <= max) return [text];
  const units = text.split(/(?<=\n)\s*\n|(?<=[.;])\s+(?=\S)/).filter((u) => u.trim());
  const out: string[] = [];
  let buf = "";
  for (const unit of units) {
    if (buf && buf.length + unit.length + 1 > max) {
      out.push(buf.trim());
      buf = buf.slice(-overlap);
    }
    // A single unit longer than max is hard-split.
    if (unit.length > max) {
      for (let i = 0; i < unit.length; i += max - overlap) out.push(unit.slice(i, i + max).trim());
      buf = "";
      continue;
    }
    buf += (buf ? " " : "") + unit.trim();
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}
