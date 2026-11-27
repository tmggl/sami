import path from "node:path";

export const ADMIN_PANEL_PATH = "/samidesk";
export const ADMIN_PANEL_URL = `https://www.samialzamzami.com${ADMIN_PANEL_PATH}`;

export function mountAdminPanel(app, rootDirectory) {
  // Only this exact route serves the sign-in shell; Firebase and the API keep
  // enforcing role checks independently of the public sign-in page.
  app.get(/^\/samidesk\/$/, (_req, res) => res.redirect(308, ADMIN_PANEL_PATH));
  app.get(/^\/samidesk$/, (_req, res) => {
    res.set("Cache-Control", "private, no-store");
    res.set("X-Robots-Tag", "noindex, nofollow");
    res.sendFile(path.join(rootDirectory, "server", "pages", "samidesk.html"));
  });
  // A public redirect from the old path would advertise the replacement.
  app.get(/^\/admin(?:\.html)?\/?$/i, (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.status(404).type("text").send("Not found");
  });
}
