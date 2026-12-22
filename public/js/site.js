// Runs on every page: optional footer links and offline support.
import { SITE } from "./config.js";

function safeHttps(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

for (const [name, url] of [["github", SITE.githubUrl], ["kofi", SITE.kofiUrl]]) {
  const href = url ? safeHttps(url) : null;
  if (!href) continue;
  for (const item of document.querySelectorAll('[data-link="' + name + '"]')) {
    const a = item.tagName === "A" ? item : item.querySelector("a");
    if (a) a.href = href;
    item.hidden = false;
  }
}

// Offline support: the service worker keeps this site's own files so it opens without a connection.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
}
