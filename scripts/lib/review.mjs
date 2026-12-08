// Reviews: a maintainer puts the "review" label on a post (posts.mjs
// REVIEW_LABEL) to take it out of circulation until the label comes off. The
// three workflows that put posts' files where the game finds them each leave
// such a post out ("Copy post files to releases": scenarios, flags, basemaps
// and mods; "Background music"; "Detailed maps"). What is here is the rest:
// which other posts are built on the one under review, and the comment that
// lists them on it, with a box to tick for each to put it under review too
// (scripts/review.mjs runs it).
//
// "Built on" is only what the hub can tell from the posts and their checked
// files, never a guess from a title or a description:
//
//   - a scenario that shares a basemap by reference names that basemap's post
//     by the address of its file (uses.mjs `basemap.url`);
//   - posts that carry the same basemap (its checksum: a post's
//     `Basemap-Hash:` line, a scenario's reference): the first post that
//     carried it is where it came from, every later one is built on it;
//   - a post whose file is byte for byte the file of an earlier post (the same
//     checked copy): a copy of it;
//   - a scenario whose file still names the post it was downloaded from
//     (uses.mjs `from`);
//   - a scenario that plays a music post's track, or is drawn on a detailed
//     map post's map (by the track's or the map's ID, on their lists).
//
// What is built on those is listed too, each saying which post it is built
// on, so one review shows everything that leads back to the post.

import { REVIEW_LABEL } from "./posts.mjs";
import { normalizeUses } from "./uses.mjs";

export const MARKER = "<!-- hub-review -->";
// The labels a post of each kind has, here and in the music and detailed maps
// workflows.
export const REVIEW_KINDS = { scenario: "scenario", flag: "flag", basemap: "basemap", mod: "mod", music: "music", "detailed map": "detailed map" };
// The workflow that puts each kind's files where the game finds them: told to
// run when this one has put a post under review (what a workflow does with its
// own token starts no other workflow; asking it to run does).
export const WORKFLOW_OF = { scenario: "copy-post-files.yml", flag: "copy-post-files.yml", basemap: "copy-post-files.yml", mod: "copy-post-files.yml", music: "music.yml", "detailed map": "detailed-maps.yml" };
// Most posts listed in one comment: GitHub takes 65,536 characters.
export const MAX_LISTED = 200;

const BASEMAP_HASH_LINE = /^[ \t]*Basemap-Hash:[ \t]*([A-Za-z0-9:_-]{6,200})[ \t]*$/gim;
const labelNames = (issue) => (issue?.labels ?? []).map((label) => String(label?.name ?? label ?? "").toLowerCase());

// The basemap checksums a post's text names (the game writes one for a
// scenario that carries its basemap, and for a basemap's own post).
export const basemapHashesIn = (body) => [...String(body ?? "").matchAll(BASEMAP_HASH_LINE)].map((match) => match[1].toLowerCase());

// One post as the review reads it, from a GitHub issue. null for an issue that
// is no post of the hub's, or that was taken down (closed as not planned, or
// as a duplicate): nothing of it is in circulation to review.
export const postOf = (issue) => {
  if (!issue || issue.pull_request) return null;
  const labels = labelNames(issue);
  const kind = Object.keys(REVIEW_KINDS).find((name) => labels.includes(REVIEW_KINDS[name]));
  if (!kind) return null;
  if (issue.state === "closed" && (issue.state_reason === "not_planned" || issue.state_reason === "duplicate")) return null;
  return {
    number: Number(issue.number),
    kind,
    title: String(issue.title ?? "").replace(/^\s*\[[^\]]*\]\s*/, "").trim() || `#${issue.number}`,
    review: labels.includes(REVIEW_LABEL),
    hashes: basemapHashesIn(issue.body),
  };
};

