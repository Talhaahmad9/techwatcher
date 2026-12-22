// Checks labels.json (next to this file) against a demo-shop checkout.
// Usage: node check-labels.mjs <demo-folder>
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const TARGETS = ["next@16", "tailwindcss@4"];
const FIELDS = ["id", "target", "file", "line", "snippet", "change", "source"];

// True if the snippet appears as a whole token, not only inside a longer class
// name such as "border" in "border-gray-200" or "ring" in "focus:ring".
function hasWholeMatch(text, snippet) {
  for (let at = text.indexOf(snippet); at !== -1; at = text.indexOf(snippet, at + 1)) {
    const cutLeft = /^[\w-]/.test(snippet) && /[\w:/-]$/.test(text.slice(0, at));
    const cutRight = /[\w-]$/.test(snippet) && /^([\w/-]|:\S)/.test(text.slice(at + snippet.length));
    if (!cutLeft && !cutRight) return true;
  }
  return false;
}

assert(hasWholeMatch('"rounded-sm border p-3"', "border"));
assert(!hasWholeMatch('"border-gray-200"', "border"));
assert(!hasWholeMatch('"hover:border"', "border"));
assert(!hasWholeMatch('"focus:ring-2"', "focus:ring"));

async function git(cwd, ...args) {
  // fsmonitor off: the scanned repo's git config must not run a program.
  const { stdout } = await run("git", ["-c", "core.fsmonitor=false", ...args], { cwd });
  return stdout;
}

async function resolveInside(root, file) {
  if (typeof file !== "string" || !file || path.isAbsolute(file)) {
    throw new Error(`path must be relative: ${JSON.stringify(file)}`);
  }
  const outside = (full) => {
    const rel = path.relative(root, full);
    return rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
  };
  // Check the text first, so a path outside is rejected without touching it,
  // then the real path, in case a link points outside.
  const joined = path.resolve(root, file);
  const full = outside(joined) ? joined : await realpath(joined);
  if (outside(full)) throw new Error(`path leaves the demo folder: ${file}`);
  return full;
}

async function checkRepo(root, ref) {
  if ((await git(root, "rev-parse", "--show-prefix")).trim()) {
    throw new Error("the path is not the top folder of the demo repo");
  }
  if (await git(root, "status", "--porcelain", "--untracked-files=all")) {
    throw new Error("the demo folder is not clean");
  }
  const head = await git(root, "rev-parse", "HEAD");
  const tagged = await git(root, "rev-parse", "--verify", `refs/tags/${ref}^{commit}`);
  if (head !== tagged) throw new Error(`the demo folder is not at the tag "${ref}"`);
}

async function checkEntry(root, entry, cleanFiles, tracked) {
  const missing = FIELDS.filter((field) => entry?.[field] === undefined || entry[field] === "");
  if (missing.length) throw new Error(`missing ${missing.join(", ")}`);
  if (!TARGETS.includes(entry.target)) throw new Error(`unknown target ${entry.target}`);
  if (!Number.isInteger(entry.line) || entry.line < 1) throw new Error("line must be 1 or more");

  const full = await resolveInside(root, entry.file);
  if (cleanFiles.includes(full)) throw new Error(`points to a clean file: ${entry.file}`);
  // Ignored files are not part of the tag, so their lines cannot be trusted.
  if (!tracked.has(entry.file)) throw new Error(`not a tracked file: ${entry.file}`);

  const line = (await readFile(full, "utf8")).split(/\r?\n/)[entry.line - 1] ?? "";
  if (!line.includes(entry.snippet)) {
    throw new Error(`"${entry.snippet}" is not on ${entry.file}:${entry.line}`);
  }
  if (!hasWholeMatch(line, entry.snippet)) {
    throw new Error(`"${entry.snippet}" only matches inside a longer name on ${entry.file}:${entry.line}`);
  }
}

async function main(demoArg) {
  if (!demoArg) throw new Error("usage: node check-labels.mjs <demo-folder>");
  const data = JSON.parse(await readFile(new URL("labels.json", import.meta.url), "utf8"));
  const { repo, ref, cleanFiles, labels, optional } = data;
  if (!repo || !ref || ![cleanFiles, labels, optional].every(Array.isArray)) {
    throw new Error("labels.json needs repo, ref, cleanFiles, labels and optional");
  }

  const root = await realpath(demoArg);
  await checkRepo(root, ref);
  const tracked = new Set((await git(root, "ls-files", "-z")).split("\0"));
  const clean = await Promise.all(cleanFiles.map((file) => resolveInside(root, file)));

  const errors = [];
  const ids = new Set();
  const places = new Set();
  for (const entry of [...labels, ...optional]) {
    try {
      if (ids.has(entry?.id)) throw new Error("id is repeated");
      ids.add(entry?.id);
      await checkEntry(root, entry, clean, tracked);
      const place = JSON.stringify([entry.target, entry.file, entry.line, entry.snippet]);
      if (places.has(place)) throw new Error("same target, file, line and snippet as another entry");
      places.add(place);
    } catch (error) {
      errors.push(`${entry?.id ?? "(no id)"}: ${error.message}`);
    }
  }
  if (errors.length) throw new Error(`${errors.length} bad entries\n  ${errors.join("\n  ")}`);

  for (const target of TARGETS) {
    const count = (list) => list.filter((entry) => entry.target === target).length;
    console.log(`${target}: ${count(labels)} labels, ${count(optional)} optional`);
  }
  console.log(`total: ${labels.length} labels, ${optional.length} optional. All checks passed.`);
}

main(process.argv[2]).catch((error) => {
  console.error(`FAILED: ${error.message}`);
  process.exitCode = 1;
});
