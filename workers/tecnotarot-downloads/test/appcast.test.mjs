// node --test workers/tecnotarot-downloads/test/appcast.test.mjs  (TA-347)
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

const PATH = "/macos/appcast.xml";
const XML = '<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>Versão</title></channel></rss>';
const SIZE = new TextEncoder().encode(XML).length;

// D1 answers that every store is held; any write fails the test.
function makeEnv({ present = true, etag = '"feed1"' } = {}) {
  const reads = [];
  const object = { size: SIZE, httpEtag: etag };
  const found = (method, key) => {
    reads.push([method, key]);
    return present && key === "macos/appcast.xml";
  };
  return {
    reads,
    DB: {
      prepare(sql) {
        assert.match(sql, /^SELECT .* FROM store_release_state$/);
        return { async all() { return { results: ["android", "windows", "rustore", "ios", "macos"].map((store) => ({ store, state: "held" })) }; } };
      },
    },
    DOWNLOADS_BUCKET: {
      async head(key) { return found("head", key) ? object : null; },
      async get(key) { return found("get", key) ? { ...object, body: new Response(XML).body } : null; },
    },
  };
}

const call = (env, method = "GET", path = PATH) =>
  worker.fetch(new Request(`https://downloads.tecnotarot.com${path}`, { method }), env, { waitUntil: () => assert.fail("nothing is tracked") });

const assertFeedHeaders = (res) => {
  assert.equal(res.headers.get("Content-Type"), "application/xml; charset=utf-8");
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=300");
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(res.headers.get("Content-Length"), String(SIZE));
  assert.equal(res.headers.get("ETag"), '"feed1"');
};

test("appcast: GET answers 200 with the feed while macos is held", async () => {
  const env = makeEnv();
  assert.equal((await call(env, "GET", "/macos")).status, 403); // the installer stays closed
  const res = await call(env);
  assert.equal(res.status, 200);
  assertFeedHeaders(res);
  assert.equal(await res.text(), XML);
  assert.deepEqual(env.reads, [["get", "macos/appcast.xml"]]);
});

test("appcast: HEAD answers 200 with the same headers and no body", async () => {
  const env = makeEnv();
  const res = await call(env, "HEAD");
  assert.equal(res.status, 200);
  assertFeedHeaders(res);
  assert.equal(await res.text(), "");
  assert.deepEqual(env.reads, [["head", "macos/appcast.xml"]]);
});

test("appcast: without an ETag the header is left out", async () => {
  const res = await call(makeEnv({ etag: null }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("ETag"), null);
});

test("appcast: 404 when the object is missing", async () => {
  for (const method of ["GET", "HEAD"]) {
    const res = await call(makeEnv({ present: false }), method);
    assert.equal(res.status, 404);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    if (method === "GET") assert.deepEqual(await res.json(), { error: "not_found" });
    else assert.equal(await res.text(), "");
  }
});

test("appcast: other methods get 405", async () => {
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
    const env = makeEnv();
    const res = await call(env, method);
    assert.equal(res.status, 405);
    assert.equal(res.headers.get("Allow"), "GET, HEAD");
    assert.equal(env.reads.length, 0);
  }
});
