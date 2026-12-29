// D08 evidence lint. From apps/gameserver:
//   node --import tsx lint-evidence.mts
import { EVIDENCE_DOC, lintEvidenceFile } from "./src/evidence.js";

try {
  const entries = lintEvidenceFile();
  console.log(`evidence lint ok: ${entries.length} entries in ${EVIDENCE_DOC}`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`evidence lint failed: ${message}`);
  process.exitCode = 1;
}
