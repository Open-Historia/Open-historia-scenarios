// Keeps the comment on each post under review (the "review" label): what else
// on the hub is built on it, with a box to tick for each to put it under
// review too, and puts the ticked ones under review. Run by the "Reviews"
// workflow; see scripts/lib/review.mjs for what a run does. Taking a post out
// of circulation is not done here: each workflow that puts a kind of post's
// files where the game finds them leaves a post under review out itself.
//
//   GITHUB_TOKEN=... node scripts/review.mjs
//   node scripts/review.mjs --dry-run
//
// --dry-run reads everything and changes nothing (no comment, label, workflow
// run or commit), and needs no token for a public repository. It prints what
// a real run would do.

import { createClient, dryRunOf } from "./detailed-maps/github.mjs";
import { DATA_BRANCH as MAPS_BRANCH, LIST_FILE as MAPS_FILE } from "./detailed-maps/maps.mjs";
import { DATA_BRANCH as MUSIC_BRANCH, LIST_FILE as MUSIC_FILE } from "./music/music.mjs";
import { DATA_BRANCH, runReview } from "./lib/review.mjs";

const dryRun = process.argv.includes("--dry-run");
const repo = process.env.GITHUB_REPOSITORY || "Open-Historia/Open-historia-scenarios";
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
if (!token && !dryRun) {
  console.error("GITHUB_TOKEN is not set.");
  process.exit(2);
}

let client = createClient({ repo, token, dataBranch: DATA_BRANCH });
if (dryRun) client = dryRunOf(client);
// The other workflows' files, each on its own branch: read, never written.
const reader = (dataBranch, file) => () => createClient({ repo, token, dataBranch }).readData(file);
const read = { hub: reader("hub-index", "state.json"), music: reader(MUSIC_BRANCH, MUSIC_FILE), maps: reader(MAPS_BRANCH, MAPS_FILE) };

const summary = await runReview({ client, read });
const lines = [
  `${summary.reviewed} post(s) under review; ${summary.labelled} put under review from a ticked box.`,
  `${summary.written} comment(s) written; ${summary.ended} review(s) over.`,
  ...(summary.dispatched.length ? [`Asked to run: ${summary.dispatched.join(", ")}.`] : []),
  ...(dryRun ? ["A dry run: nothing was changed."] : []),
];
console.log(lines.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY) (await import("node:fs")).appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.map((line) => `- ${line}`).join("\n")}\n`);
