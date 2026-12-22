// The code generator page. Everything runs in this tab.
import { decode } from "./base32.js";
import { importKey, totp, secondsLeft, counterFor, groupCode } from "./totp.js";
import { makeAccount, parseAny } from "./otpauth.js";
import * as vault from "./vault.js";
import { decodeImageFile, CameraScanner, cameraErrorMessage } from "./scanner.js";

const STORE_KEY = "tick.vault.v1";
const $ = (id) => document.getElementById(id);

/* ---------- small helpers ---------- */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids) el.append(kid);
  return el;
}

let statusTimer = 0;
function say(message) {
  const el = $("status");
  el.textContent = message;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => (el.textContent = ""), 6000);
}

function addStatus(message, isError = false) {
  const el = $("add-status");
  el.textContent = message;
  el.classList.toggle("error", isError);
}

/* ---------- state ---------- */
const state = {
  accounts: [],
  session: null, // vault key when "saved on this device" is on and unlocked
  locked: false, // an encrypted copy exists but is not unlocked yet
  keys: new Map(), // account id -> CryptoKey
  rendered: new Map(), // account id -> { counter, code, els }
};

function readEnvelope() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function storageAvailable() {
  try {
    const k = "tick.test";
    localStorage.setItem(k, "1");
    localStorage.removeItem(k);
    return true;
  } catch {
    return false;
  }
}

async function persist() {
  if (!state.session) return;
  const envelope = await vault.seal(state.accounts, state.session);
  localStorage.setItem(STORE_KEY, JSON.stringify(envelope));
}

/* ---------- passphrase dialog ---------- */
function askPassphrase({ title, body, confirm = false, submitLabel, work }) {
  const dialog = $("pass-dialog");
  const form = $("pass-form");
  const p1 = $("pass-1");
  const p2 = $("pass-2");
  const err = $("pass-error");
  $("pass-title").textContent = title;
  $("pass-body").textContent = body;
  $("pass-submit").textContent = submitLabel;
  $("pass-2-wrap").hidden = !confirm;
  p2.required = confirm;
  p1.value = "";
  p2.value = "";
  err.textContent = "";
  const opener = document.activeElement;

  return new Promise((resolve) => {
    let busy = false;
    const cleanup = (value) => {
      form.removeEventListener("submit", onSubmit);
      $("pass-cancel").removeEventListener("click", onCancel);
      dialog.removeEventListener("cancel", onCancel);
      p1.value = "";
      p2.value = "";
      if (dialog.open) dialog.close();
      if (opener && opener.focus) opener.focus();
      resolve(value);
    };
    const onCancel = (e) => {
      e.preventDefault();
      if (!busy) cleanup(null);
    };
    const onSubmit = async (e) => {
      e.preventDefault();
      if (busy) return;
      err.textContent = "";
      const pass = p1.value;
      if (confirm) {
        if (pass.length < 8) {
          err.textContent = "Use at least 8 characters. A longer phrase of several words is stronger.";
          return;
        }
        if (pass !== p2.value) {
          err.textContent = "The two passphrases do not match.";
          return;
        }
      } else if (!pass) {
        err.textContent = "Enter your passphrase.";
        return;
      }
      busy = true;
      $("pass-submit").disabled = true;
      $("pass-submit").textContent = "Working...";
      try {
        const result = await work(pass);
        busy = false;
        $("pass-submit").disabled = false;
        cleanup({ result });
      } catch (ex) {
        busy = false;
        $("pass-submit").disabled = false;
        $("pass-submit").textContent = submitLabel;
        err.textContent = ex.message === "WRONG_PASSPHRASE" ? "That passphrase is not correct." : ex.message;
        p1.focus();
      }
    };
    form.addEventListener("submit", onSubmit);
    $("pass-cancel").addEventListener("click", onCancel);
    dialog.addEventListener("cancel", onCancel);
    dialog.showModal();
    p1.focus();
  });
}

/* ---------- accounts ---------- */
function sameAccount(a, b) {
  return a.secret === b.secret && a.issuer === b.issuer && a.label === b.label;
}

async function addAccounts(list) {
  let added = 0;
  let dup = 0;
  for (const acc of list) {
    if (state.accounts.some((x) => sameAccount(x, acc))) {
      dup++;
      continue;
    }
    state.accounts.push(acc);
    added++;
  }
  if (added) {
    try {
      await persist();
    } catch {
      say("The account was added, but it could not be saved on this device.");
    }
    render();
  }
  return { added, dup };
}

function describeAdd({ added, dup }, skipped = 0) {
  const parts = [];
  if (added) parts.push(added === 1 ? "Account added." : added + " accounts added.");
  if (dup) parts.push(dup === 1 ? "1 was already in the list." : dup + " were already in the list.");
  if (skipped) parts.push(skipped === 1 ? "1 counter-based account was skipped." : skipped + " counter-based accounts were skipped.");
  return parts.join(" ");
}

