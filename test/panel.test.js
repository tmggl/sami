import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import express from "express";
import { ADMIN_PANEL_PATH, ADMIN_PANEL_URL, mountAdminPanel } from "../server/panel.js";

test("SamiDesk serves only the new sign-in path and never advertises it on the old URL", async t => {
  const app = express();
  mountAdminPanel(app, fileURLToPath(new URL("../", import.meta.url)));
  app.use((_req, res) => res.status(404).type("text").send("Not found"));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const page = await fetch(url + ADMIN_PANEL_PATH);
  assert.equal(ADMIN_PANEL_PATH.slice(1).length, 8);
  assert.equal(ADMIN_PANEL_URL, "https://www.samialzamzami.com/samidesk");
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("X-Robots-Tag"), "noindex, nofollow");
  assert.equal(page.headers.get("Cache-Control"), "private, no-store");
  const html = await page.text();
  assert.match(html, /<title>SamiDesk/);
  assert.match(html, /id="loginForm"/);
  for (const old of ["/admin", "/admin/", "/ADMIN.HTML", "/admin.html", "/server/pages/samidesk.html"]) {
    const response = await fetch(url + old, { redirect: "manual" });
    assert.equal(response.status, 404, old);
    assert.equal(response.headers.get("Location"), null, old);
    assert.doesNotMatch(await response.text(), /samidesk/i, old);
  }
  const slash = await fetch(url + ADMIN_PANEL_PATH + "/", { redirect: "manual" });
  assert.equal(slash.status, 308);
  assert.equal(slash.headers.get("Location"), ADMIN_PANEL_PATH);
});
