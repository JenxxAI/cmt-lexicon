import assert from "node:assert/strict";
import { createCommunityCache } from "../src/lib/community-cache";
import { getCommunityClient } from "../src/lib/supabase";

async function main() {
  let time = 0,
    calls = 0;
  const cache = createCommunityCache(30, 2, () => time);
  const fetcher = async () => ++calls;
  const yes = () => true;
  assert.deepEqual(
    await Promise.all([
      cache.read("a", fetcher, yes),
      cache.read("a", fetcher, yes),
    ]),
    [1, 1],
  );
  assert.equal(await cache.read("a", fetcher, yes), 1);
  time = 30;
  assert.equal(await cache.read("a", fetcher, yes), 2);
  await cache.read("b", fetcher, yes);
  await cache.read("c", fetcher, yes);
  assert.equal(await cache.read("a", fetcher, yes), 5); // bounded eviction
  await cache.read("private", fetcher, () => false);
  assert.equal(await cache.read("private", fetcher, () => false), 7);
  await assert.rejects(
    cache.read(
      "error",
      async () => {
        throw Error("offline");
      },
      yes,
    ),
    /offline/,
  );
  assert.equal(await cache.read("error", fetcher, yes), 8);
  let resolve!: (value: number) => void;
  const old = cache.read(
    "race",
    () =>
      new Promise<number>((done) => {
        resolve = done;
      }),
    yes,
  );
  await Promise.resolve();
  cache.clear();
  const current = await cache.read("race", async () => 99, yes);
  resolve(10);
  await old;
  assert.equal(current, 99);
  assert.equal(await cache.read("race", fetcher, yes), 99); // old response cannot refill cleared cache

  const originalFetch = globalThis.fetch;
  const client = getCommunityClient();
  let network = 0;
  let status = "approved";
  let account: string | null = null;
  globalThis.fetch = async (input) => {
    network++;
    const path = String(input);
    if (path.includes("session/"))
      return Response.json({
        data: { session: account ? { user: { id: account } } : null },
        error: null,
      });
    if (path.includes("projects/"))
      return Response.json({
        data: [{ id: "fixture", status }],
        count: 1,
        error: null,
      });
    if (path.includes("project/"))
      return Response.json({ data: { id: "fixture", status }, error: null });
    return Response.json({ data: null, error: null });
  };
  try {
    await client.auth.getSession();
    const options = { view: "browse", page: 0, kind: "all", search: "" };
    let before = network;
    await client.projects(options);
    await client.projects(options);
    assert.equal(network - before, 1);
    await client.projects({ ...options, search: "different" });
    assert.equal(network - before, 2);
    before = network;
    await client.projects({ ...options, view: "mine" });
    await client.projects({ ...options, view: "mine" });
    assert.equal(network - before, 2);
    before = network;
    await client.project("public");
    await client.project("public");
    assert.equal(network - before, 1);
    await client.project("public", true);
    assert.equal(network - before, 2);
    status = "pending";
    before = network;
    await client.project("private");
    await client.project("private");
    assert.equal(network - before, 2);
    status = "approved";
    await client.rpc("edit_community_project", {});
    before = network;
    await client.projects(options);
    assert.equal(network - before, 1);
    account = "second-account";
    await client.auth.getSession();
    before = network;
    await client.projects(options);
    assert.equal(network - before, 1);
    await client.auth.signOut();
    before = network;
    await client.projects(options);
    assert.equal(network - before, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log(
    "Community cache checks passed: expiry, bounded size, deduplication, failures, invalidation races, private bypass, filters, mutations, account changes and logout.",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