async function handleScannedText(text) {
  const { accounts, skipped } = parseAny(text);
  const res = await addAccounts(accounts);
  const msg = describeAdd(res, skipped);
  closeAddPanel();
  say(msg);
}

/* ---------- rendering ---------- */
function keyFor(acc) {
  let p = state.keys.get(acc.id);
  if (!p) {
    p = importKey(decode(acc.secret), acc.algorithm);
    state.keys.set(acc.id, p);
  }
  return p;
}

let removeArmed = null;

function entryFor(acc) {
  const code = h("button", { class: "code", type: "button" }, "------");
  const left = h("span", {}, "");
  const ruler = h("div", { class: "ruler" });
  ruler.style.setProperty("--n", String(acc.period));
  const removeBtn = h("button", { class: "quiet", type: "button" }, "Remove");
  const entry = h(
    "li",
    { class: "entry" },
    h(
      "div",
      { class: "entry-top" },
      h("span", { class: "issuer" }, acc.issuer || acc.label || "Account"),
      removeBtn,
    ),
    acc.issuer && acc.label ? h("div", { class: "label" }, acc.label) : null,
    code,
    h("div", { class: "meta" }, left, h("span", { class: "mono" }, acc.algorithm.replace("SHA", "SHA-") + " / " + acc.digits + " digits")),
    ruler,
    h("div", { class: "ruler-base" }),
  );
  code.addEventListener("click", async () => {
    const r = state.rendered.get(acc.id);
    if (!r || !r.text) return;
    try {
      await navigator.clipboard.writeText(r.text);
      say("Code copied.");
    } catch {
      say("Copying was blocked. Select the code and copy it by hand.");
    }
  });
  let armTimer = 0;
  removeBtn.addEventListener("click", async () => {
    if (removeArmed !== acc.id) {
      removeArmed = acc.id;
      removeBtn.textContent = "Confirm remove";
      removeBtn.classList.add("danger");
      removeBtn.classList.remove("quiet");
      clearTimeout(armTimer);
      armTimer = setTimeout(() => {
        if (removeArmed === acc.id) removeArmed = null;
        removeBtn.textContent = "Remove";
        removeBtn.classList.remove("danger");
        removeBtn.classList.add("quiet");
      }, 4000);
      return;
    }
    removeArmed = null;
    state.accounts = state.accounts.filter((x) => x.id !== acc.id);
    state.keys.delete(acc.id);
    try {
      await persist();
    } catch {
      say("Removed here, but the saved copy could not be updated.");
    }
    render();
    say("Account removed.");
  });
  return { entry, code, left, ruler, counter: -1, text: "" };
}

function render() {
  const list = $("ledger");
  list.replaceChildren();
  state.rendered.clear();
  for (const acc of state.accounts) {
    const parts = entryFor(acc);
    state.rendered.set(acc.id, parts);
    list.append(parts.entry);
  }
  $("empty").hidden = state.accounts.length > 0 || state.locked;
  $("ledger").hidden = state.accounts.length === 0;
  renderStorage();
  tick();
}

function renderStorage() {
  const saved = !!readEnvelope();
  const summary = $("storage-summary");
  const mode = state.session ? "saved" : saved ? "locked" : "session";
  if (mode === "saved") {
    summary.textContent =
      "Your accounts are saved on this device, encrypted with your passphrase. They will be here the next time you open this page, even without internet.";
  } else if (mode === "locked") {
    summary.textContent = "Saved accounts are locked. Enter your passphrase to unlock them.";
  } else {
    summary.textContent =
      "Your accounts exist only in this tab. Close it and they are gone. Turn on saving to keep them on this device.";
  }
  $("btn-save").hidden = mode !== "session";
  $("btn-lock").hidden = mode !== "saved";
  $("btn-backup").hidden = mode === "locked" || (mode === "session" && state.accounts.length === 0);
  $("btn-forget").hidden = mode === "session";
  $("unlock-panel").hidden = mode !== "locked";
  $("add-toggle").disabled = mode === "locked";
}

function tick() {
  const now = Date.now();
  for (const acc of state.accounts) {
    const r = state.rendered.get(acc.id);
    if (!r) continue;
    const left = secondsLeft(now, acc.period);
    const counter = counterFor(now, acc.period);
    r.left.textContent = "Changes in " + left + " s";
    r.ruler.style.setProperty("--left", String(left / acc.period));
    const warn = left <= 5;
    r.ruler.classList.toggle("warn", warn);
    r.code.classList.toggle("warn", warn);
    if (r.counter !== counter) {
      r.counter = counter;
      keyFor(acc)
        .then((key) => totp(key, now, { period: acc.period, digits: acc.digits }))
        .then((code) => {
          if (r.counter !== counter) return;
          r.text = code;
          r.code.textContent = groupCode(code);
          r.code.setAttribute("aria-label", "Copy code " + code.split("").join(" ") + " for " + (acc.issuer || acc.label || "account"));
        })
        .catch(() => {
          r.code.textContent = "error";
        });
    }
  }
}

