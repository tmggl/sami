import { fetchWithTimeout } from "./firestore-rest.js?v=20260911-api-1";

const section = document.getElementById("desktop-series");
const form = document.getElementById("desktopSeriesForm");
const phone = document.getElementById("desktopSeriesPhone");
const submit = document.getElementById("desktopSeriesSubmit");
const challenge = document.getElementById("desktopSeriesChallenge");
const status = document.getElementById("desktopSeriesStatus");
let widget;
let token = "";
let sending = false;

function showStatus(message, error = false) {
  status.textContent = message;
  status.toggleAttribute("data-error", error);
}

function setToken(value = "") {
  token = value;
  submit.disabled = sending || !token;
}

function loadTurnstile() {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => window.turnstile ? window.turnstile.ready(resolve) : reject();
    script.onerror = reject;
    document.head.append(script);
  });
}

async function loadSeries() {
  try {
    const response = await fetchWithTimeout("/api/desktop-series", { cache: "no-store" });
    if (!response.ok) return;
    const { visible, siteKey } = await response.json();
    if (!visible || !siteKey) return;
    section.hidden = false;
    await loadTurnstile();
    widget = window.turnstile.render(challenge, {
      sitekey: siteKey,
      action: "desktop_series_sms",
      language: "ar",
      appearance: "interaction-only",
      size: challenge.clientWidth < 300 ? "compact" : "flexible",
      "response-field": false,
      callback: setToken,
      "expired-callback": () => setToken(),
      "error-callback": () => {
        setToken();
        showStatus("تعذر التحقق الأمني. حدّث الصفحة وحاول مرة أخرى.", true);
      }
    });
  } catch {
    if (!section.hidden) showStatus("تعذر تحميل التحقق الأمني. حدّث الصفحة وحاول مرة أخرى.", true);
  }
}

phone.addEventListener("input", () => {
  const digits = "٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹";
  phone.value = phone.value.replace(/[٠-٩۰-۹]/g, digit => String(digits.indexOf(digit) % 10));
});
phone.addEventListener("invalid", () => showStatus("أدخل رقمًا يبدأ بـ 05 ويتكون من 10 أرقام.", true));

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (sending || !token) return;
  sending = true;
  submit.disabled = true;
  showStatus("جاري إرسال الرابط…");
  try {
    const response = await fetchWithTimeout("/api/desktop-series/sms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: phone.value, token })
    }, 20000);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    phone.value = "";
    showStatus("تم إرسال رابط سلسلة سطح المكتب برسالة نصية. تحقق من رسائل جوالك.");
    form.hidden = true;
  } catch (error) {
    showStatus(error instanceof TypeError || error.name === "AbortError"
      ? "تعذر تأكيد الإرسال. تحقق من رسائلك أو حاول لاحقًا."
      : error.message || "تعذر إرسال الرابط الآن.", true);
  } finally {
    sending = false;
    setToken();
    if (!form.hidden) window.turnstile.reset(widget);
  }
});

loadSeries();
