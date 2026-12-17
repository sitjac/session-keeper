import fs from "node:fs/promises";
import path from "node:path";

import { PI_SESSIONS_DIRNAME } from "@session-keeper/shared";
import fg from "fast-glob";

export interface PiSessionFile {
  /** Absolute path to the session jsonl file. */
  path: string;
  /** Session id from the session header, falling back to the file name. */
  sessionId: string;
  /** Working directory decoded from the header or the project directory name. */
  cwd: string;
}

interface PiSessionHeader {
  type?: string;
  id?: string;
  timestamp?: string;
  cwd?: string;
}

/**
 * Decode a Pi session directory name back into the absolute cwd it represents.
 * Pi encodes `/home/ecarx/Code/foo` as `--home-ecarx-Code-foo--`.
 */
export function decodePiProjectDir(dirname: string): string {
  let normalized = dirname;
  if (normalized.startsWith("--")) {
    normalized = normalized.slice(2);
  } else if (normalized.startsWith("-")) {
    normalized = normalized.slice(1);
  }
  if (normalized.endsWith("--")) {
    normalized = normalized.slice(0, -2);
  } else if (normalized.endsWith("-")) {
    normalized = normalized.slice(0, -1);
  }
  if (!normalized) {
    return "/";
  }
  return `/${normalized.replace(/-/g, "/")}`;
}

function sessionIdFromFileName(filePath: string): string {
  const basename = path.basename(filePath, path.extname(filePath));
  const separator = basename.indexOf("_");
  return separator >= 0 ? basename.slice(separator + 1) : basename;
}

async function readSessionHeader(filePath: string): Promise<PiSessionHeader | undefined> {
  const handle = await fs.open(filePath, "r");
  try {
    const maxBytes = 1024 * 1024;
    const chunks: Buffer[] = [];
    let total = 0;
    while (total < maxBytes) {
      const buffer = Buffer.alloc(16 * 1024);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, total);
      if (bytesRead === 0) {
        break;
      }
      const chunk = buffer.subarray(0, bytesRead);
      const newline = chunk.indexOf(0x0a);
      if (newline >= 0) {
        chunks.push(chunk.subarray(0, newline));
        break;
      }
      chunks.push(chunk);
      total += bytesRead;
    }
    const line = Buffer.concat(chunks).toString("utf8").trim();
    if (!line) {
      return undefined;
    }
    const parsed = JSON.parse(line) as PiSessionHeader;
    return parsed.type === "session" ? parsed : undefined;
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

/**
 * Discover every Pi CLI session file under `piHome/sessions`.
 * Each `sessions/--encoded-cwd--/<timestamp>_<sessionId>.jsonl` maps to one session.
 */
export async function discoverPiSessionFiles(piHome: string): Promise<PiSessionFile[]> {
  const sessionsRoot = path.join(piHome, PI_SESSIONS_DIRNAME);
  const files = await fg("**/*.jsonl", {
    cwd: sessionsRoot,
    absolute: true,
    onlyFiles: true,
  });

  const discovered = await Promise.all(
    files.map(async (filePath) => {
      const header = await readSessionHeader(filePath);
      const relative = path.relative(sessionsRoot, filePath);
      const dirname = path.dirname(relative);
      const sessionId =
        typeof header?.id === "string" && header.id.trim().length > 0
          ? header.id.trim()
          : sessionIdFromFileName(filePath);
      const cwd =
        typeof header?.cwd === "string" && header.cwd.trim().length > 0
          ? header.cwd
          : decodePiProjectDir(dirname);
      return { path: filePath, sessionId, cwd };
    }),
  );

  return discovered.sort((left, right) => left.path.localeCompare(right.path));
}
