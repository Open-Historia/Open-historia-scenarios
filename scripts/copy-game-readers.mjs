// Copies the game's own readers into scripts/lib/game/, so the hub checks the game's files with
// the code the game reads them with. The hub has no reader of its own for a flag file or a mod
// file: it must release one only if the game will take it, and refuse none the game would take.
//
// The game says which files (its scripts/hub-readers/manifest.json: every shared file with the
// SHA-256 of its text, written by its scripts/hub-readers/readers.mjs) and gives the sample
// files both sides are tested on (scripts/hub-readers/samples.json).
//
//   node scripts/copy-game-readers.mjs --from <the game's checkout>            copy
//   node scripts/copy-game-readers.mjs --check                                 the copies match the manifest kept here
//   node scripts/copy-game-readers.mjs --check --from <the game's checkout>    and are the game's as it stands
//
// The copies are not edited here: change the game, then copy again. scripts/test/
// game-readers.test.mjs runs the first check on every test run.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HUB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const GAME_DIR = path.join(HUB_ROOT, "scripts/lib/game");
export const MANIFEST = path.join(GAME_DIR, "manifest.json");
export const SAMPLES = path.join(GAME_DIR, "samples.json");
const GAME_MANIFEST = "scripts/hub-readers/manifest.json";
const GAME_SAMPLES = "scripts/hub-readers/samples.json";

const lf = (text) => text.replace(/\r\n/g, "\n");
const sha256 = (text) => createHash("sha256").update(lf(text), "utf8").digest("hex");
// A path from the manifest, inside the folder it is read from or written to.
const inside = (root, file) => {
  const full = path.resolve(root, file);
  if (typeof file !== "string" || !/^[A-Za-z0-9_./-]+$/.test(file) || file.includes("..") || !full.startsWith(path.resolve(root) + path.sep)) throw new Error(`not a file of the game: ${file}`);
  return full;
};

/** What differs between the copies kept here and the manifest kept here: a list of sentences, empty when none. */
export const copiesProblems = () => {
  if (!fs.existsSync(MANIFEST)) return ["scripts/lib/game/manifest.json is missing: run node scripts/copy-game-readers.mjs --from <the game's checkout>"];
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  const problems = [];
  for (const [file, hash] of Object.entries(manifest.files)) {
    const copy = inside(GAME_DIR, file);
    if (!fs.existsSync(copy)) problems.push(`scripts/lib/game/${file} is missing`);
    else if (sha256(fs.readFileSync(copy, "utf8")) !== hash) problems.push(`scripts/lib/game/${file} is not the game's file (it was edited here, or the manifest is from another copy)`);
  }
  if (!fs.existsSync(SAMPLES)) problems.push("scripts/lib/game/samples.json is missing");
  else if (sha256(fs.readFileSync(SAMPLES, "utf8")) !== manifest.samples) problems.push("scripts/lib/game/samples.json is not the game's sample set");
  // Nothing else in the folder: a file the manifest does not name is not the game's.
  const known = new Set([...Object.keys(manifest.files), "manifest.json", "samples.json"]);
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (!known.has(path.relative(GAME_DIR, full).split(path.sep).join("/"))) problems.push(`scripts/lib/game/${path.relative(GAME_DIR, full).split(path.sep).join("/")} is not in the manifest`);
    }
  };
  walk(GAME_DIR);
  return problems;
};

/** What differs between the game's checkout and the copies kept here. */
export const gameProblems = (game) => {
  const theirs = lf(fs.readFileSync(inside(game, GAME_MANIFEST), "utf8"));
  const problems = [];
  if (!fs.existsSync(MANIFEST) || lf(fs.readFileSync(MANIFEST, "utf8")) !== theirs) problems.push("the game's manifest is not the one kept here");
  for (const [file, hash] of Object.entries(JSON.parse(theirs).files)) {
    if (sha256(fs.readFileSync(inside(game, file), "utf8")) !== hash) problems.push(`the game's ${file} is not what its own manifest says: run node scripts/hub-readers/readers.mjs in the game first`);
  }
  return problems;
};

const copy = (game) => {
  const manifestText = lf(fs.readFileSync(inside(game, GAME_MANIFEST), "utf8"));
  const manifest = JSON.parse(manifestText);
  const stale = gameProblems(game).filter((line) => line.includes("its own manifest"));
  if (stale.length) throw new Error(stale.join("\n"));
  fs.rmSync(GAME_DIR, { recursive: true, force: true });
  for (const file of Object.keys(manifest.files)) {
    const to = inside(GAME_DIR, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, lf(fs.readFileSync(inside(game, file), "utf8")));
  }
  fs.writeFileSync(SAMPLES, lf(fs.readFileSync(inside(game, GAME_SAMPLES), "utf8")));
  fs.writeFileSync(MANIFEST, manifestText);
  return Object.keys(manifest.files).length;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf("--from");
  const game = at === -1 ? null : path.resolve(process.argv[at + 1] ?? "");
  if (process.argv.includes("--check")) {
    const problems = [...copiesProblems(), ...(game ? gameProblems(game) : [])];
    if (problems.length) {
      console.error(problems.join("\n"));
      process.exit(1);
    }
    console.log(game ? "the copies are the game's readers as that checkout has them" : "the copies match the manifest");
  } else if (!game) {
    console.error("say where the game is: node scripts/copy-game-readers.mjs --from <the game's checkout>");
    process.exit(1);
  } else {
    const count = copy(game);
    const problems = copiesProblems();
    if (problems.length) {
      console.error(problems.join("\n"));
      process.exit(1);
    }
    console.log(`copied ${count} files, the manifest and the samples into scripts/lib/game/`);
  }
}
