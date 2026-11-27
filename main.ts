// Token Launch Radar entrypoint (Node 22, standard library only).
//
// Reads the frozen DefiLlama snapshot from /input/snapshot.json (or --input <path>),
// calibrates empirical category Mcap/TVL multiples from the snapshot's live-token protocols,
// scores all 40 watchlist protocols plus 180 early pre-token protocols below the $50M floor,
// writes /output/board.json and /output/data.js, copies dashboard/ and screenshots/ to /output,
// and builds /output/dossier.json via vendor/makefun-board.ts with world-readable modes.

import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

function ensureReadableDir(dirPath: string): void {
  mkdirSync(dirPath, { recursive: true, mode: 0o755 });
  try {
    chmodSync(dirPath, 0o755);
  } catch {
    // ignore chmod restrictions on non-POSIX filesystems
  }
}

function writeReadableFile(filePath: string, data: string | Uint8Array): void {
  writeFileSync(filePath, data, { mode: 0o644 });
  try {
    chmodSync(filePath, 0o644);
  } catch {
    // ignore chmod restrictions on non-POSIX filesystems
  }
}

const inputArg = arg('input', process.env.MAKEFUN_INPUT_DIR ?? '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token-radar: missing snapshot at ${inputFile}\n`);
  process.exit(2);
}

const outDir = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token-radar: gate check failed on board.json: ${issue}\n`);
  process.exit(1);
}

ensureReadableDir(outDir);
writeReadableFile(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeReadableFile(join(outDir, 'data.js'), dataScript(radar));

function copyDirectoryFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  ensureReadableDir(to);
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const srcPath = join(from, name);
    if (!statSync(srcPath).isFile()) continue;
    const destPath = join(to, name);
    copyFileSync(srcPath, destPath);
    try {
      chmodSync(destPath, 0o644);
    } catch {
      // ignore on Windows
    }
    copied.push(name);
  }
  return copied;
}

const dashFiles = copyDirectoryFiles(join(here, 'dashboard'), join(outDir, 'dashboard'));
const shotFiles = copyDirectoryFiles(join(here, 'screenshots'), join(outDir, 'screenshots'));

if (shotFiles.length < 3 || shotFiles.length > 4) {
  process.stderr.write(`token-radar: screenshots/ holds ${shotFiles.length} image(s); gate requires 3..4 screenshots\n`);
  process.exit(1);
}

for (const name of shotFiles) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token-radar: invalid screenshot filename screenshots/${name}\n`);
    process.exit(1);
  }
}

const dossierBytes = buildDossier(outDir, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: SCREENSHOT_CAPS,
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
});

writeReadableFile(join(outDir, 'dossier.json'), dossierBytes);

const topThree = board.slice(0, 3).map((r) => `${r.rank}.${r.slug}($${r.implied_value_usd.toLocaleString('en-US')})`).join(', ');
process.stdout.write(
  `token-radar: scored ${board.length} pre-token protocols (${radar.watchlist_size} watchlist floor + ${radar.early_size} early radar) and ${radar.live_size} live comps\n` +
    `token-radar: top ranked launches: ${topThree}\n` +
    `token-radar: wrote board.json, data.js, dashboard/ (${dashFiles.length} files), screenshots/ (${shotFiles.length} images), dossier.json (${dossierBytes.length} bytes)\n`,
);
