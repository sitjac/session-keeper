import fs from "node:fs/promises";
import path from "node:path";

import type { SessionTranscript } from "@session-keeper/shared";
import { PI_SESSIONS_DIRNAME } from "@session-keeper/shared";

import { parsePiTranscript } from "./transcript.js";

export type { PiSessionFile } from "./files.js";
export { decodePiProjectDir, discoverPiSessionFiles } from "./files.js";
export type { PiIngestResult } from "./ingest.js";
export { ingestPiFile } from "./ingest.js";
export { parsePiTranscript } from "./transcript.js";
export { appendPiSessionName } from "./writeback.js";

export async function readPiTranscript(filePath: string): Promise<SessionTranscript> {
  const raw = await fs.readFile(filePath, "utf8");
  return parsePiTranscript(raw);
}

export function piSessionsRoot(piHome: string): string {
  return path.join(piHome, PI_SESSIONS_DIRNAME);
}
