import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const gate = [
  "qitaa-ci.yml",
  "qitaa-db-ci.yml",
  "qitaa-browser-ci.yml",
  "qitaa-buyer-seller-e2e.yml",
  "qitaa-vehicle-preview.yml",
];

/** Read exact branch filters from the workflow's top-level on: block. */
function branchesFor(workflow, event) {
  const lines = workflow.split(/\r?\n/);
  const on = lines.findIndex((line) => /^on:\s*$/.test(line));
  assert.ok(on >= 0, "workflow must have an on: section");
  const topEnd = lines.findIndex((line, index) => index > on && /^\S/.test(line));
  const trigger = lines.slice(on + 1, topEnd < 0 ? undefined : topEnd);
  const start = trigger.findIndex((line) => line.trim() === event + ":" && /^ {2}\S/.test(line));
  assert.ok(start >= 0, event + " trigger must exist");
  const next = trigger.findIndex((line, index) => index > start && /^ {2}\S/.test(line));
  const block = trigger.slice(start + 1, next < 0 ? undefined : next);
  const index = block.findIndex((line) => /^ {4}branches:/.test(line));
  assert.ok(index >= 0, event + " must declare explicit branches");
  const inline = block[index].match(/^ {4}branches:\s*\[([^\]]*)\]\s*$/);
  if (inline) return inline[1].split(",").map((v) => v.trim().replace(/^['"]|['"]$/g, ""));
  assert.match(block[index], /^ {4}branches:\s*$/);
  return block
    .slice(index + 1)
    .filter((line) => /^ {6}-\s+\S/.test(line))
    .map((line) =>
      line
        .replace(/^ {6}-\s+/, "")
        .trim()
        .replace(/^['"]|['"]$/g, ""),
    );
}

for (const name of gate) {
  test(name + " runs against the merged main SHA and PRs", () => {
    const workflow = readFileSync(
      new URL("../../.github/workflows/" + name, import.meta.url),
      "utf8",
    );
    assert.ok(branchesFor(workflow, "push").includes("main"), "missing push/main gate");
    assert.ok(
      branchesFor(workflow, "pull_request").includes("main"),
      "missing pull_request/main gate",
    );
  });
}
