// The hand-drawn world map the game no longer ships, and how much of it an
// uploaded map holds. The hub may not pass that map on, so a post whose map
// shares more than MOST_SHARED with it goes under review (sync.mjs).
//
// The map itself is not here and cannot be rebuilt from what is: the list in
// data/hand-drawn-map.json holds about one border point in eight, in no order,
// each as a 32-bit hash of its place rounded to a thousandth of a degree, which
// some fifteen places on Earth share. (scripts/fingerprint-map.mjs wrote it.)
//
// Both ways round are measured, and either is enough:
//   ofMap     how much of the hand-drawn map is in the upload;
//   ofUpload  how much of the upload is the hand-drawn map: a continent cut out
//             of it, or the whole of it with its borders thinned, holds little
//             of the map and is made of nothing else.

import fs from "node:fs";

export const MOST_SHARED = 0.3;
// An upload with fewer sampled points than this is too small for `ofUpload` to
// say anything (a few borders that happen to follow the same line).
export const FEWEST_POINTS = 150;
const ONE_IN = 8;

// FNV-1a over the two rounded numbers, then mixed (MurmurHash3's last step).
const hashOf = (lon, lat) => {
  let hash = 0x811c9dc5;
  for (const value of [Math.round(lon * 1000), Math.round(lat * 1000)]) {
    for (let shift = 0; shift < 32; shift += 8) hash = Math.imul(hash ^ ((value >>> shift) & 0xff), 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
};

// The sampled points of a map: a Set of hashes. Takes a FeatureCollection or a
// bare list of features; anything that is no point of a shape is passed over.
export const sampleOf = (map, into = new Set()) => {
  const waiting = [];
  for (const feature of Array.isArray(map?.features) ? map.features : []) if (feature?.geometry) waiting.push(feature.geometry);
  while (waiting.length) {
    const next = waiting.pop();
    if (Array.isArray(next)) {
      if (typeof next[0] === "number" && typeof next[1] === "number") {
        const hash = hashOf(next[0], next[1]);
        if (hash % ONE_IN === 0) into.add(hash);
      } else for (const part of next) if (part && typeof part === "object") waiting.push(part);
    } else if (next && typeof next === "object") {
      if (Array.isArray(next.geometries)) waiting.push(next.geometries);
      if (Array.isArray(next.coordinates)) waiting.push(next.coordinates);
    }
  }
  return into;
};

let known = null;
export const knownMaps = () => {
  if (!known) {
    // (HUB_HAND_DRAWN_MAP is for the tests: a made-up map's sample.)
    const { versions } = JSON.parse(fs.readFileSync(process.env.HUB_HAND_DRAWN_MAP || new URL("../../data/hand-drawn-map.json", import.meta.url), "utf8"));
    known = versions.map((text) => {
      const bytes = Buffer.from(text, "base64");
      return new Set(Array.from({ length: bytes.length / 4 }, (_, at) => bytes.readUInt32LE(at * 4)));
    });
  }
  return known;
};

// { ofMap, ofUpload }, each from 0 to 1, against the version of the hand-drawn
// map the upload is closest to.
export const shareOf = (sample, maps = knownMaps()) => {
  let best = { ofMap: 0, ofUpload: 0 };
  for (const map of maps) {
    let shared = 0;
    for (const hash of sample) if (map.has(hash)) shared += 1;
    const share = { ofMap: map.size ? shared / map.size : 0, ofUpload: sample.size >= FEWEST_POINTS ? shared / sample.size : 0 };
    if (Math.max(share.ofMap, share.ofUpload) > Math.max(best.ofMap, best.ofUpload)) best = share;
  }
  return { ofMap: Math.round(best.ofMap * 1000) / 1000, ofUpload: Math.round(best.ofUpload * 1000) / 1000 };
};

const part = (value) => (typeof value === "number" && value >= 0 && value <= 1 ? value : 0);
export const normalizeShare = (value) => ({ ofMap: part(value?.ofMap), ofUpload: part(value?.ofUpload) });
export const tooMuchShared = (share) => Math.max(part(share?.ofMap), part(share?.ofUpload)) > MOST_SHARED;
