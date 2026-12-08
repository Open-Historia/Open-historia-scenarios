// Run: npm test
// The hub's mod posts (the game's Modding tab, mods/communityMods.js): a post
// labelled "mod" offers one .json file of the format "oh-mod", which is checked
// like every hub file and copied into a "mods-N" release.
import assert from "node:assert/strict";
import test, { after } from "node:test";

import { checkPostFile } from "../lib/check.mjs";
import { MAX_MOD_BYTES } from "../lib/content.mjs";
import { KINDS, RELEASE_PREFIX, chooseRelease, kindOfIssue, kindOfTitle, postFiles, releaseTitle } from "../lib/posts.mjs";
import { closeSharedRasteriser } from "../lib/svg.mjs";
import { png, zip } from "./fixtures.mjs";

after(() => closeSharedRasteriser());

const FILE = "https://github.com/user-attachments/files/41000001/faith-and-crowns-1.0.ohmod.json";
const IMAGE = "https://github.com/user-attachments/assets/ca7dfbf4-e719-4cf9-ad2b-234fcdb3fd3e";
const check = (bytes, { primary = true } = {}) => checkPostFile({ kind: "mod", primary, bytes, label: "`faith.ohmod.json`", isHubAddress: () => false });
const mod = (extra = {}) => ({
  format: "oh-mod",
  formatVersion: 1,
  id: "faith-and-crowns",
  name: "Faith and Crowns",
  version: "1.0",
  author: "A modder",
  description: "Faith rises in peace.",
  icon: "gear",
  programs: [{ id: "main", name: "Main", program: { format: "oh-mod-program", version: 1, variables: [], scripts: [{ when: { trigger: "turn" }, do: [{ op: "changeModStat", country: { op: "player" }, stat: { op: "text", value: "Faith" }, by: { op: "num", value: 1 } }] }] } }],
  stats: [{ id: "Faith", name: "Faith", initial: 50, min: 0, max: 100 }],
  aiRules: [],
  panels: [],
  ...extra,
});
const bytes = (value) => Buffer.from(JSON.stringify(value));

test("a mod is a kind of post, told by its label or its title, its file found as the game finds it", () => {
  assert.ok(KINDS.includes("mod"));
  assert.equal(kindOfIssue({ labels: [{ name: "mod" }] }), "mod");
  assert.equal(kindOfTitle("[Mod] Faith and Crowns"), "mod");
  const body = `### Mod name\n\nFaith and Crowns\n\n![shot](${IMAGE})\n\n### Mod file\n\n[faith.ohmod.json](${FILE})\n\n### Technical info (do not edit)\n\nMod-Id: faith-and-crowns`;
  assert.deepEqual(postFiles({ number: 3, labels: [{ name: "mod" }], body }), {
    kind: "mod",
    files: [{ source: FILE, primary: true }, { source: IMAGE, primary: false }],
  });
});

test("a mod's checked copy goes in a release of mods", () => {
  assert.equal(RELEASE_PREFIX.mod, "mods");
  assert.equal(releaseTitle("mod", "mods-1"), "Mod files (1)");
  assert.deepEqual(chooseRelease([{ tag: "scenarios-3", assets: [] }], "mod"), { tag: "mods-1", create: true });
});

test("a whole mod file is released as it is", async () => {
  const result = await check(bytes(mod()));
  assert.deepEqual(result.problems, []);
  assert.equal(result.released, true);
  assert.equal(result.type, "json");
});

test("what is not a mod is refused, with the reason", async () => {
  const refused = async (value, pattern, options) => {
    const result = await check(value, options);
    assert.equal(result.released, false);
    assert.match(result.problems.join("\n"), pattern);
  };
  // The game's own reader says no (lib/game/src/runtime/mods/modFile.js), in the game's words.
  await refused(bytes({ schema: "open-historia-scenario-bundle/2" }), /is not a mod the game will install: This mod could not be read\./);
  await refused(bytes(mod({ id: "Bad Id!" })), /is not a mod the game will install: .+ \(at id\)/);
  await refused(bytes(mod({ name: "" })), /is not a mod the game will install: .+ \(at name\)/);
  await refused(bytes(mod({ programs: [{ id: "x", program: { format: "oh-achievement-program", scripts: [] } }] })), /is not a mod the game will install: .+ \(at programs\.0/);
  await refused(bytes(mod({ programs: Array.from({ length: 17 }, (_, at) => ({ id: `p${at}`, program: { scripts: [] } })) })), /is not a mod the game will install/);
  await refused(Buffer.from(" ".repeat(MAX_MOD_BYTES + 1)), /is not a mod file|This mod's file is too large/);
  await refused(Buffer.from(`${JSON.stringify(mod()).slice(0, -1)},"description":"${"x".repeat(8_000_000)}"}`), /This mod's file is too large\./);
  // A rule every hub file is held to, beside the game's reader.
  await refused(Buffer.from(JSON.stringify(mod()).replace('"icon":"gear"', '"icon":"gear","__proto__":{"polluted":true}')), /__proto__/);
  await refused(await zip({ "mod.json": JSON.stringify(mod()) }), /not a mod file/);
  await refused(png({ width: 20, height: 20 }), /a picture, not a mod file/);
});

test("anything but the mod file attached to its post is left where it is", async () => {
  const other = await check(bytes(mod()), { primary: false });
  assert.equal(other.released, false);
  assert.equal(other.skip, true);
});
