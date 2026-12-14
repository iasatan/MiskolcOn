import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

test("Pages root serves the application with resolvable local assets", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /id="programok"/);
  assert.doesNotMatch(html, /http-equiv="refresh"|location\.replace/i);
  for (const asset of ["./site/assets/mark.svg", "./site/styles.css", "./site/app.js"]) {
    assert.ok(html.includes(`"${asset}"`), `Missing ${asset}`);
    const url = new URL(asset, "https://iasatan.github.io/MiskolcOn/");
    assert.equal(url.pathname, `/MiskolcOn/${asset.slice(2)}`);
    await readFile(new URL(`../${asset.slice(2)}`, import.meta.url));
  }
});

test("old site links redirect to the root, preserving date and fragment", async () => {
  const html = await readFile(new URL("../site/index.html", import.meta.url), "utf8");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  for (const address of [
    "https://iasatan.github.io/MiskolcOn/site/",
    "https://iasatan.github.io/MiskolcOn/site/?date=2026-12-14#forrasok",
    "https://iasatan.github.io/MiskolcOn/site/index.html?date=2026-12-20",
  ]) {
    const original = new URL(address);
    let destination;
    runInNewContext(script, {
      location: {
        search: original.search, hash: original.hash,
        replace: target => { destination = new URL(target, original); },
      },
    });
    assert.equal(destination.pathname, "/MiskolcOn/");
    assert.equal(destination.search, original.search);
    assert.equal(destination.hash, original.hash);
    assert.equal(destination.origin, original.origin);
  }
});
