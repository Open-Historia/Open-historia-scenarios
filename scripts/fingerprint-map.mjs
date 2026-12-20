// Writes data/hand-drawn-map.json, the sample scripts/lib/hand-drawn-map.mjs
// compares uploads with, from the maps named (GeoJSON, kept out of this
// repository: never commit one).
//
//   node scripts/fingerprint-map.mjs <map.geojson> [<another version> ...]

import fs from "node:fs";
import { sampleOf } from "./lib/hand-drawn-map.mjs";

const versions = process.argv.slice(2).map((file) => {
  const hashes = Uint32Array.from([...sampleOf(JSON.parse(fs.readFileSync(file, "utf8")))]).sort();
  const bytes = Buffer.alloc(hashes.length * 4);
  hashes.forEach((hash, at) => bytes.writeUInt32LE(hash, at * 4));
  console.log(`${hashes.length} points`);
  return bytes.toString("base64");
});
const different = [...new Set(versions)];
if (!versions.length) throw new Error("name the map's file");
fs.writeFileSync(new URL("../data/hand-drawn-map.json", import.meta.url), `${JSON.stringify({ versions: different }, null, 1)}\n`);
