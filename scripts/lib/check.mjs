// One file attached to a post: what it is, whether it can be released, and the
// bytes that are released, which are the checked ones and not always the ones
// that were attached (an SVG is released as its PNG, a .zip as the zip written
// again from its checked entries, a flag file as the file written again from
// its checked design and picture).
//
// Everything here works on bytes in memory, with the code in this folder and
// one renderer for SVGs (svg.mjs). Nothing an author sent is handed to a
// shell, written to disk under a name it chose, or followed to an address it
// names.

import { checkBasemapFile, checkModFile, checkScenarioFile, checkSuggestionFile } from "./content.mjs";
import { FLAG_FILE_MAX_BYTES, flagFileText, readFlagFile } from "./flag-file.mjs";
import { normalizeShare } from "./hand-drawn-map.mjs";
import { imageType } from "./images.mjs";
import { checkPicture, describeChange } from "./pictures.mjs";
import { looksLikeSvg, sharedRasteriser, withinBudget } from "./svg.mjs";
import { normalizeUses, usesAnything } from "./uses.mjs";
import { Problem, sizeText, utf8OrNull } from "./util.mjs";

// What a file is, from its first bytes: the game tells a scenario .zip from a
// .json the same way, never by its name. "zip", "json", "svg", a picture's
// kind ("png", "jpg", "gif", "webp", "avif"), or "".
export const sniffType = (bytes) => {
  // Only this: the game takes a file for a zip when it starts with a zip
  // entry, so an archive with anything in front of it is not one to the game.
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))) return "zip";
  const picture = imageType(bytes);
  if (picture) return picture;
  if (looksLikeSvg(bytes)) return "svg";
  // JSON: after a byte order mark and blanks, an object or a list.
  let at = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (at < bytes.length && at < 4096 && (bytes[at] === 0x20 || bytes[at] === 0x09 || bytes[at] === 0x0a || bytes[at] === 0x0d)) at += 1;
  return bytes[at] === 0x7b || bytes[at] === 0x5b ? "json" : "";
};

const PICTURES = new Set(["png", "jpg", "gif", "webp", "avif", "svg"]);

const CONTENT_TYPES = {
  zip: "application/zip",
  json: "application/json",
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};
export const contentTypeOf = (type) => CONTENT_TYPES[type] ?? "application/octet-stream";

const refused = (label, reason) => ({ released: false, problems: [`${label} can't be used: ${reason}.`], repairs: [] });

// A flag file (the game's Community tab, Flags: the game's server/flagFile.js,
// copied here as flag-file.mjs). The owner's ruling, 2026-12-03: no SVG is
// shared, anywhere. A flag file is the flag creator's design, read field by
// field (numbers, #rrggbb colours, path letters and numbers, plain text; no
// imported artwork, no markup), and its picture as a PNG. Released as the file
// written again from what was read, with the picture checked as every flag
// picture is; the picture is also released on its own, for the cards.
const FLAG_FILE_REASONS = {
  "too-large": () => `it is larger than a flag file can be (${sizeText(FLAG_FILE_MAX_BYTES)})`,
  "not-a-flag-file": () => "it is not a flag file (the .ohflag.json the game's Community tab saves when you publish a flag)",
  "newer-file": () => "it was saved by a newer version of the game than the hub reads",
  "newer-design": () => "its design was made by a newer version of the flag creator than the hub reads",
  "no-name": () => "it has no name",
  "bad-name": () => "its name is longer than 80 letters, or has characters a name cannot have",
  "bad-author": () => "its author is longer than 80 letters, or has characters a name cannot have",
  "bad-design": () => "its design cannot be read",
  "empty-design": () => "its design has nothing in it",
  "too-many-layers": () => "its design has more than 120 layers",
  "bad-layer": (read) => `layer ${read.layer} of its design cannot be read`,
  "imported-artwork": (read) => `layer ${read.layer} of its design is imported artwork or a picture to trace over, which a shared flag cannot carry: draw it with the creator's shapes and symbols instead`,
  "bad-picture": () => "its picture is not a PNG",
};
const flagFile = async (bytes, { label, rasteriser }) => {
  if (bytes.length > FLAG_FILE_MAX_BYTES) return refused(label, FLAG_FILE_REASONS["too-large"]());
  const text = utf8OrNull(bytes);
  if (text == null) return refused(label, FLAG_FILE_REASONS["not-a-flag-file"]());
  const read = readFlagFile(text);
  if (!read.ok) return refused(label, (FLAG_FILE_REASONS[read.code] ?? FLAG_FILE_REASONS["bad-design"])(read));
  let checked;
  try {
    checked = await checkPicture(Buffer.from(read.file.picture.slice(read.file.picture.indexOf(",") + 1), "base64"), "flag", { rasteriser });
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    return refused(label, `its picture ${error.message.replace(/^it /, "")}`);
  }
  if (checked.type !== "png") return refused(label, FLAG_FILE_REASONS["bad-picture"]());
  const written = flagFileText({ ...read.file, picture: `data:image/png;base64,${checked.bytes.toString("base64")}` });
  const repairs = checked.changes.map((change) => `picture: ${describeChange(change)}`);
  if (written !== text && !repairs.length) repairs.push("flag file written again from its checked design and picture");
  return {
    released: true,
    type: "json",
    bytes: Buffer.from(written, "utf8"),
    picture: { type: "png", bytes: checked.bytes },
    pixels: [checked.width, checked.height],
    problems: [],
    repairs,
  };
};
const skipped = () => ({ released: false, skip: true, problems: [], repairs: [] });

