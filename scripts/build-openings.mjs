// Builds a compact FEN -> opening lookup from the CC0 Lichess chess-openings dataset.
// Source: https://github.com/lichess-org/chess-openings (CC0-1.0)
import fs from 'node:fs';
import path from 'node:path';
import { Chess } from 'chess.js';

const srcDir = process.argv[2];
const outFile = process.argv[3] ?? 'src/lib/analysis/openings.json';
const MAX_PLIES = 14;
if (!srcDir) {
  console.error('Usage: node scripts/build-openings.mjs <tsv-dir> [out-file]');
  process.exit(1);
}

function normalizeFen(chess) {
  const parts = chess.fen().split(' ');
  const hasEpCapture = chess.moves({ verbose: true }).some((m) => m.flags.includes('e'));
  return [parts[0], parts[1], parts[2], hasEpCapture ? parts[3] : '-'].join(' ');
}

const positions = new Map();
let entries = 0;
for (const letter of ['a', 'b', 'c', 'd', 'e']) {
  const file = path.join(srcDir, `${letter}.tsv`);
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  lines.shift();
  for (const line of lines) {
    const [eco, name, pgn] = line.split('\t');
    if (!eco || !name || !pgn) continue;
    entries += 1;
    const chess = new Chess();
    const moves = pgn.replace(/\d+\.(\.\.)?/g, ' ').trim().split(/\s+/).filter((m) => m && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(m));
    for (let i = 0; i < Math.min(moves.length, MAX_PLIES); i += 1) {
      try { chess.move(moves[i]); } catch { break; }
      const key = normalizeFen(chess);
      const value = `${eco}|${name}`;
      const existing = positions.get(key);
      // Prefer the longer, more specific name already in the dataset.
      if (!existing || value.length > existing.length) positions.set(key, value);
    }
  }
}

const sorted = Object.fromEntries([...positions.entries()].sort(([a], [b]) => a.localeCompare(b)));
const payload = { source: 'lichess-org/chess-openings', license: 'CC0-1.0', maxPlies: MAX_PLIES, positions: sorted };
fs.writeFileSync(outFile, JSON.stringify(payload));
const bytes = fs.statSync(outFile).size;
console.log(`openings: ${entries} lines, ${positions.size} positions, ${(bytes / 1024).toFixed(0)} KB -> ${outFile}`);
