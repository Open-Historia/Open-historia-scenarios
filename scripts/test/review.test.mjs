// Run: npm test
import assert from "node:assert/strict";
import test from "node:test";

import { REVIEW_LABEL } from "../lib/posts.mjs";
import { MARKER, buildLinks, builtOn, postOf, reviewComment, runReview, tickedIn } from "../lib/review.mjs";
import { usesOf } from "../lib/uses.mjs";
import { readZip } from "../lib/zip.mjs";
import { post, run } from "./fake-client.mjs";
import { fakeHub } from "./fake-client.mjs";
import { scenario, scenarioZip } from "./fixtures.mjs";

const FILE = "https://github.com/user-attachments/files/501/world-scenario.zip";

test("what a scenario uses of other posts is read from its file, and nothing else", () => {
  const bundle = scenario({
    assets: { backgroundData: { mode: "communityRef", hash: "ABC123def", via: "dataFile", url: "https://github.com/user-attachments/files/9/map.zip", fileName: "background.json" } },
    world: { background: { kind: "tiled", tiled: { id: "europe-1900", version: 2 } } },
    music: { game: [{ id: "passage-of-time", version: 1 }, { id: "passage-of-time", version: 1 }], atWar: [{ id: "march", version: 1 }, { url: "https://example.com/x.mp3" }], volume: { game: 50 } },
    hubOrigin: { postId: 7, bundleUrl: "https://github.com/user-attachments/files/7/old.zip" },
  });
  bundle.scenario.music = bundle.music;
  delete bundle.music;
  assert.deepEqual(usesOf(bundle), {
    basemap: { url: "https://github.com/user-attachments/files/9/map.zip", hash: "abc123def" },
    detailedMap: "europe-1900",
    music: ["passage-of-time", "march"],
    from: 7,
  });
  // A detailed map of the author's own (a checksum, no ID) and an embedded basemap are no post's.
  assert.deepEqual(usesOf(scenario({ world: { background: { tiled: { hash: "f".repeat(64) } } } })), {});
});

// Posts as the review reads them, and the other workflows' files.
const issue = (number, kind, { review = false, body = "", state = "open", stateReason = null } = {}) => ({
  number, title: `[${kind}] Post ${number}`, body, state, state_reason: stateReason,
  labels: [{ name: kind }, ...(review ? [{ name: REVIEW_LABEL }] : [])],
});
const released = (source, sha, uses) => ({ kind: "scenario", files: [{ source, primary: true, asset: { url: `https://github.com/r/releases/download/scenarios-1/${sha}.zip`, sha256: sha }, ...(uses ? { uses } : {}) }] });

test("what is built on a post: by its basemap, its file, its track, its map, and what is built on those", () => {
  const posts = [
    issue(10, "basemap", { body: "### Basemap info\nBasemap-Hash: hash-a\nBasemap-Kind: image" }),
    issue(11, "scenario", { body: "Basemap-Hash: hash-a" }), // carries the same basemap, later
    issue(12, "scenario"), // shares post 10's basemap by reference
    issue(13, "scenario"), // a copy of 12's file
    issue(14, "scenario"), // made from 13's file
    issue(15, "music"),
    issue(16, "detailed map"),
    issue(17, "scenario"), // plays 15's track, drawn on 16's map
    issue(18, "scenario", { state: "closed", stateReason: "not_planned" }), // taken down: not listed
    issue(19, "flag"),
  ].map(postOf).filter(Boolean);
  assert.equal(posts.length, 9);
  const hub = {
    posts: {
      10: { kind: "basemap", files: [{ source: "https://github.com/user-attachments/files/10/map.zip", primary: true, asset: { url: "https://github.com/r/releases/download/basemaps-1/m.zip", sha256: "m" } }] },
      11: released("https://github.com/user-attachments/files/11/a.zip", "s11"),
      12: released("https://github.com/user-attachments/files/12/a.zip", "same", { basemap: { url: "https://github.com/user-attachments/files/10/map.zip" } }),
      13: released("https://github.com/user-attachments/files/13/a.zip", "same"),
      14: released("https://github.com/user-attachments/files/14/a.zip", "s14", { from: 13 }),
      17: released("https://github.com/user-attachments/files/17/a.zip", "s17", { music: ["passage-of-time"], detailedMap: "europe-1900" }),
      18: released("https://github.com/user-attachments/files/18/a.zip", "s18", { from: 10 }),
    },
  };
  const music = { tracks: [{ id: "passage-of-time", post: 15 }, { id: "gone", post: 19, removed: true }] };
  const maps = { basemaps: [{ id: "europe-1900", post: 16 }] };
  const links = buildLinks({ posts, hub, music, maps });
  const of = (number) => builtOn(links, number).map((entry) => `${entry.number}@${entry.depth}: ${entry.why}`);

  assert.deepEqual(of(10), [
    "12@1: uses the basemap of #10",
    "11@1: has the same basemap as #10",
    "13@2: is the same file as #12",
    "14@3: was made from the file of #13",
  ]);
  // Not the first to carry the basemap: nothing is built on 11 by it.
  assert.deepEqual(of(11), []);
  assert.deepEqual(of(15), ["17@1: plays the track `passage-of-time`"]);
  assert.deepEqual(of(16), ["17@1: is drawn on the detailed map `europe-1900`"]);
  assert.deepEqual(of(14), []);
  assert.deepEqual(of(19), []);
});

