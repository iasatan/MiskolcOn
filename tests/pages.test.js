import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

test("Pages root opens the application while preserving date and fragment links", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  for (const address of [
    "https://iasatan.github.io/MiskolcOn/",
    "https://iasatan.github.io/MiskolcOn/?date=2026-12-14#forrasok",
    "https://iasatan.github.io/MiskolcOn/index.html?date=2026-12-20",
  ]) {
    const original = new URL(address);
    let destination;
    runInNewContext(script, {
      location: {
        search: original.search, hash: original.hash,
        replace: target => { destination = new URL(target, original); },
      },
    });
    assert.equal(destination.pathname, "/MiskolcOn/site/");
    assert.equal(destination.search, original.search);
    assert.equal(destination.hash, original.hash);
    assert.equal(destination.origin, original.origin);
  }
});