/* ---------- add panel ---------- */
const camera = new CameraScanner();
let lastBad = "";

function stopCamera() {
  camera.stop($("video"));
  $("video-box").hidden = true;
  $("camera-start").hidden = false;
  $("camera-stop").hidden = true;
}

function closeAddPanel() {
  stopCamera();
  $("add-panel").hidden = true;
  $("add-toggle").setAttribute("aria-expanded", "false");
  addStatus("");
}

function selectTab(name) {
  for (const t of ["camera", "upload", "type"]) {
    const tab = $("tab-" + t);
    const on = t === name;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    $("pane-" + t).hidden = !on;
  }
  if (name !== "camera") stopCamera();
  addStatus("");
}

async function startCamera() {
  addStatus("");
  $("video-box").hidden = false;
  $("camera-start").hidden = true;
  $("camera-stop").hidden = false;
  try {
    await camera.start($("video"), (text) => {
      try {
        parseAny(text); // throws if this is some other QR code; keep scanning
        handleScannedText(text).catch((e) => addStatus(e.message, true));
        return false;
      } catch (e) {
        if (text !== lastBad) {
          lastBad = text;
          addStatus(e.message, true);
        }
        return true;
      }
    });
    addStatus("Point the camera at the QR code.");
  } catch (e) {
    stopCamera();
    addStatus(cameraErrorMessage(e), true);
  }
}

async function handleImage(file) {
  addStatus("Reading the image...");
  try {
    const text = await decodeImageFile(file);
    await handleScannedText(text);
  } catch (e) {
    addStatus(e.message, true);
  }
}

function bindAddPanel() {
  $("add-toggle").addEventListener("click", () => {
    const open = $("add-panel").hidden;
    if (open) {
      $("add-panel").hidden = false;
      $("add-toggle").setAttribute("aria-expanded", "true");
      selectTab("camera");
      $("tab-camera").focus();
    } else {
      closeAddPanel();
    }
  });
  const names = ["camera", "upload", "type"];
  for (const n of names) {
    $("tab-" + n).addEventListener("click", () => selectTab(n));
    $("tab-" + n).addEventListener("keydown", (e) => {
      const i = names.indexOf(n);
      let j = -1;
      if (e.key === "ArrowRight") j = (i + 1) % names.length;
      if (e.key === "ArrowLeft") j = (i + names.length - 1) % names.length;
      if (j >= 0) {
        e.preventDefault();
        selectTab(names[j]);
        $("tab-" + names[j]).focus();
      }
    });
  }
  $("camera-start").addEventListener("click", startCamera);
  $("camera-stop").addEventListener("click", stopCamera);

  const input = $("image-file");
  $("image-pick").addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    if (input.files[0]) handleImage(input.files[0]);
    input.value = "";
  });
  const dz = $("dropzone");
  for (const ev of ["dragenter", "dragover"]) {
    dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.add("over");
    });
  }
  for (const ev of ["dragleave", "drop"]) {
    dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.remove("over");
    });
  }
  dz.addEventListener("drop", (e) => {
    const f = e.dataTransfer && e.dataTransfer.files[0];
    if (f) handleImage(f);
  });
  // Pasting a screenshot works anywhere on the page while the add panel is open.
  document.addEventListener("paste", (e) => {
    if ($("add-panel").hidden) return;
    const file = [...(e.clipboardData ? e.clipboardData.files : [])].find((f) => f.type.startsWith("image/"));
    if (file) {
      e.preventDefault();
      handleImage(file);
    }
  });

  $("type-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const raw = $("f-secret").value.trim();
    try {
      if (/^otpauth(-migration)?:/i.test(raw)) {
        await handleScannedText(raw);
      } else {
        const acc = makeAccount({
          issuer: $("f-issuer").value,
          label: $("f-label").value,
          secret: raw,
          algorithm: $("f-algo").value,
          digits: $("f-digits").value,
          period: $("f-period").value,
        });
        const res = await addAccounts([acc]);
        closeAddPanel();
        say(describeAdd(res));
      }
      $("type-form").reset();
    } catch (ex) {
      addStatus(ex.message, true);
    }
  });
}

