// TA-362: decks.chinese.collectors comes from public_deck_sales and never touches the download totals.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import worker from "../worker.js";

const dir = new URL("../migrations/", import.meta.url);
function makeDb() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const wrap = (sql, args = []) => ({
    bind: (...a) => wrap(sql, a),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
  });
  return { db, prepare: (sql) => wrap(sql) };
}
const read = async (DB) => (await worker.fetch(new Request("https://downloads.tecnotarot.com/api/public-totals"), { DB }, { waitUntil() {} })).json();

test("sums the stores of the Chinese deck only and leaves the downloads alone", async () => {
  const DB = makeDb();
  const { decks, ...before } = await read(DB);
  assert.deepEqual(decks, { chinese: { collectors: 0 } });
  DB.db.exec("INSERT INTO public_deck_sales (deck, source, sales) VALUES ('chinese', 'microsoft', 2), ('chinese', 'mac_direct', 3), ('neon', 'microsoft', 50)");
  const { decks: after, ...rest } = await read(DB);
  assert.deepEqual(after, { chinese: { collectors: 5 } });
  assert.deepEqual(rest, before);
});

test("a read error hides the field and keeps the downloads", async () => {
  const DB = makeDb(), prepare = DB.prepare;
  DB.prepare = (sql) => { if (sql.includes("public_deck_sales")) throw new Error("D1 timeout"); return prepare(sql); };
  const body = await read(DB);
  assert.equal(body.decks, undefined);
  assert.equal(typeof body.total, "number");
});
