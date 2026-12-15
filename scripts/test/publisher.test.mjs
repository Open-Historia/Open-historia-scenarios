// Posts the game's publisher app makes for a signed-in player (posts.mjs
// isPublisherPost): their file is kept by the game's account server, and their
// player is named by two lines only the App writes.
// Run: npm test
import assert from "node:assert/strict";
import test from "node:test";

import { downloadFile } from "../lib/download.mjs";
import { isPublisherFile, isPublisherPost, postFiles, publisherOf } from "../lib/posts.mjs";
import { at, fakeHub, post, run } from "./fake-client.mjs";
import { png, scenarioZip } from "./fixtures.mjs";

const SHA = "a".repeat(64);
const FILE = `https://api.openhistoria.com/v1/hub/files/${SHA}/the-long-war-scenario.zip`;
const COVER = `https://api.openhistoria.com/v1/hub/files/${"b".repeat(64)}/cover.png`;
const ACCOUNT = `a${"1".repeat(24)}`;
const APP = { login: "open-historia-publisher[bot]", type: "Bot" };
const body = ({ file = FILE, cover = COVER, name = "Pia Nord", account = ACCOUNT } = {}) => [
  "### Description",
  "",
  `[the-long-war-scenario.zip](${file})`,
  "",
  `![cover](${cover})`,
  "",
  "A long war.",
  "",
  "### Made by",
  "",
  name,
  "",
  "### Basemap info (auto-filled — leave blank)",
  "",
  "Scenario-Key: oh-0123456789abcdef",
  `Open-Historia-Account: ${account}`,
  `Open-Historia-Name: ${name}`,
  "",
  "### Licence",
  "",
  "- [X] I release this scenario, and everything I made for it, under CC BY 4.0.",
].join("\n");

test("the App's posts are told by their author, and only they name a player", () => {
  const issue = post(40, "scenario", body(), { user: APP });
  assert.equal(isPublisherPost(issue), true);
  assert.deepEqual(publisherOf(issue), { account: ACCOUNT, name: "Pia Nord" });
  // A person who writes the same lines names nobody.
  const copied = post(41, "scenario", body(), { user: { login: "someone", type: "User" } });
  assert.equal(isPublisherPost(copied), false);
  assert.equal(publisherOf(copied), null);
  // Another bot is not the App, nor is a user called like it.
  assert.equal(isPublisherPost(post(42, "scenario", body(), { user: { login: "open-historia-publisher[bot]", type: "User" } })), false);
  assert.equal(isPublisherPost(post(43, "scenario", body(), { user: { login: "dependabot[bot]", type: "Bot" } })), false);
  // HUB_PUBLISHER_LOGIN for an App with another name.
  process.env.HUB_PUBLISHER_LOGIN = "other-publisher[bot]";
  try {
    assert.equal(isPublisherPost(issue), false);
    assert.equal(isPublisherPost(post(44, "scenario", body(), { user: { login: "other-publisher[bot]", type: "Bot" } })), true);
  } finally {
    delete process.env.HUB_PUBLISHER_LOGIN;
  }
});

test("an App post's file and cover are found where the game finds them", () => {
  assert.equal(isPublisherFile(FILE), true);
  assert.equal(isPublisherFile(`https://api.openhistoria.com/v1/hub/files/${SHA}/../x.zip`), false);
  assert.equal(isPublisherFile(`https://api.openhistoria.com.evil.example/v1/hub/files/${SHA}/x.zip`), false);
  const { files } = postFiles(post(40, "scenario", body(), { user: APP }));
  assert.deepEqual(files, [{ source: FILE, primary: true }, { source: COVER, primary: false }]);
});

test("an App post is checked and released like any other, its file fetched from the account server, and the index names its player", async () => {
  const hub = fakeHub({
    issues: [post(40, "scenario", body(), { user: APP, title: "[Scenario] The long war" })],
    files: { [FILE]: scenarioZip(), [COVER]: png({ width: 60, height: 40 }) },
  });
  const { summary } = await run(hub);
  assert.equal(summary.problems, 0);
  assert.deepEqual(hub.did("downloadAtServer").map(([, url]) => url).sort(), [COVER, FILE].sort());
  const index = hub.index();
  assert.ok(index.files[FILE] && index.files[COVER], "both copied into the releases");
  const [listed] = index.posts;
  assert.equal(listed.number, 40);
  assert.deepEqual(listed.user, { login: "Pia Nord" }, "the player, not the App");
  assert.deepEqual(listed.open_historia, { account: ACCOUNT, name: "Pia Nord" });
  assert.ok(listed.body.includes(`Open-Historia-Account: ${ACCOUNT}`));
});

test("a person's post may not name a file kept by the account server", async () => {
  const hub = fakeHub({
    issues: [post(41, "scenario", body(), { user: { login: "someone", type: "User" } })],
    files: { [FILE]: scenarioZip(), [COVER]: png({ width: 60, height: 40 }) },
  });
  const { summary } = await run(hub);
  assert.equal(summary.problems, 1);
  assert.deepEqual(hub.did("download"), [], "never fetched");
  const index = hub.index();
  assert.deepEqual(index.posts, []);
  assert.equal(index.files[FILE], undefined);
  assert.equal(hub.did("createComment").length, 1, "its author is told why");
});

test("an App post under review leaves the index like any other", async () => {
  const hub = fakeHub({
    issues: [post(40, "scenario", body(), { user: APP })],
    files: { [FILE]: scenarioZip(), [COVER]: png({ width: 60, height: 40 }) },
  });
  await run(hub);
  hub.issues.get(40).labels.push({ name: "review" });
  await run(hub, { now: at(30) });
  assert.deepEqual(hub.index().posts, []);
});

test("the downloader reaches the account server only when told the post is the App's", async () => {
  await assert.rejects(downloadFile(FILE, { maxBytes: 10 }), /not hosted by GitHub/);
});