// Every "built on" link between the hub's posts: Map(number -> [{ number,
// why }]), the posts built on each. `posts` are postOf()s; `hub` is the hub
// workflow's state.json (its posts' released files, what each scenario uses),
// `music` and `maps` the music and detailed maps lists.
export const buildLinks = ({ posts, hub, music, maps }) => {
  const byNumber = new Map(posts.map((post) => [post.number, post]));
  const links = new Map();
  const seen = new Set();
  const link = (parent, child, why) => {
    if (!byNumber.has(parent) || !byNumber.has(child) || parent === child || seen.has(`${parent}>${child}`)) return;
    seen.add(`${parent}>${child}`);
    links.set(parent, [...(links.get(parent) ?? []), { number: child, why }]);
  };
  const records = Object.entries(hub?.posts ?? {}).map(([key, record]) => ({ number: Number(key), record }))
    .filter(({ number, record }) => byNumber.has(number) && Array.isArray(record?.files));
  const usesOfPost = new Map();
  for (const { number, record } of records) {
    const primary = record.files.find((file) => file?.primary);
    const uses = normalizeUses(primary?.uses);
    if (Object.keys(uses).length) usesOfPost.set(number, uses);
  }

  // The post a file address belongs to: the address the post gives, or the
  // address of its checked copy.
  const ownerOf = new Map();
  for (const { number, record } of records) {
    for (const file of record.files) {
      for (const address of [file?.source, file?.asset?.url]) if (typeof address === "string" && address && !ownerOf.has(address)) ownerOf.set(address, number);
    }
  }
  for (const [number, uses] of usesOfPost) {
    const owner = uses.basemap?.url ? ownerOf.get(uses.basemap.url) : undefined;
    if (owner !== undefined) link(owner, number, `uses the basemap of #${owner}`);
  }

  // The same basemap: from the first post that carried it.
  const carriers = new Map(); // hash -> numbers that carry it themselves
  const users = new Map(); // hash -> numbers that name it
  const add = (map, hash, number) => map.set(hash, [...(map.get(hash) ?? []), number]);
  for (const post of posts) for (const hash of new Set(post.hashes)) add(carriers, hash, post.number);
  for (const [number, uses] of usesOfPost) if (uses.basemap?.hash) add(users, uses.basemap.hash, number);
  for (const [hash, numbers] of carriers) {
    const first = Math.min(...numbers);
    for (const number of new Set([...numbers, ...(users.get(hash) ?? [])])) link(first, number, `has the same basemap as #${first}`);
  }

  // The same file: from the first post that had it.
  const byFile = new Map();
  for (const { number, record } of records) {
    const sha = record.files.find((file) => file?.primary)?.asset?.sha256;
    if (typeof sha === "string" && sha) add(byFile, sha, number);
  }
  for (const numbers of byFile.values()) {
    const first = Math.min(...numbers);
    for (const number of numbers) link(first, number, `is the same file as #${first}`);
  }

  for (const [number, uses] of usesOfPost) if (uses.from) link(uses.from, number, `was made from the file of #${uses.from}`);

  // A music track or a detailed map, by its ID, to the post that put it on its list.
  const postOfId = (list, field) => {
    const found = new Map();
    for (const entry of Array.isArray(list?.[field]) ? list[field] : []) {
      if (entry && typeof entry.id === "string" && Number(entry.post) > 0 && !entry.removed && !entry.deleted) found.set(entry.id, Number(entry.post));
    }
    return found;
  };
  const tracks = postOfId(music, "tracks");
  const detailed = postOfId(maps, "basemaps");
  for (const [number, uses] of usesOfPost) {
    for (const id of uses.music ?? []) if (tracks.has(id)) link(tracks.get(id), number, `plays the track \`${id}\``);
    if (uses.detailedMap && detailed.has(uses.detailedMap)) link(detailed.get(uses.detailedMap), number, `is drawn on the detailed map \`${uses.detailedMap}\``);
  }
  return links;
};

// What is built on one post, nearest first: [{ number, why, depth }]. A post
// reached two ways is listed once, by the shorter.
export const builtOn = (links, number) => {
  const found = [];
  const reached = new Set([number]);
  let frontier = [number];
  for (let depth = 1; frontier.length; depth += 1) {
    const next = [];
    for (const parent of frontier) {
      for (const child of links.get(parent) ?? []) {
        if (reached.has(child.number)) continue;
        reached.add(child.number);
        found.push({ number: child.number, why: child.why, depth });
        next.push(child.number);
      }
    }
    frontier = next;
  }
  return found;
};

