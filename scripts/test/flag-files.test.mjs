// Run: npm test
// Flags published from the game's Community tab (communityFlags.js, the
// game's server/flagFile.js): the owner's ruling of 2026-12-03 is that no SVG
// is shared anywhere. A flag post offers a flag file (.ohflag.json): the flag
// creator's design, read field by field, and its picture as a PNG. The hub
// releases the file written again from what it read, and the picture beside
// it for the game's cards.
import assert from "node:assert/strict";
import test, { after } from "node:test";

import { checkPostFile } from "../lib/check.mjs";
import { readFlagFile } from "../lib/flag-file.mjs";
import { pictureAssetName, postFiles } from "../lib/posts.mjs";
import { closeSharedRasteriser } from "../lib/svg.mjs";
import { REPLACED_COPY_MINUTES } from "../lib/sync.mjs";
import { at, fakeHub, installed, post, run } from "./fake-client.mjs";
import { png } from "./fixtures.mjs";

after(() => closeSharedRasteriser());

const FLAG_FILE = "https://github.com/user-attachments/files/61000001/plains.ohflag.json";
const FLAG_FILE_V2 = "https://github.com/user-attachments/files/61000002/plains.ohflag.json";
const IMAGE = "https://github.com/user-attachments/assets/bbbbbbbb-1111-2222-3333-444444444444";
const PICTURE = png({ width: 48, height: 32, color: [31, 107, 69, 255] });
const design = (layers) => ({
  format: "oh-flag",
  version: 1,
  ratio: { h: 2, w: 3 },
  layers: layers ?? [
    { id: "a", kind: "rect", x: 450, y: 100, w: 900, h: 200, fill: "#1f6b45", stretch: true },
    { id: "b", kind: "star", x: 450, y: 300, w: 150, h: 150, fill: "#e3b23c", points: 5, inner: 0.4 },
    { id: "c", kind: "text", x: 450, y: 545, w: 400, h: 60, fill: "#ffffff", text: "CONCORDIA", font: "cinzel" },
  ],
});
const flagFile = (extra = {}) => ({
  format: "oh-flag-file",
  version: 1,
  name: "Republic of the Plains",
  author: "a player",
  design: design(),
  picture: `data:image/png;base64,${PICTURE.toString("base64")}`,
  ...extra,
});
const bytes = (value) => Buffer.from(`${JSON.stringify(value)}\n`);
const check = (data, { primary = true } = {}) => checkPostFile({ kind: "flag", primary, bytes: data, label: "`plains.ohflag.json`", isHubAddress: () => false });

test("a flag post's flag file is THE file; an image beside it is a picture on the post", () => {
  const body = `### Flag name\n\nRepublic of the Plains\n\n![preview](${IMAGE})\n\n[plains.ohflag.json](${FLAG_FILE})`;
  assert.deepEqual(postFiles({ number: 7, labels: [{ name: "flag" }], body }), {
    kind: "flag",
    files: [{ source: FLAG_FILE, primary: true }, { source: IMAGE, primary: false }],
  });
  // An older post, an image alone, is read as before.
  assert.deepEqual(postFiles({ number: 8, labels: [{ name: "flag" }], body: `![flag](${IMAGE})` }).files, [{ source: IMAGE, primary: true }]);
});

test("a flag file is released written again from its checked design and picture, with the picture beside it", async () => {
  const result = await check(bytes(flagFile()));
  assert.deepEqual(result.problems, []);
  assert.equal(result.released, true);
  assert.equal(result.type, "json");
  assert.equal(result.picture.type, "png");
  assert.ok(result.picture.bytes.equals(PICTURE));
  const released = readFlagFile(result.bytes.toString("utf8"));
  assert.equal(released.ok, true);
  assert.equal(released.file.name, "Republic of the Plains");
  assert.equal(result.bytes.toString("utf8").includes("<"), false, "no markup in what is released");
});

test("only the design's listed fields are released", async () => {
  const sneaky = flagFile({ extra: "<script>", design: { ...design(), notes: "<svg/>", layers: [{ ...design().layers[0], onload: "x" }] } });
  const result = await check(bytes(sneaky));
  assert.equal(result.released, true);
  const text = result.bytes.toString("utf8");
  for (const word of ["script", "notes", "onload", "extra"]) assert.equal(text.includes(word), false, word);
  assert.match(result.repairs.join("\n"), /written again/);
});

