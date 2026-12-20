// Run: npm test
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

// A made-up map, whose sample stands in for the real one's: the hand-drawn map
// itself is never in this repository. (Set before the checker's process starts.)
let seed = 7;
const random = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
const shape = () => {
  const ring = Array.from({ length: 60 }, () => [Math.round((random() * 340 - 170) * 1e5) / 1e5, Math.round((random() * 160 - 80) * 1e5) / 1e5]);
  return { type: "Feature", properties: { id: `r${seed}` }, geometry: { type: "Polygon", coordinates: [[...ring, ring[0]]] } };
};
const mapOf = (features) => ({ type: "FeatureCollection", features });
const OLD = Array.from({ length: 400 }, shape);
const OTHER = Array.from({ length: 400 }, shape);
const { knownMaps, sampleOf, shareOf, tooMuchShared } = await import("../lib/hand-drawn-map.mjs");
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "hub-map-"));
after(() => fs.rmSync(folder, { recursive: true, force: true }));
const bytes = Buffer.from(Uint32Array.from(sampleOf(mapOf(OLD))).buffer);
fs.writeFileSync(path.join(folder, "sample.json"), JSON.stringify({ versions: [bytes.toString("base64")] }));
process.env.HUB_HAND_DRAWN_MAP = path.join(folder, "sample.json");

const { REVIEW_LABEL } = await import("../lib/posts.mjs");
const { HELD_MARKER } = await import("../lib/comments.mjs");
const { at, fakeHub, post, run } = await import("./fake-client.mjs");
const { scenario, scenarioZip } = await import("./fixtures.mjs");

const share = (features) => shareOf(sampleOf(mapOf(features)));

test("a map is measured both ways round: how much of the old map it holds, and how much of it is the old map", () => {
  assert.deepEqual(share(OLD), { ofMap: 1, ofUpload: 1 });
  assert.deepEqual(share(OTHER), { ofMap: 0, ofUpload: 0 });
  // A fifth of the old map, cut out: little of the old map, and nothing else in it.
  const cut = share(OLD.slice(0, 80));
  assert.ok(cut.ofMap > 0.15 && cut.ofMap < 0.25, String(cut.ofMap));
  assert.equal(cut.ofUpload, 1);
  assert.equal(tooMuchShared(cut), true);
  // A fifth of it among four times as much of something else is under the line.
  assert.equal(tooMuchShared(share([...OLD.slice(0, 80), ...OTHER.slice(0, 320)])), false);
  assert.equal(tooMuchShared(share([...OLD.slice(0, 200), ...OTHER, ...OTHER.map(() => shape())])), true, "half of the old map, however much is added to it");
  // Points moved by less than the game's own rounding still match.
  const nudged = OLD.map((feature) => ({ ...feature, geometry: { ...feature.geometry, coordinates: feature.geometry.coordinates.map((ring) => ring.map(([x, y]) => [x + 1e-6, y - 1e-6])) } }));
  assert.ok(share(nudged).ofMap > 0.95);
  // A few borders alone say nothing of the whole.
  assert.equal(share(OLD.slice(0, 2)).ofUpload, 0);
  assert.deepEqual(shareOf(sampleOf({ features: [null, { geometry: { coordinates: ["a", null, [1]] } }] })), { ofMap: 0, ofUpload: 0 });
});

test("the sample kept here is a sample: about one point in eight, as 32-bit hashes", () => {
  const { versions } = JSON.parse(fs.readFileSync(new URL("../../data/hand-drawn-map.json", import.meta.url), "utf8"));
  assert.ok(versions.length >= 1);
  for (const version of versions) {
    const size = Buffer.from(version, "base64").length;
    assert.equal(size % 4, 0);
    assert.ok(size / 4 > 10000 && size / 4 < 20000);
  }
  assert.equal(knownMaps().length, 1, "these tests read the made-up one");
});

