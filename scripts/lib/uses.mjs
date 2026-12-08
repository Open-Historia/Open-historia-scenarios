// What a scenario uses of the hub's other posts, as its file names them. Read
// when the file is checked, kept with the post's released copy (state.json),
// and read by the review workflow (scripts/review.mjs) to tell which posts are
// built on a post that is put under review:
//
//   basemap      { url, hash }: a basemap shared by its post instead of
//                carried (assets.backgroundData, mode "communityRef"), by the
//                address of that post's file and the basemap's checksum
//   detailedMap  the ID of the detailed map it is drawn on
//                (data.world.background.tiled.id; one of the author's own,
//                named by a checksum only, is no post's)
//   music        the IDs of the hub's music tracks it plays (scenario.music)
//   from         the post its file was downloaded from (hubOrigin.postId),
//                when the file still carries that link: the hub removes it
//                from what it releases, so it is read before that
//
// Every field is optional; a scenario that uses nothing of the hub has none.

import { MUSIC_SITUATIONS, TRACK_ID } from "./scenario-music.mjs";
import { isRecord } from "./util.mjs";

const MAX_ADDRESS = 2000;
const MAX_HASH = 200;
const MAX_TRACKS = 60;
const MAP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

const text = (value, most) => (typeof value === "string" && value.trim() && value.trim().length <= most ? value.trim() : "");
const postNumber = (value) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
};

// The same fields, from anything (a check's answer, a state file): only what
// has the right shape is kept. {} when nothing is.
export const normalizeUses = (raw) => {
  if (!isRecord(raw)) return {};
  const uses = {};
  if (isRecord(raw.basemap)) {
    const url = text(raw.basemap.url, MAX_ADDRESS);
    const hash = text(raw.basemap.hash, MAX_HASH).toLowerCase();
    if (url || hash) uses.basemap = { ...(url ? { url } : {}), ...(hash ? { hash } : {}) };
  }
  const detailedMap = text(raw.detailedMap, 64);
  if (MAP_ID.test(detailedMap)) uses.detailedMap = detailedMap;
  const music = [...new Set((Array.isArray(raw.music) ? raw.music : []).filter((id) => typeof id === "string" && TRACK_ID.test(id)))].slice(0, MAX_TRACKS);
  if (music.length) uses.music = music;
  const from = postNumber(raw.from);
  if (from) uses.from = from;
  return uses;
};

// What one scenario (its parsed scenario.json) uses.
export const usesOf = (bundle) => {
  if (!isRecord(bundle)) return {};
  const background = bundle.assets?.backgroundData;
  const music = [];
  if (isRecord(bundle.scenario?.music)) {
    for (const situation of MUSIC_SITUATIONS) {
      const tracks = bundle.scenario.music[situation];
      if (Array.isArray(tracks)) for (const entry of tracks) if (isRecord(entry)) music.push(entry.id);
    }
  }
  return normalizeUses({
    basemap: isRecord(background) && background.mode === "communityRef" ? { url: background.url, hash: background.hash } : null,
    detailedMap: bundle.data?.world?.background?.tiled?.id,
    music,
    from: bundle.hubOrigin?.postId,
  });
};

export const usesAnything = (uses) => Object.keys(normalizeUses(uses)).length > 0;
