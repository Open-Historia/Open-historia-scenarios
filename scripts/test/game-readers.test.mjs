// Run: npm test
// The game's own readers, which the hub runs copies of (scripts/lib/game/, kept by
// scripts/copy-game-readers.mjs): a flag file and a mod file are read here with the code the game
// reads them with, so the hub releases one only if the game will take it and refuses none the
// game would take. The review of 2026-12-07 found the hub's own mod reader doing both.
//
// - The copies are the files the manifest names, byte for byte (nothing edited here).
// - Over the sample files the game is tested on too (its scripts/hub-readers/samples.json), the
//   gate gives each the answer written on it, which is the answer the game's test holds the game
//   to: one set of files, two repositories, the same verdicts.
import assert from "node:assert/strict";
import fs from "node:fs";
import test, { after } from "node:test";

import { MANIFEST, SAMPLES, copiesProblems } from "../copy-game-readers.mjs";
import { checkPostFile } from "../lib/check.mjs";
import { readFlagFile } from "../lib/flag-file.mjs";
import { readFlagFile as gameFlagReader } from "../lib/game/server/flagFile.js";
import { readModFileText } from "../lib/game/src/runtime/mods/modFile.js";
import { closeSharedRasteriser } from "../lib/svg.mjs";

after(() => closeSharedRasteriser());

const SAMPLE_FILES = JSON.parse(fs.readFileSync(SAMPLES, "utf8"));
// A sample as a file's text is read (its bytes as UTF-8, a byte order mark dropped), as the game reads one.
const fileText = (sample) => new TextDecoder().decode(new TextEncoder().encode(sample.text));
const LABELS = { flag: "`plains.ohflag.json`", mod: "`faith.ohmod.json`" };
const gate = (sample) => checkPostFile({ kind: sample.kind, primary: true, bytes: Buffer.from(sample.text, "utf8"), label: LABELS[sample.kind], isHubAddress: () => false });

test("the copies of the game's readers are the files the manifest names", () => {
  assert.deepEqual(copiesProblems(), []);
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  assert.ok(manifest.files["server/flagFile.js"] && manifest.files["src/runtime/mods/modFile.js"] && manifest.files["src/runtime/language/mods.js"]);
  assert.equal(readFlagFile, gameFlagReader, "the gate's flag-file reader is the game's file");
});

test("the gate gives every shared sample the answer the game gives it", async () => {
  assert.ok(SAMPLE_FILES.length >= 40);
  const wrong = [];
  for (const sample of SAMPLE_FILES) {
    const result = await gate(sample);
    // Released as what it was offered as: a flag file or a mod, which are .json. (A flag post
    // may also hold a picture, which is released as a picture and is not a flag file.)
    const accepted = result.released === true && result.type === "json";
    if (accepted !== sample.accept) wrong.push(`${sample.name}: the game ${sample.accept ? "takes" : "refuses"} it, the hub ${accepted ? "released" : "refused"} it (${result.problems.join(" ")})`);
    // And the game's reader, run here, says the same of the file as it was attached.
    const read = sample.kind === "flag" ? gameFlagReader(fileText(sample)) : readModFileText(fileText(sample));
    assert.equal(read.ok, sample.accept, sample.name);
  }
  assert.deepEqual(wrong, []);
});

test("what the hub releases is a file the game's reader takes", async () => {
  for (const sample of SAMPLE_FILES.filter((s) => s.accept)) {
    const result = await gate(sample);
    const released = new TextDecoder().decode(result.bytes);
    const read = sample.kind === "flag" ? gameFlagReader(released) : readModFileText(released);
    assert.equal(read.ok, true, sample.name);
  }
});

// Round two I3: what the hub released and the game then refused to install.
test("a mod the game would refuse to install is refused here, in the game's words", async () => {
  const said = async (name) => (await gate(SAMPLE_FILES.find((s) => s.name.startsWith(name)))).problems.join("\n");
  assert.match(await said("a mod whose stage picture is a web address"), /is not a mod the game will install: A picture is not a PNG, JPEG, GIF or WebP picture, or is too large\. \(at stage\.sprites\.0\.costumes\.0\.picture\)/);
  assert.match(await said("a mod whose stage picture says it is 2,100 by 2,100"), /A picture is not a PNG/);
  assert.match(await said("a mod with 16 programs the game cannot read"), /is not a mod the game will install/);
  assert.match(await said("a mod that does not say its format"), /This mod could not be read\./);
});

// Round two M3: spellings the hub refused and the game takes.
test("a mod the game takes is not refused for its spelling", async () => {
  for (const name of ["a mod whose id has spaces around it", "a mod whose name is over 80 characters until its spaces are closed up", "a mod, indented as the game saves one"]) {
    const result = await gate(SAMPLE_FILES.find((s) => s.name.startsWith(name)));
    assert.deepEqual([result.released, result.problems], [true, []], name);
  }
});