const URL1 = "https://github.com/user-attachments/files/901/old.zip";
const URL2 = "https://github.com/user-attachments/files/902/new.zip";
const withMap = (features, extra = {}) => scenarioZip(scenario({ assets: { regionsGeojson: { mode: "embedded", data: mapOf(features) } }, ...extra }));
const index = (hub) => JSON.parse(hub.data["index.json"]).posts.map((entry) => entry.number);
const heldComments = (hub, number) => [...hub.comments.values()].filter((comment) => comment.number === number && comment.body.startsWith(HELD_MARKER));
const labelled = (hub, number) => hub.issues.get(number).labels.some((label) => label.name === REVIEW_LABEL);

test("a post on the old map goes under review before it is ever listed, and a maintainer can clear it", async () => {
  const hub = fakeHub({ issues: [post(1, "scenario", URL1), post(2, "scenario", URL2)], files: { [URL1]: withMap(OLD), [URL2]: withMap(OTHER) } });
  await run(hub);
  assert.deepEqual(index(hub), [2]);
  assert.equal(labelled(hub, 1), true);
  assert.equal(labelled(hub, 2), false);
  assert.equal(heldComments(hub, 1).length, 1);
  assert.match(heldComments(hub, 1)[0].body, /holds 100% of the old hand-drawn world map/);

  await run(hub, { now: at(30) });
  assert.equal(heldComments(hub, 1).length, 1, "said once");

  // The label off: back on the hub, and not held again for the same file.
  hub.issues.get(1).labels = hub.issues.get(1).labels.filter((label) => label.name !== REVIEW_LABEL);
  await run(hub, { now: at(60) });
  assert.deepEqual(index(hub).sort(), [1, 2]);
  hub.issues.get(1).body = `${URL1}\nNew words.`;
  await run(hub, { now: at(90) });
  assert.equal(labelled(hub, 1), false);

  // Another file on the old map is another matter.
  hub.files.set(URL1, withMap(OLD.slice(0, 300)));
  hub.issues.get(1).body = `${URL1}\nA new file.`;
  await run(hub, { now: at(120) });
  assert.equal(labelled(hub, 1), true);
  assert.deepEqual(index(hub), [2]);
  assert.equal(heldComments(hub, 1).length, 1);
});

test("a label that cannot be put on keeps the post off the hub all the same, and is tried again", async () => {
  const hub = fakeHub({ issues: [post(1, "scenario", URL1)], files: { [URL1]: withMap(OLD) } });
  const { addLabel } = hub.client;
  hub.client.addLabel = async () => { throw new Error("GitHub answered 502"); };
  await run(hub);
  assert.deepEqual(index(hub), []);
  hub.client.addLabel = addLabel;
  await run(hub, { now: at(30) });
  assert.equal(labelled(hub, 1), true);
  assert.equal(heldComments(hub, 1).length, 1);
});

test("a map released before the hub compared maps is measured and named in the log, not held", async () => {
  const hub = fakeHub({ issues: [post(1, "scenario", URL1)], files: { [URL1]: withMap(OLD) } });
  await run(hub);
  // As a state file from before: released, nothing known of its map.
  hub.issues.get(1).labels = [{ name: "scenario" }];
  const state = JSON.parse(hub.data["state.json"]);
  delete state.posts[1].held;
  delete state.posts[1].review;
  for (const key of ["mapRead", "mapNew", "mapShare"]) delete state.posts[1].files[0][key];
  hub.data["state.json"] = JSON.stringify(state);
  for (const release of hub.releases) for (const asset of release.assets) hub.files.set(asset.url, hub.uploaded.get(asset.name));
  const said = [];
  const { summary } = await run(hub, { now: at(30), log: (line) => said.push(line) });
  assert.equal(summary.mapsRead, 1);
  assert.equal(labelled(hub, 1), false);
  assert.deepEqual(index(hub), [1]);
  assert.ok(said.some((line) => /^#1: released, and its map shares 100% of the hand-drawn map/.test(line)), said.join("\n"));
  const again = await run(hub, { now: at(60) });
  assert.equal(again.summary.mapsRead, 0);
});