test("what cannot be shared is refused, with the reason", async () => {
  const said = async (value) => (await check(Buffer.isBuffer(value) ? value : bytes(value))).problems.join(" ");
  assert.match(await said(flagFile({ design: design([{ id: "a", kind: "artwork", x: 1, y: 1, w: 9, h: 9, fill: "#ffffff", art: "<path/>" }]) })), /layer 1 of its design is imported artwork/);
  assert.match(await said(flagFile({ picture: "data:image/svg+xml;base64,PHN2Zy8+" })), /its picture is not a PNG/);
  assert.match(await said(flagFile({ name: "" })), /it has no name/);
  assert.match(await said(flagFile({ design: design([{ id: "a", kind: "rect", x: 1, y: 1, w: 9, h: 9, fill: "url(#x)" }]) })), /layer 1 of its design cannot be read/);
  assert.match(await said(flagFile({ version: 9 })), /newer version of the game/);
  assert.match(await said(Buffer.from("{\"format\":\"oh-mod\"}")), /not a flag file/);
  assert.match(await said(flagFile({ picture: `data:image/png;base64,${Buffer.from("not a png").toString("base64")}` })), /its picture/);
  // A zip is neither a flag file nor an image.
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
  assert.match((await check(zip)).problems.join(" "), /not a flag file \(\.ohflag\.json\) or an image/);
});

test("the workflow releases a flag file's picture beside it, lists it in the index, and retires it with the file", async () => {
  const hub = fakeHub({ issues: [post(40, "flag", `[plains.ohflag.json](${FLAG_FILE})`)], files: { [FLAG_FILE]: bytes(flagFile()) } });
  const { summary } = await run(hub);
  assert.equal(summary.copied, 2, "the file and its picture");
  const file = hub.asset("p40-61000001-");
  assert.match(file.name, /^p40-61000001-plains\.ohflag-[0-9a-f]{8}\.json$/);
  const picture = hub.assets().find((asset) => asset.name === pictureAssetName(file.name, "png"));
  assert.ok(picture && picture.tag === file.tag && file.tag.startsWith("flags-"));
  assert.ok(hub.uploaded.get(picture.name).equals(PICTURE));
  assert.deepEqual(hub.did("uploadAsset").map(([, , type]) => type), ["application/json", "image/png"]);
  const index = hub.index();
  assert.deepEqual(index.files, { [FLAG_FILE]: file.url });
  assert.deepEqual(index.pictures, { [file.url]: picture.url });
  assert.equal(Object.values(index.files).some((url) => /\.svg$/i.test(url)), false);

  // A new version: the old file and its picture are set aside, then deleted.
  hub.files.set(FLAG_FILE_V2, bytes(flagFile({ name: "Republic of the Plains II" })));
  hub.issues.get(40).body = `[plains.ohflag.json](${FLAG_FILE_V2})`;
  await run(hub, { now: at(1) });
  await run(hub, { now: at(2 + REPLACED_COPY_MINUTES) });
  assert.ok(!hub.asset("p40-61000001-"), "the old file is gone");
  assert.equal(hub.assets().some((asset) => asset.name === picture.name), false, "and its picture with it");
  const next = hub.asset("p40-61000002-");
  assert.deepEqual(Object.keys(hub.index().pictures), [next.url]);
});

test("an installed hub with no flag files says nothing of pictures", async () => {
  const hub = await installed({ issues: [post(41, "flag", `![flag](${IMAGE})`)], files: { [IMAGE]: PICTURE } });
  assert.equal("pictures" in hub.index(), false);
});

// The game's reader (src/runtime/... server/flagFile.js) and this copy read a
// picture by its own bytes: markup labelled a PNG is no picture, wherever the
// file is read (the game reads a file a player was sent, never only the hub's copy).
test("a flag file's picture is a PNG by its bytes, never by its label", () => {
  const design = { format: "oh-flag", version: 1, ratio: { h: 2, w: 3 }, layers: [{ id: "r", kind: "rect", x: 450, y: 300, w: 900, h: 600, fill: "#123456" }] };
  const markup = `data:image/png;base64,${Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>x()</script></svg>").toString("base64")}`;
  const read = readFlagFile({ format: "oh-flag-file", version: 1, name: "Plains", design, picture: markup });
  assert.deepEqual([read.ok, read.code], [false, "bad-picture"]);
  const head = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(head, 0);
  head.write("IHDR", 12, "latin1");
  head.writeUInt32BE(30000, 16);
  head.writeUInt32BE(30000, 20);
  const huge = readFlagFile({ format: "oh-flag-file", version: 1, name: "Plains", design, picture: `data:image/png;base64,${head.toString("base64")}` });
  assert.deepEqual([huge.ok, huge.code], [false, "bad-picture"]);
});
