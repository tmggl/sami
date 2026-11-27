import assert from "node:assert/strict";
import { test } from "node:test";
import { validateSeriesRequest, validateSeriesSettings, verifySeriesChallenge } from "../server/desktop-series.js";

const seriesUrl = "https://sami-link.com/courses/desktop-project-series/";

test("limits editable URLs to HTTPS series pages on SamiLink", () => {
  assert.deepEqual(validateSeriesSettings({ visible: true, url: seriesUrl.slice(0, -1) }), { visible: true, url: seriesUrl });
  for (const url of [
    "http://sami-link.com/courses/desktop-project-series/",
    "https://sami-link.com.evil.invalid/courses/desktop-project-series/",
    "https://sami-link.com@evil.invalid/courses/desktop-project-series/",
    "https://sami-link.com/courses/desktop-project-series/?next=https://evil.invalid",
    "https://sami-link.com/courses/../redirect/",
    "https://sami-link.com/courses/example/\nhttps://evil.invalid"
  ]) assert.throws(() => validateSeriesSettings({ visible: true, url }));
  assert.throws(() => validateSeriesSettings({ visible: "false", url: seriesUrl }));
  assert.throws(() => validateSeriesSettings({ visible: true, url: seriesUrl, message: "custom" }));
});

test("accepts only a single Saudi mobile and the challenge token", () => {
  const body = { phone: "0500000000", token: "turnstile-token" };
  assert.deepEqual(validateSeriesRequest(body), { phone: "966500000000", token: "turnstile-token" });
  for (const fields of [{ message: "custom" }, { url: seriesUrl }, { sender: "custom" }, { phone: ["0500000000"] }, { phone: "001555000000" }, { token: "" }]) {
    assert.throws(() => validateSeriesRequest({ ...body, ...fields }));
  }
});

test("requires a successful Turnstile result for the exact action and hostname", async t => {
  const approved = { success: true, hostname: "www.samialzamzami.com", action: "desktop_series_sms" };
  let result = approved;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
    assert.equal(options.body.get("secret"), "private-test-key");
    assert.equal(options.body.get("response"), "test-token");
    return Response.json(result);
  });
  const request = { token: "test-token", secret: "private-test-key", hostname: approved.hostname };
  assert.equal(await verifySeriesChallenge(request), true);
  for (const unapproved of [{ success: false }, { hostname: "samialzamzami.com" }, { action: "other" }]) {
    result = { ...approved, ...unapproved };
    assert.equal(await verifySeriesChallenge(request), false);
  }
});