test("the comment lists each post built on this one with a box, ticked when it is under review", () => {
  const posts = new Map([[1, { number: 1, kind: "basemap", title: "Europe", review: true }], [2, { number: 2, kind: "scenario", title: "WW1 *in* `Europe`", review: false }], [3, { number: 3, kind: "scenario", title: "Copy", review: true }]]);
  const text = reviewComment({ post: posts.get(1), found: [{ number: 2, why: "uses the basemap of #1", depth: 1 }, { number: 3, why: "is the same file as #2", depth: 2 }], posts });
  assert.ok(text.startsWith(MARKER));
  assert.match(text, /scenarios that share it by reference open without it/);
  assert.match(text, /^- \[ \] #2 \(scenario\) \*\*WW1 in Europe\*\*: uses the basemap of #1$/m);
  assert.match(text, /^- \[x\] #3 \(scenario\) \*\*Copy\*\*: is the same file as #2$/m);
  assert.deepEqual([...tickedIn(text)], [3]);
  assert.deepEqual([...tickedIn(text.replace("- [ ] #2", "- [X] #2"))].sort(), [2, 3]);
  assert.match(reviewComment({ post: posts.get(2), found: [], posts }), /Nothing on the hub is built on this post\./);
});

// GitHub for the review run: issues, comments, labels, workflow runs and review.json.
const fakeReviewGitHub = (issues) => {
  let nextId = 100;
  const comments = new Map(); // id -> { number, body, user }
  const data = {};
  const dispatched = [];
  const client = {
    listLabelled: async (name) => issues.filter((entry) => entry.labels.some((label) => label.name === name)).map((entry) => ({ ...entry, labels: [...entry.labels] })),
    getComment: async (id) => (comments.has(id) ? { id, ...comments.get(id) } : null),
    listComments: async (number) => [...comments].filter(([, comment]) => comment.number === number).map(([id, comment]) => ({ id, ...comment })),
    createComment: async (number, body) => {
      const id = nextId++;
      comments.set(id, { number, body, user: { login: "github-actions[bot]" } });
      return { id };
    },
    updateComment: async (id, body) => Object.assign(comments.get(id), { body }),
    addLabel: async (number, name) => issues.find((entry) => entry.number === number).labels.push({ name }),
    dispatch: async (workflow) => dispatched.push(workflow),
    readData: async (file) => (data[file] ? JSON.parse(data[file]) : null),
    writeData: async (files) => Object.assign(data, files),
  };
  const on = (number) => [...comments.values()].filter((comment) => comment.number === number).map((comment) => comment.body);
  return { client, comments, data, dispatched, on };
};

test("a review: the comment, a ticked box puts that post under review and its workflow runs, and the label off ends it", async () => {
  const issues = [
    issue(10, "basemap", { review: true, body: "Basemap-Hash: hash-a" }),
    issue(12, "scenario"),
    issue(15, "music"),
    issue(17, "scenario"),
  ];
  const hub = { posts: { 12: released("https://github.com/user-attachments/files/12/a.zip", "s12", { basemap: { hash: "hash-a" } }), 17: released("https://github.com/user-attachments/files/17/a.zip", "s17", { music: ["march"] }) } };
  const read = { hub: async () => hub, music: async () => ({ tracks: [{ id: "march", post: 15 }] }), maps: async () => null };
  const github = fakeReviewGitHub(issues);
  const review = () => runReview({ client: github.client, read, today: "2026-12-08", log: () => {} });

  let summary = await review();
  assert.equal(summary.reviewed, 1);
  assert.equal(github.on(10).length, 1);
  assert.match(github.on(10)[0], /^- \[ \] #12 \(scenario\) \*\*Post 12\*\*: has the same basemap as #10$/m);
  assert.equal(github.on(12).length, 0, "a post only listed is not told anything");

  // Nothing changed: nothing written.
  summary = await review();
  assert.equal(summary.written, 0);

  // A maintainer ticks #12's box.
  const [id] = [...github.comments.keys()];
  github.comments.get(id).body = github.comments.get(id).body.replace("- [ ] #12", "- [x] #12");
  summary = await review();
  assert.equal(summary.labelled, 1);
  assert.ok(issues[1].labels.some((label) => label.name === REVIEW_LABEL));
  assert.deepEqual(github.dispatched, ["copy-post-files.yml"]);
  assert.match(github.on(12)[0], /Nothing on the hub is built on this post\./, "and it has its own comment");
  assert.equal(github.on(10).length, 1, "the same comment, never a second");

  // A box ticked for a post that is not built on this one does nothing.
  github.comments.get(id).body += "\n- [x] #17 (scenario) **Post 17**: plays nothing";
  summary = await review();
  assert.equal(summary.labelled, 0);
  assert.ok(!issues[3].labels.some((label) => label.name === REVIEW_LABEL));
  assert.doesNotMatch(github.on(10)[0], /#17/, "and the comment is written back as it should be");

  // The label off #10: its comment says the review is over; #12 stays under review.
  issues[0].labels = issues[0].labels.filter((label) => label.name !== REVIEW_LABEL);
  summary = await review();
  assert.equal(summary.ended, 1);
  assert.match(github.on(10)[0], /### Review over/);
  assert.equal(summary.reviewed, 1);
  assert.equal(JSON.parse(github.data["review.json"]).posts[10].open, false);

  // Under review again: the same comment, listing again.
  issues[0].labels.push({ name: REVIEW_LABEL });
  await review();
  assert.equal(github.on(10).length, 1);
  assert.match(github.on(10)[0], /^- \[x\] #12/m);

  // #12 taken down while under review: it is not told it is back.
  Object.assign(issues[1], { state: "closed", state_reason: "not_planned" });
  summary = await review();
  assert.equal(summary.ended, 0);
  assert.doesNotMatch(github.on(12)[0], /Review over/);
  assert.equal(JSON.parse(github.data["review.json"]).posts[12].open, false);
});

test("a post under review is out of the index, keeps its count, is not closed, and comes back when the label is off", async () => {
  const bundle = scenario({ world: { background: { kind: "tiled", tiled: { id: "europe-1900", version: 1 } } }, hubOrigin: { postId: 7 } });
  const hub = fakeHub({ issues: [post(12, "scenario", `[file](${FILE})`)], files: { [FILE]: scenarioZip(bundle) } });
  await run(hub);
  const file = hub.state().posts[12].files.find((entry) => entry.primary);
  assert.deepEqual(file.uses, { detailedMap: "europe-1900", from: 7 }, "read before the link to the post it came from is taken out");
  assert.ok(file.usesRead);
  const released = readZip(hub.uploaded.get(hub.asset("p12-501-").name)).find((entry) => entry.name === "scenario.json").read().toString("utf8");
  assert.ok(!released.includes("hubOrigin"));
  assert.deepEqual(hub.index().posts.map((entry) => entry.number), [12]);
  hub.downloaded("p12-501-", 3);

  hub.issues.get(12).labels.push({ name: REVIEW_LABEL });
  const { summary } = await run(hub, { autoClose: true });
  assert.equal(summary.review, 1);
  const index = hub.index();
  assert.deepEqual(index.posts, []);
  assert.deepEqual(index.files, {}, "no address leads to its copy");
  assert.deepEqual(index.updates, {});
  assert.equal(index.imports[12], 3, "its count stays");
  assert.ok(hub.asset("p12-501-"), "its copy stays in the release");
  assert.equal(hub.did("closeIssue").length, 0, "not closed while under review");

  hub.issues.get(12).labels = hub.issues.get(12).labels.filter((label) => label.name !== REVIEW_LABEL);
  await run(hub);
  assert.deepEqual(hub.index().posts.map((entry) => entry.number), [12]);
  assert.equal(hub.state().posts[12].review, undefined);
});

test("a scenario released before what it uses was read is read again from its copy, and that download is not counted", async () => {
  const bundle = scenario({ world: { background: { kind: "tiled", tiled: { id: "europe-1900", version: 1 } } } });
  const hub = fakeHub({ issues: [post(12, "scenario", `[file](${FILE})`)], files: { [FILE]: scenarioZip(bundle) } });
  await run(hub);
  const state = hub.state();
  const file = state.posts[12].files.find((entry) => entry.primary);
  delete file.uses;
  delete file.usesRead;
  hub.data["state.json"] = JSON.stringify(state);
  const copy = hub.asset("p12-501-");
  hub.files.set(copy.url, hub.uploaded.get(copy.name));
  const { summary } = await run(hub);
  assert.equal(summary.read, 1);
  assert.equal(summary.dated, 0, "its date was read already");
  const after = hub.state().posts[12];
  assert.deepEqual(after.files.find((entry) => entry.primary).uses, { detailedMap: "europe-1900" });
  assert.equal(after.skip[file.asset.id], 1);
  assert.equal((await run(hub)).summary.read, 0, "once");
});
