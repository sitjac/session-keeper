import crypto from "node:crypto";
import fs from "node:fs/promises";

const TAIL_READ_BYTES = 64 * 1024;

interface TailState {
  lastId?: string;
  endsWithNewline: boolean;
}

async function readTailState(filePath: string): Promise<TailState> {
  let handle: fs.FileHandle;
  try {
    handle = await fs.open(filePath, "r");
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code === "ENOENT") {
      return { endsWithNewline: true };
    }
    throw error;
  }

  try {
    const stat = await handle.stat();
    const size = Math.min(stat.size, TAIL_READ_BYTES);
    const buffer = Buffer.alloc(size);
    if (size > 0) {
      await handle.read(buffer, 0, size, stat.size - size);
    }
    const text = buffer.toString("utf8");
    const lines = text.split(/\r?\n/);
    let lastId: string | undefined;
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index]?.trim();
      if (!line) {
        continue;
      }
      try {
        const parsed = JSON.parse(line) as { id?: unknown; type?: unknown };
        if (parsed.type !== "session" && typeof parsed.id === "string" && parsed.id.length > 0) {
          lastId = parsed.id;
        }
        break;
      } catch {
        continue;
      }
    }
    return {
      lastId,
      endsWithNewline: text.endsWith("\n"),
    };
  } finally {
    await handle.close();
  }
}

function generateEntryId(existingId?: string): string {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const id = crypto.randomBytes(4).toString("hex");
    if (id !== existingId) {
      return id;
    }
  }
  return crypto.randomBytes(8).toString("hex");
}

/**
 * Append a `session_info` entry to a Pi session jsonl, overriding the displayed
 * name. Mirrors how Pi stores `/name` and `--name` changes.
 */
export async function appendPiSessionName(params: {
  filePath: string;
  name: string;
}): Promise<void> {
  const sanitizedName = params.name.replace(/[\r\n]+/g, " ").trim();
  const tail = await readTailState(params.filePath);
  const entry = {
    type: "session_info",
    id: generateEntryId(tail.lastId),
    parentId: tail.lastId ?? null,
    timestamp: new Date().toISOString(),
    name: sanitizedName,
  };
  const prefix = tail.endsWithNewline ? "" : "\n";
  await fs.appendFile(params.filePath, `${prefix}${JSON.stringify(entry)}\n`, "utf8");
}