/* ---------- storage controls ---------- */
function download(name, text) {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function backupName() {
  return "tick-backup-" + new Date().toISOString().slice(0, 10) + ".json";
}

function bindStorage() {
  $("btn-save").addEventListener("click", async () => {
    if (!storageAvailable()) {
      say("This browser is blocking saved data (private mode, or a setting). Use a backup file instead.");
      return;
    }
    const out = await askPassphrase({
      title: "Save on this device",
      body: "Choose a passphrase. It encrypts your accounts here. It is never sent anywhere and cannot be recovered, so if you forget it the saved copy is lost. Your backup file is the only other way back.",
      confirm: true,
      submitLabel: "Encrypt and save",
      work: async (pass) => {
        const session = await vault.createSession(pass);
        const envelope = await vault.seal(state.accounts, session);
        localStorage.setItem(STORE_KEY, JSON.stringify(envelope));
        return session;
      },
    });
    if (!out) return;
    state.session = out.result;
    let kept = "";
    try {
      if (navigator.storage && navigator.storage.persist) {
        kept = (await navigator.storage.persist()) ? " Your browser agreed to keep it." : "";
      }
    } catch {
      /* optional */
    }
    render();
    say("Saved on this device, encrypted." + kept);
  });

  $("btn-lock").addEventListener("click", () => {
    state.session = null;
    state.accounts = [];
    state.keys.clear();
    state.locked = true;
    render();
    say("Locked. The codes are cleared from this page.");
  });

  $("unlock-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const env = readEnvelope();
    const pass = $("unlock-pass").value;
    const err = $("unlock-error");
    err.textContent = "";
    if (!env) {
      state.locked = false;
      render();
      return;
    }
    if (!pass) {
      err.textContent = "Enter your passphrase.";
      return;
    }
    $("unlock-submit").disabled = true;
    try {
      const { accounts, session } = await vault.open(env, pass);
      state.accounts = accounts;
      state.session = session;
      state.locked = false;
      $("unlock-pass").value = "";
      render();
      say("Unlocked.");
    } catch (ex) {
      err.textContent = ex.message === "WRONG_PASSPHRASE" ? "That passphrase is not correct." : ex.message;
    } finally {
      $("unlock-submit").disabled = false;
    }
  });

  $("btn-backup").addEventListener("click", async () => {
    if (state.session) {
      download(backupName(), JSON.stringify(await vault.seal(state.accounts, state.session)));
      say("Backup downloaded. Keep it somewhere safe.");
      return;
    }
    const out = await askPassphrase({
      title: "Download a backup",
      body: "Choose a passphrase for the backup file. You will need it to restore the file later. It cannot be recovered.",
      confirm: true,
      submitLabel: "Encrypt and download",
      work: async (pass) => {
        const session = await vault.createSession(pass);
        return JSON.stringify(await vault.seal(state.accounts, session));
      },
    });
    if (out) {
      download(backupName(), out.result);
      say("Backup downloaded. Keep it somewhere safe.");
    }
  });

  $("btn-restore").addEventListener("click", () => $("restore-file").click());
  $("restore-file").addEventListener("change", async () => {
    const file = $("restore-file").files[0];
    $("restore-file").value = "";
    if (!file) return;
    let env;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error("big");
      env = JSON.parse(await file.text());
      vault.validateEnvelope(env);
    } catch (ex) {
      say(ex.message && ex.message !== "big" && !/JSON/.test(ex.message) ? ex.message : "That file is not a Tick backup.");
      return;
    }
    const out = await askPassphrase({
      title: "Restore a backup",
      body: "Enter the passphrase you chose when you made this backup.",
      submitLabel: "Restore",
      work: (pass) => vault.open(env, pass),
    });
    if (!out) return;
    const res = await addAccounts(out.result.accounts);
    state.locked = false;
    render();
    say(describeAdd(res) || "Nothing new was in that backup.");
  });

  $("btn-forget").addEventListener("click", async () => {
    const btn = $("btn-forget");
    if (btn.dataset.armed !== "1") {
      btn.dataset.armed = "1";
      btn.textContent = "Confirm: delete saved data";
      setTimeout(() => {
        btn.dataset.armed = "";
        btn.textContent = "Delete saved data";
      }, 4000);
      return;
    }
    btn.dataset.armed = "";
    btn.textContent = "Delete saved data";
    try {
      localStorage.removeItem(STORE_KEY);
    } catch {
      /* ignore */
    }
    const wasLocked = state.locked;
    state.session = null;
    state.locked = false;
    if (wasLocked) state.accounts = [];
    render();
    say(
      wasLocked
        ? "Saved data deleted."
        : "Saved data deleted. The accounts stay in this tab until you close it.",
    );
  });
}

/* ---------- start ---------- */
function start() {
  if (!window.crypto || !crypto.subtle) {
    $("unsupported").hidden = false;
    $("main-app").hidden = true;
    return;
  }
  bindAddPanel();
  bindStorage();
  state.locked = !!readEnvelope();
  render();
  setInterval(tick, 500);
}
start();
