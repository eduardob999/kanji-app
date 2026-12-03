/**
 * Builds public/tatoeba-authors.json: `{ "<sentenceId>": "<Tatoeba user>" }`
 * for every sentence the committed packs use, so contributors can be credited
 * (Tatoeba is CC-BY 2.0 FR).
 *
 * A SIDECAR, on purpose. It reads the packs and never writes them: rebuilding a
 * pack changes which sentences a quiz asks (see CLAUDE.md, "What must not
 * change"). Needs the local export `npm run sentences` downloads,
 * data/tatoeba/jpn_sentences_detailed.tsv (or TATOEBA_DIR); without it, it
 * says so and exits without touching anything.
 *
 *   node scripts/build-sentence-authors.mjs
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { createReadStream } from 'node:fs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packsDir = resolve(root, 'public/sentences');
const tatoebaDir = process.env.TATOEBA_DIR ?? resolve(root, 'data/tatoeba');
const detailed = resolve(tatoebaDir, 'jpn_sentences_detailed.tsv');
// Beside the packs rather than among them: corpus.test.ts and check-sentences
// read every file in public/sentences/ as a pack.
const out = resolve(root, 'public/tatoeba-authors.json');

if (!existsSync(detailed)) {
  console.log(`No ${detailed}; run \`npm run sentences\` to download the export. Nothing written.`);
  process.exit(0);
}

const wanted = new Set();
for (const name of readdirSync(packsDir).filter((n) => n.endsWith('.json'))) {
  const pack = JSON.parse(readFileSync(resolve(packsDir, name), 'utf8'));
  for (const list of Object.values(pack.sentences ?? {})) {
    for (const s of list) if (typeof s.id === 'number') wanted.add(s.id);
  }
}

const authors = {};
const lines = createInterface({ input: createReadStream(detailed, 'utf8'), crlfDelay: Infinity });
for await (const line of lines) {
  const [id, , , user] = line.split('\t');
  const n = Number(id);
  if (wanted.has(n) && user && user !== '\\N') authors[n] = user;
}

const ids = Object.keys(authors).sort((a, b) => Number(a) - Number(b));
const sorted = Object.fromEntries(ids.map((id) => [id, authors[id]]));
writeFileSync(out, JSON.stringify(sorted) + '\n');
const people = new Set(Object.values(sorted)).size;
console.log(`${ids.length} of ${wanted.size} sentences credited to ${people} contributors -> public/tatoeba-authors.json`);
