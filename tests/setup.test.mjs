import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "../tools/build.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8").replace(/\r\n/g, "\n");
const base = JSON.parse(read("executive-ui.json"));
const exact = JSON.parse(read("executive-ui-exact.json"));
const all = fs
  .readdirSync(ROOT, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && !/[\\/](\.git|node_modules)([\\/]|$)/.test(entry.parentPath + path.sep))
  .map((entry) => path.join(entry.parentPath, entry.name))
  .filter((file) => /\.(md|json|mjs)$/.test(file));

test("the two setup files match their parts", () => {
  for (const [name, text] of Object.entries(build().files)) assert.equal(read(name), text, name);
});

test("the shared file leaves the general settings and the language alone", () => {
  // Cloudroom fills every setting that is missing from this group with its default.
  assert.equal("settings" in base, false);
  assert.equal("instructions" in base, false);
  assert.equal("cloud" in base, false);
  assert.deepEqual(base.plugins.filter((p) => p.provenance === "builtin").map((p) => p.id), ["ask-user-question", "workflows"]);
});

test("the exact file names every general setting, so none falls back unseen", () => {
  assert.equal(Object.keys(exact.settings).length, 18);
  assert.equal("cloud" in exact, false);
});

test("Executive Center is the dashboard and the old plugin is gone", () => {
  for (const setup of [base, exact]) {
    assert.equal(setup.plugins[0].id, "executive-center");
    assert.equal(setup.plugins.some((p) => p.id === "command-center"), false);
    assert.equal(new Set(setup.plugins.map((p) => p.id)).size, setup.plugins.length);
  }
});

test("the look carries no address that would change it later", () => {
  const { settings } = base.plugins.find((p) => p.id === "chat-personas");
  for (const key of ["setupSyncUrl", "setupSyncAutoApply", "appliedSetupPackVersion"]) assert.equal(key in settings, false, key);
});

test("the models file leaves credits, accounts and permissions alone", () => {
  const text = read("executive-center.json");
  assert.doesNotMatch(text, /credit|uncensored|account|redeem|permission/i);
});

test("both introductions name the numbers the files hold", () => {
  const skills = base.skills.registryIds.length;
  const hidden = exact.settings.hiddenProviderIds.length;
  assert.match(read("README.md"), new RegExp(`\\b${skills} public skills[^]*\\b${hidden} other agents`));
  assert.match(read("README.ar.md"), new RegExp(`${skills} مهارة عامة[^]*${hidden} وكيلًا آخر`));
  for (const p of base.plugins.filter((x) => x.provenance === "catalog")) {
    for (const name of ["README.md", "README.ar.md"]) {
      if (p.id !== "executive-center") assert.ok(read(name).includes(`| ${p.id} |`), `${name}: ${p.id}`);
    }
  }
});

test("no private path, key, address or project id, and only the digits 0 to 9", () => {
  const forbidden = /C:[\\/]+Users|\/Users\/|proj_[a-z0-9]{8}|thr_[a-z0-9]{8}|sk-[A-Za-z0-9]{16}|gh[pousr]_[A-Za-z0-9]{20}|[\w.+-]+@(gmail|outlook|hotmail)\.|API_KEY/;
  for (const file of all.filter((f) => !f.endsWith("setup.test.mjs"))) {
    const text = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(text, forbidden, file);
    assert.equal(/\p{Nd}/u.test(text.replace(/[0-9]/g, "")), false, `${file}: other digits`);
  }
});
