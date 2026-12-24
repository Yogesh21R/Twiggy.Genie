const assert = require("node:assert/strict");
const { PGlite } = require("@electric-sql/pglite");
process.env.PORT = "37845";
process.env.LLM_API_KEY = "dummy";
process.env.JWT_SECRET = require("node:crypto").randomBytes(32).toString("hex");
process.env.LLM_BASE_URL = "http://127.0.0.1:37846/";
let count = 0;
require("http")
  .createServer((req, res) => {
    req.resume();
    count++;
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: ["add_to_cart", "preview_order"].map((name, i) => ({
                id: "f" + i,
                type: "function",
                function: {
                  name,
                  arguments: i ? "{}" : '{"dish_id":"D","quantity":1}',
                },
              })),
            },
          },
        ],
      }),
    );
  })
  .listen(37846);
(async () => {
  const db = new PGlite();
  await db.exec(require("fs").readFileSync("src/db/schema.sql", "utf8"));
  await db.exec(`INSERT INTO users(id,email,password_hash,name,diet,city,address,lat,lng) VALUES ('u','mail','hash','user','veg','Bengaluru','home',12,77);
INSERT INTO restaurants VALUES('R','Biryani Express 31','Bengaluru','sweets','',12,77,4.9,'',true,1);
INSERT INTO dishes VALUES('D','R','Rasmalai','veg',true,1,'[]',124,12,4.9)`);
  const { pool } = require("./src/db/client.ts");
  pool.query = (sql, args) => db.query(sql, args);
  let queue = Promise.resolve();
  pool.connect = async () => {
    let release;
    const prev = queue;
    queue = new Promise((r) => (release = r));
    await prev;
    return { query: pool.query, release };
  };
  const { signUserToken, getUserById } = require("./src/services/auth.ts");
  const headers = {
    Authorization: "Bearer " + signUserToken("u"),
    "Content-Type": "application/json",
  };
  require("./src/index.ts");
  const root = "http://127.0.0.1:37845/api/";
  const api = async (path, body) => {
    const r = await fetch(root + path, {
      headers,
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
    return path === "chat" ? await r.text() : await r.json();
  };
  async function chat(content, previewId) {
    const raw = await api("chat", {
      messages: [{ role: "user", content }],
      previewId,
    });
    const ev = raw
      .split("\n\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l.slice(6)))
      .at(-1);
    if (ev.type !== "done") throw Error(JSON.stringify(ev));
    console.log(
      content,
      ev.data.reply,
      ev.data.tool_calls.map((x) => x.tool),
    );
    return ev.data;
  }
  const set = (quantity) =>
    api("cart", { dish_id: "D", quantity, action: "set" });
  await set(4);
  assert.equal((await set(1)).total, 124);
  await set(0);
  const p = await chat("Get me a dessert under 150");
  assert.ok(p.previewId);
  const stream = await fetch(root + "orders/stream", { headers });
  const reader = stream.body.getReader();
  let order = await chat("yes, place the order", p.previewId);
  assert.equal(order.tool_calls.length, 1);
  assert.match(order.reply, /ORD_/);
  assert.match(new TextDecoder().decode((await reader.read()).value), /PLACED/);
  await reader.cancel();
  await chat("yes", p.previewId);
  await chat("yes");
  assert.equal(count, 1);
  assert.equal((await api("cart")).total, 0);
  assert.equal((await api("orders")).orders.length, 1);
  await set(1);
  await chat("Get me a dessert under 150");
  assert.equal((await api("cart")).total, 124);
  let x = await chat("review cart");
  await set(2);
  await chat("yes", x.previewId);
  assert.equal((await api("orders")).orders.length, 1);
  x = await chat("review cart");
  await Promise.all([chat("yes", x.previewId), chat("yes", x.previewId)]);
  assert.equal((await api("orders")).orders.length, 2);
  await set(17);
  await db.exec("UPDATE users SET default_budget=3000");
  x = await chat("review cart");
  x = await chat("yes", x.previewId);
  assert.ok(x.highValueStep);
  await chat("yes", x.previewId);
  assert.equal((await api("orders")).orders.length, 2);
  await chat("confirm high value", x.previewId);
  assert.equal((await api("orders")).orders.length, 3);
  console.log("PASS");
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