const picture = async (bytes, use, { label, rasteriser }) => {
  try {
    const checked = await checkPicture(bytes, use, { rasteriser });
    return { released: true, type: checked.type, bytes: checked.bytes, pixels: [checked.width, checked.height], problems: [], repairs: checked.changes.map(describeChange) };
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    return refused(label, error.message);
  }
};

const dataFile = async (check, bytes, type, ctx) => {
  const { type: releasedType, bytes: releasedBytes, findings } = await check(bytes, type, ctx);
  if (findings.failed) return { released: false, problems: findings.sentences(), repairs: [] };
  const phrases = findings.repairPhrases();
  // A zip is always written again, so that is always said; a .json only says
  // what was put right in it.
  const repairs = releasedType === "zip" ? [`zip rebuilt${phrases.length ? `: ${phrases.join(", ")}` : " from its checked entries"}`] : phrases;
  return {
    released: true, type: releasedType, bytes: releasedBytes, problems: [], repairs,
    ...(findings.startDate ? { startDate: findings.startDate } : {}),
    // The languages a scenario ships its own text in (scenario-languages.mjs).
    ...(findings.languages?.length ? { languages: findings.languages } : {}),
    // What it uses of the hub's other posts (uses.mjs).
    ...(usesAnything(findings.uses) ? { uses: normalizeUses(findings.uses) } : {}),
    // How much of the hand-drawn map is in it (hand-drawn-map.mjs).
    ...(findings.mapShare ? { mapShare: normalizeShare(findings.mapShare) } : {}),
  };
};

// Checks one file of a post of `kind`. `primary` is THE file (the one the game
// imports); anything else attached is copied when it is a picture or a data
// file that passes, and left alone (`skip`) when it is neither.
//
// { released, type, bytes, repairs, problems, skip, pixels }: `problems` are
// whole sentences for the post's author, `repairs` short lines of what was put
// right; `bytes` and `type` are what goes into the release, and `pixels` the
// width and height of a picture.
export const checkPostFile = async ({ kind, primary, bytes, label, rasteriser, isHubAddress, drawingMs }) => {
  if (!bytes.length) return primary ? refused(label, "it is empty") : skipped();
  const type = sniffType(bytes);
  // Every SVG in the file is drawn within one allowance of time (svg.mjs).
  const ctx = { label, rasteriser: withinBudget(rasteriser ?? sharedRasteriser(), drawingMs), isHubAddress };

  if (PICTURES.has(type)) {
    if (kind === "scenario" && primary) return refused(label, "it is a picture, not a scenario file (.json or .zip)");
    if (kind === "mod" && primary) return refused(label, "it is a picture, not a mod file (the .ohmod.json the Modding tab saves)");
    // A flag post's picture is a flag; a basemap post's is the basemap, or
    // its preview, which may be as large; anything else is a picture on a card.
    return picture(bytes, primary && kind === "flag" ? "flag" : kind === "basemap" ? "basemap" : "picture", ctx);
  }
  if (type === "zip" || type === "json") {
    if (kind === "flag") {
      if (!primary) return skipped();
      return type === "json" ? flagFile(bytes, ctx) : refused(label, "it is not a flag file (.ohflag.json) or an image (.png, .jpg, .webp, .gif or .svg)");
    }
    // A mod is one .json file; anything else attached to its post is not copied.
    if (kind === "mod") {
      if (!primary) return skipped();
      if (type !== "json") return refused(label, "it is not a mod file: the Modding tab saves a mod as one .ohmod.json file");
      return dataFile(checkModFile, bytes, type, ctx);
    }
    return dataFile(kind === "basemap" ? checkBasemapFile : checkScenarioFile, bytes, type, ctx);
  }
  if (!primary) return skipped();
  if (kind === "scenario") return refused(label, "it is not a scenario file: the game exports a .json or a .zip");
  if (kind === "flag") return refused(label, "it is not a flag file (.ohflag.json) or an image the game can read (.png, .jpg, .webp, .gif or .svg)");
  if (kind === "mod") return refused(label, "it is not a mod file: the Modding tab saves a mod as one .ohmod.json file");
  return refused(label, "it is not a basemap the game can read (an image, or the .zip the editor gave you)");
};

// Checks the file of a suggestion (a comment's .zip on a scenario post):
// { ok, problems }. Nothing is put right in one and nothing of it is released.
export const checkSuggestion = async ({ bytes, label, rasteriser, isHubAddress }) => {
  if (!bytes.length) return { ok: false, problems: [`${label} can't be used: it is empty.`] };
  const type = sniffType(bytes);
  // The game reads a suggestion's .zip, or a bare suggestion.json under a .zip's name.
  if (type !== "zip" && type !== "json") return { ok: false, problems: [`${label} can't be used: it is not a suggestion file (the .zip that Suggest changes saves).`] };
  const { findings } = await checkSuggestionFile(bytes, type, { label, rasteriser, isHubAddress });
  return { ok: !findings.failed, problems: findings.sentences() };
};
