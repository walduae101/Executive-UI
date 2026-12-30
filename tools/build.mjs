// Puts the parts in setup/ and skills/ together into the two files that Cloudroom applies.
// node tools/build.mjs          writes them
// node tools/build.mjs --check  fails if a written file does not match its parts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), "utf8").replace(/\r\n/g, "\n");

/** The day these values were read from the author's Cloudroom. */
const EXPORTED = "2026-12-30T00:00:00.000Z";

export function build() {
  const everyone = JSON.parse(read("setup", "everyone.json"));
  const author = JSON.parse(read("setup", "author.json"));
  const base = { version: 1, exportedAt: EXPORTED, ...everyone };
  const exact = {
    ...base,
    ...author,
    uiPreferences: { ...base.uiPreferences, ...author.uiPreferences },
    plugins: [...base.plugins, ...author.plugins],
  };
  const text = (value) => `${JSON.stringify(value, null, 2)}\n`;
  return { files: { "executive-ui.json": text(base), "executive-ui-exact.json": text(exact) } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { files } = build();
  const check = process.argv.includes("--check");
  let stale = 0;
  for (const [name, text] of Object.entries(files)) {
    if (!check) fs.writeFileSync(path.join(ROOT, name), text);
    else if (!fs.existsSync(path.join(ROOT, name)) || read(name) !== text) {
      console.error(`${name} does not match its parts. Run: node tools/build.mjs`);
      stale += 1;
    }
  }
  if (!stale) console.log(check ? "Both files match their parts." : `Wrote ${Object.keys(files).join(" and ")}.`);
  process.exitCode = stale ? 1 : 0;
}
