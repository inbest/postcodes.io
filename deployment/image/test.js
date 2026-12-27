"use strict";
// Runs inside the built image, without a database (see ../README.md, "Our image"):
//   docker run --rm -v "$PWD/test.js:/tmp/test.js:ro" <image> node /tmp/test.js
const assert = require("node:assert");
const fs = require("node:fs");
const DIST = "/app/dist";
const LOG = "/tmp/test.log";

const { getConfig } = require(`${DIST}/config/config`);
const db = require(`${DIST}/app/queries/db`);
let fail = false;
db.pool.query = async () => {
  if (fail) throw new Error("database is down");
  return { rows: [{ postcode: "ZZ9 9ZZ", outcode: "ZZ9", incode: "9ZZ", pc_compact: "ZZ99ZZ" }] };
};
const config = getConfig();
config.log = { ...config.log, file: LOG };
const app = require(`${DIST}/app`).default(config);

const read = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8") : "");
const server = app.listen(0, "127.0.0.1", async () => {
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    // Returns what this one request added to the log.
    const call = async (path, options) => {
      const before = read().length;
      const { status } = await fetch(base + path, options);
      await new Promise((resolve) => setTimeout(resolve, 40));
      const added = read().slice(before);
      assert.doesNotMatch(added, /ZZ9|9ZZ|51\.5|0\.12/i, `${path} leaked: ${added}`);
      return { status, added };
    };

    // Every declared route that takes something in its path.
    const routes = fs.readFileSync(`${DIST}/config/routes.js`, "utf8");
    const patterns = [...routes.matchAll(/router\.get\("([^"]*:[^"]*)"/g)].map((m) => m[1]);
    assert.ok(patterns.length >= 10, `only ${patterns.length} routes found`);
    for (const pattern of patterns) {
      const path = pattern
        .replace(":longitude", "0.12").replace(":latitude", "51.5")
        .replace(/:\w+/, "ZZ9%209ZZ");
      const { added } = await call(path);
      assert.ok(added.includes(`"GET ${pattern} `.slice(1)), `${pattern} not logged: ${added}`);
    }

    const ok = await call("/postcodes/ZZ99ZZ");
    assert.equal(ok.status, 200);
    assert.match(ok.added, /GET \/postcodes\/:postcode 200 [\d.]+ ms/);
    assert.match((await call("/postcodes?q=ZZ99ZZ")).added, /GET \/postcodes 200/);
    assert.match((await call("/nothing/ZZ99ZZ")).added, /GET \(no route\) 404/);

    const badBody = await call("/postcodes", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: '{"postcodes": [ZZ99ZZ]}',
    });
    assert.equal(badBody.status, 400);
    assert.match(badBody.added, /"level":50/);
    assert.match((await call("/postcodes/ZZ99ZZ%")).added, /"level":50/);

    for (const agent of ["GoogleHC/1.0", "kube-probe/1.35"]) {
      const headers = { "User-Agent": agent };
      assert.equal((await call("/ping", { headers })).added, "");
      assert.equal((await call("/", { headers })).added, "");
      fail = true;
      assert.match((await call("/ready", { headers })).added, /GET \/ready 500/);
      fail = false;
    }
    assert.match((await call("/ping")).added, /GET \/ping 200/);

    fail = true;
    const down = await call("/postcodes/ZZ99ZZ");
    assert.equal(down.status, 500);
    assert.match(down.added, /database is down/);
    assert.match(down.added, /GET \/postcodes\/:postcode 500/);

    console.log(`PASS (${patterns.length} routes with a value in the path)`);
    process.exit(0);
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
});
