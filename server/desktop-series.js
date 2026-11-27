import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { requireAdmin, requirePrimary } from "./auth.js";
import { audit } from "./db.js";
import { ValidationError, validateSaudiLocalPhone } from "./validation.js";

const { sendMsegatSms } = createRequire(import.meta.url)("../functions/lib/notification.js");
const seriesId = "desktop-series";
const turnstileAction = "desktop_series_sms";
const publicOrigins = new Set(["https://www.samialzamzami.com", "https://samialzamzami.com"]);
const defaultSettings = {
  visible: true,
  url: "https://sami-link.com/courses/desktop-project-series/"
};

function exactFields(body, ...fields) {
  return body && typeof body === "object" && !Array.isArray(body)
    && Object.keys(body).length === fields.length && fields.every(field => Object.hasOwn(body, field));
}

export function validateSeriesSettings(body) {
  if (!exactFields(body, "visible", "url") || typeof body.visible !== "boolean") {
    throw new ValidationError("إعدادات السلسلة غير صحيحة.");
  }
  const url = typeof body.url === "string" ? body.url.trim() : "";
  if (!/^https:\/\/sami-link\.com\/courses\/[a-z0-9]+(?:-[a-z0-9]+)*\/?$/.test(url) || url.length > 140) {
    throw new ValidationError("أدخل رابط صفحة السلسلة على sami-link.com.", "url");
  }
  return { visible: body.visible, url: url.endsWith("/") ? url : `${url}/` };
}

export function validateSeriesRequest(body) {
  if (!exactFields(body, "phone", "token") || typeof body.phone !== "string") {
    throw new ValidationError("بيانات طلب الرابط غير صحيحة.");
  }
  if (typeof body.token !== "string" || !body.token.trim() || body.token.length > 2048) {
    throw new ValidationError("أكمل التحقق الأمني ثم حاول مجددًا.");
  }
  return { phone: `966${validateSaudiLocalPhone(body.phone).slice(1)}`, token: body.token };
}

function config() {
  const { DESKTOP_SERIES_TURNSTILE_SITE_KEY: siteKey, DESKTOP_SERIES_TURNSTILE_SECRET: secret,
    MSEGAT_USERNAME: username, MSEGAT_API_KEY: apiKey, MSEGAT_SENDER_NAME: sender } = process.env;
  return { ready: Boolean(siteKey && secret && username && apiKey && sender), siteKey, secret, username, apiKey, sender };
}

async function getSettings(pool) {
  const { rows } = await pool.query("SELECT data FROM settings WHERE id = $1", [seriesId]);
  return rows.length ? validateSeriesSettings(rows[0].data) : defaultSettings;
}

export async function verifySeriesChallenge({ token, secret, hostname }) {
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret, response: token }),
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw new Error("Turnstile unavailable");
  const result = await response.json();
  return result.success === true && result.hostname === hostname && result.action === turnstileAction;
}

function requestHash(secret, kind, value) {
  return createHmac("sha256", secret).update(`desktop-series:${kind}:${value}`).digest("hex");
}