// The numbers ticked in a review comment, from its text as GitHub keeps it
// ("- [x] #12 ..."). Only people who may write to the repository can tick a
// box in a comment the workflow wrote.
export const tickedIn = (body) => new Set([...String(body ?? "").matchAll(/^[ \t]*[-*][ \t]+\[[xX]\][ \t]+#(\d+)\b/gm)].map((match) => Number(match[1])));

const AWAY = {
  scenario: "the game doesn't list it, and its file can't be downloaded through the hub",
  flag: "the game doesn't list it, and its file can't be downloaded through the hub",
  basemap: "the game doesn't list it, its file can't be downloaded through the hub, and scenarios that share it by reference open without it",
  mod: "the game doesn't list it, and its file can't be downloaded through the hub",
  music: "its track is held off the music list: no scenario plays it",
  "detailed map": "its map is archived: nobody can download it (players who already have it keep it)",
};
const plain = (text) => String(text ?? "").replace(/[\r\n]+/g, " ").replace(/[*_`[\]<>|]/g, "").trim().slice(0, 120);

// The comment on a post under review. `post` is postOf(); `found` is
// builtOn(); `posts` is Map(number -> postOf()).
export const reviewComment = ({ post, found, posts }) => {
  const lines = [
    MARKER,
    "### 🔍 Under review",
    "",
    `This ${post.kind === "detailed map" ? "detailed map post" : `${post.kind} post`} is out of circulation while it has the **${REVIEW_LABEL}** label: ${AWAY[post.kind] ?? AWAY.scenario}. Taking the label off puts it back as it was.`,
    "",
  ];
  if (!found.length) {
    lines.push("Nothing on the hub is built on this post.");
    return lines.join("\n");
  }
  const shown = found.slice(0, MAX_LISTED);
  lines.push(
    `**${found.length === 1 ? "1 post is" : `${found.length} posts are`} built on this one.** Tick a box to put that post under review too. (A box shows whether a post is under review; to take one out of review, take the label off that post.)`,
    "",
  );
  for (const entry of shown) {
    const other = posts.get(entry.number);
    if (!other) continue;
    // Nearest first; each says which post it is built on.
    lines.push(`- [${other.review ? "x" : " "}] #${entry.number} (${other.kind}) **${plain(other.title)}**: ${entry.why}`);
  }
  if (found.length > shown.length) lines.push("", `…and ${found.length - shown.length} more, not listed here.`);
  return lines.join("\n");
};

// The comment once the label is off again.
export const endedComment = ({ date }) => [
  MARKER,
  "### Review over",
  "",
  `The **${REVIEW_LABEL}** label was taken off${date ? ` (${date})` : ""}, so this post is back in circulation.`,
].join("\n");

// ---- a run ------------------------------------------------------------------------

export const STATE_FILE = "review.json";
export const DATA_BRANCH = "review-index";
const BOT = "github-actions[bot]";

// One run of the "Reviews" workflow. `client` is GitHub (detailed-maps/
// github.mjs's, on the review-index branch, where `review.json` keeps which
// comment is each post's); `read` gives the other workflows' files: `hub()`
// (state.json on hub-index), `music()` (music.json) and `maps()`
// (detailed-maps.json). Every run looks at every post under review, so a run
// that was skipped is made up by the next.
//
//   1. On each post under review, the boxes ticked in its comment: each post
//      ticked that is built on it, and not under review yet, gets the label.
//   2. Each post under review (those just labelled too) gets its comment,
//      written again when what it lists changed.
//   3. A post that had the label and lost it: its comment says the review is over.
//   4. When a post was labelled here, the workflow that handles its kind is
//      asked to run, so it leaves circulation now and not at that workflow's
//      next run.
export const runReview = async ({ client, read, today = new Date().toISOString().slice(0, 10), log = console.log }) => {
  const state = (await client.readData(STATE_FILE)) ?? { version: 1, posts: {} };
  state.posts ??= {};
  const saved = JSON.stringify(state);
  const summary = { reviewed: 0, labelled: 0, written: 0, ended: 0, dispatched: [] };

  const posts = new Map();
  for (const label of new Set(Object.values(REVIEW_KINDS))) {
    for (const issue of await client.listLabelled(label)) {
      const post = postOf(issue);
      if (post && !posts.has(post.number)) posts.set(post.number, post);
    }
  }
  const [hub, music, maps] = await Promise.all([read.hub(), read.music(), read.maps()]);
  const links = buildLinks({ posts: [...posts.values()], hub, music, maps });

  // A post's comment: the one review.json names, or, when it names none (its
  // first review, or the file was lost), one this workflow wrote before.
  const commentOf = async (number) => {
    const id = state.posts[number]?.comment;
    if (id) {
      const comment = await client.getComment(id);
      if (comment) return comment;
    }
    const comments = await client.listComments(number);
    return comments.find((comment) => comment.user?.login === BOT && String(comment.body ?? "").startsWith(MARKER)) ?? null;
  };
  const put = async (number, body, comment) => {
    if (comment && String(comment.body ?? "") === body) return comment.id;
    summary.written += 1;
    if (comment) {
      await client.updateComment(comment.id, body);
      return comment.id;
    }
    return (await client.createComment(number, body))?.id ?? null;
  };

  // 1. Ticked boxes. Done for every post under review before any comment is
  //    written, so a post labelled here is listed as under review everywhere.
  const comments = new Map();
  const labelledNow = [];
  for (const post of posts.values()) {
    if (!post.review) continue;
    const comment = await commentOf(post.number);
    comments.set(post.number, comment);
    if (!comment) continue;
    const ticked = tickedIn(comment.body);
    for (const entry of builtOn(links, post.number)) {
      const other = posts.get(entry.number);
      if (!ticked.has(entry.number) || !other || other.review) continue;
      try {
        await client.addLabel(entry.number, REVIEW_LABEL, { description: "Out of circulation until a maintainer takes this label off", color: "fbca04" });
        other.review = true;
        labelledNow.push(entry.number);
        summary.labelled += 1;
        log(`#${entry.number}: under review, ticked on #${post.number}`);
      } catch (error) {
        log(`#${entry.number}: could not be labelled for review (${error?.message || error})`);
      }
    }
  }

  // 2. Every post under review, its comment.
  for (const post of posts.values()) {
    if (!post.review) continue;
    summary.reviewed += 1;
    const comment = comments.has(post.number) ? comments.get(post.number) : await commentOf(post.number);
    const body = reviewComment({ post, found: builtOn(links, post.number), posts });
    try {
      state.posts[post.number] = { comment: await put(post.number, body, comment), open: true, since: state.posts[post.number]?.open ? state.posts[post.number].since : today };
    } catch (error) {
      log(`#${post.number}: its review comment could not be written (${error?.message || error})`);
    }
  }

  // 3. Reviews that are over.
  for (const [key, entry] of Object.entries(state.posts)) {
    const number = Number(key);
    if (!entry?.open || posts.get(number)?.review) continue;
    // Taken down meanwhile (or its kind's label removed): not back in
    // circulation, so nothing is said.
    if (!posts.has(number)) {
      state.posts[key] = { comment: entry.comment ?? null, open: false };
      continue;
    }
    try {
      const comment = entry.comment ? await client.getComment(entry.comment) : null;
      if (comment) await put(number, endedComment({ date: today }), comment);
      summary.ended += 1;
      state.posts[key] = { comment: comment ? entry.comment : null, open: false };
    } catch (error) {
      log(`#${number}: its review comment could not be closed (${error?.message || error})`);
    }
  }

  // 4. The workflows of the kinds just labelled.
  for (const workflow of new Set(labelledNow.map((number) => WORKFLOW_OF[posts.get(number).kind]))) {
    try {
      await client.dispatch(workflow);
      summary.dispatched.push(workflow);
    } catch (error) {
      log(`${workflow} could not be started (${error?.message || error}); it runs on its own schedule`);
    }
  }

  if (JSON.stringify(state) !== saved) await client.writeData({ [STATE_FILE]: `${JSON.stringify(state, null, 2)}\n` }, `Reviews: ${summary.reviewed} post(s) under review`);
  return summary;
};