async function reserveSms(pool, { phone, ip, token, secret }) {
  const phoneHash = requestHash(secret, "phone", phone);
  const ipHash = requestHash(secret, "ip", ipKeyGenerator(ip));
  const tokenHash = requestHash(secret, "token", token);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialize quota checks across app replicas before making any provider calls.
    await client.query("SELECT pg_advisory_xact_lock(728031, 1)");
    const { rows: [limits] } = await client.query(`
      SELECT COUNT(*)::int AS daily,
             COUNT(*) FILTER (WHERE ip_hash = $1 AND created_at >= NOW() - INTERVAL '1 hour')::int AS hourly_ip,
             COALESCE(BOOL_OR(phone_hash = $2), false) AS phone_used,
             COALESCE(BOOL_OR(token_hash = $3), false) AS token_used
      FROM desktop_series_sms_requests
      WHERE created_at >= NOW() - INTERVAL '24 hours'
    `, [ipHash, phoneHash, tokenHash]);
    let result = "limited";
    if (limits.token_used) {
      result = "replayed";
    } else if (limits.phone_used) {
      result = "phone";
    } else if (limits.daily < 60 && limits.hourly_ip < 6) {
      await client.query("DELETE FROM desktop_series_sms_requests WHERE created_at < NOW() - INTERVAL '24 hours'");
      await client.query(
        "INSERT INTO desktop_series_sms_requests (token_hash, phone_hash, ip_hash) VALUES ($1, $2, $3)",
        [tokenHash, phoneHash, ipHash]
      );
      result = "reserved";
    }
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export function mountDesktopSeries(app, pool) {
  const limitRequests = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 12,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "محاولات كثيرة. انتظر قليلًا ثم حاول مجددًا." }
  });

  app.get("/api/desktop-series", async (_req, res) => {
    const settings = await getSettings(pool);
    const { ready, siteKey } = config();
    res.json(settings.visible && ready ? { visible: true, siteKey } : { visible: false });
  });

  app.post("/api/desktop-series/sms", limitRequests, async (req, res) => {
    const origin = req.get("origin");
    if (!publicOrigins.has(origin)) return res.status(403).json({ error: "أرسل الطلب من صفحة السلسلة." });
    if (!req.is("application/json")) return res.status(415).json({ error: "صيغة الطلب غير صحيحة." });
    const input = validateSeriesRequest(req.body);
    const sms = config();
    if (!sms.ready || !(await getSettings(pool)).visible) {
      return res.status(404).json({ error: "طلب رابط السلسلة غير متاح حاليًا." });
    }

    let verified;
    try {
      verified = await verifySeriesChallenge({ token: input.token, secret: sms.secret, hostname: new URL(origin).hostname });
    } catch {
      return res.status(503).json({ error: "تعذر التحقق الأمني الآن. حاول مجددًا بعد قليل." });
    }
    if (!verified) return res.status(400).json({ error: "أعد التحقق الأمني ثم حاول مجددًا." });

    const settings = await getSettings(pool);
    if (!settings.visible) return res.status(404).json({ error: "طلب رابط السلسلة غير متاح حاليًا." });
    const reservation = await reserveSms(pool, { ...input, ip: req.ip, secret: sms.secret });
    if (reservation === "replayed") return res.status(400).json({ error: "أعد التحقق الأمني ثم حاول مجددًا." });
    if (reservation === "phone") return res.status(429).json({ error: "يمكن طلب الرابط للرقم نفسه مرة كل 24 ساعة." });
    if (reservation === "limited") return res.status(429).json({ error: "بلغ الإرسال حده المؤقت. حاول مرة أخرى لاحقًا." });

    try {
      // The public request cannot supply the link, message, sender, or credentials.
      await sendMsegatSms({ ...sms, phone: input.phone, message: `سطح المكتب:\n${settings.url}` });
    } catch {
      console.error("desktop series SMS delivery could not be confirmed");
      return res.status(502).json({ error: "تعذر تأكيد الإرسال. تحقق من رسائلك أو تواصل معنا عبر واتساب." });
    }
    res.json({ ok: true });
  });

  app.get("/api/admin/desktop-series", requireAdmin, requirePrimary, async (_req, res) => {
    res.json({ ...(await getSettings(pool)), smsReady: config().ready });
  });

  app.put("/api/admin/desktop-series", requireAdmin, requirePrimary, async (req, res) => {
    const settings = validateSeriesSettings(req.body);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`
        INSERT INTO settings (id, data) VALUES ($1, $2::jsonb)
        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()
      `, [seriesId, JSON.stringify(settings)]);
      await audit(client, req.admin, "save", "series", seriesId, settings);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    res.json({ ...settings, smsReady: config().ready });
  });
}
