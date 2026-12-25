import {
  getState, setState, toDomain, covering, inFocus, isBlocking, onBreak, streak,
  isUnlocked, hashPassword, UNTIL_CLOSED, dayKey, daysAgo, formatLeft, formatTime, formatMinutes,
} from "./shared.js";
import { createDial, DIAL_MINUTES } from "./dial.js";

const $ = (id) => document.getElementById(id);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const PACKS = {
  Social: ["facebook.com", "instagram.com", "tiktok.com", "x.com", "reddit.com", "threads.com"],
  Video: ["youtube.com", "netflix.com", "twitch.tv", "primevideo.com"],
  Shopping: ["daraz.com.bd", "amazon.com", "aliexpress.com", "ebay.com"],
  Games: ["chess.com", "roblox.com", "poki.com", "crazygames.com"],
};
let state;
let currentSite = null;
let minutes = 25;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

$("power").onchange = async (e) => {
  const on = e.target.checked;
  if (on || !inFocus(await getState())) setState({ on });
};

/* Tabs */
const tabs = [...$("tabs").children];
function showTab(tab, focus) {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute("aria-selected", on);
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute("aria-controls")).hidden = !on;
  }
  if (focus) tab.focus();
}
for (const tab of tabs) tab.onclick = () => showTab(tab);
$("tabs").onkeydown = (e) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (step) showTab(tabs[(tabs.indexOf(e.target) + step + tabs.length) % tabs.length], true);
};

/* Focus */
const dial = $("dial");
const drawDial = createDial(dial);

function setMinutes(value) {
  minutes = Math.min(Math.max(value, 5), DIAL_MINUTES);
  renderFocus();
}
dial.onpointerdown = (e) => {
  if (inFocus(state)) return;
  dial.setPointerCapture(e.pointerId);
  turn(e);
};
dial.onpointermove = (e) => dial.hasPointerCapture(e.pointerId) && turn(e);
function turn(e) {
  const box = dial.getBoundingClientRect();
  const angle = Math.atan2(e.clientX - box.x - box.width / 2, box.y + box.height / 2 - e.clientY);
  let m = Math.round((((angle / (2 * Math.PI)) + 1) % 1) * DIAL_MINUTES / 5) * 5;
  // Stop at the top instead of jumping between 5 minutes and 2 hours mid-drag.
  if (e.type === "pointermove" && Math.abs(m - minutes) > DIAL_MINUTES / 2) m = minutes > DIAL_MINUTES / 2 ? DIAL_MINUTES : 5;
  setMinutes(m || (e.type === "pointerdown" ? DIAL_MINUTES : 5));
}
dial.onkeydown = (e) => {
  const step = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key];
  if (!step || inFocus(state)) return;
  e.preventDefault();
  setMinutes(minutes + step);
};
$("presets").append(...[25, 50, 90, 120].map((m) =>
  el("button", { textContent: formatMinutes(m), value: m, onclick: () => setMinutes(m) })));
$("start").onclick = () => {
  if (!state.sites.length) return showTab($("tab-sites"), true);
  const now = Date.now();
  setState({ on: true, focusStart: now, focusUntil: now + minutes * 60_000, task: $("task").value.trim() });
};

function renderFocus() {
  const running = inFocus(state);
  const left = state.focusUntil - Date.now();
  const shown = running ? left / 60_000 : minutes;
  $("focus").classList.toggle("running", running);
  $("setup").hidden = running;
  $("running").hidden = !running;
  drawDial(shown);
  dial.setAttribute("aria-valuenow", Math.ceil(shown));
  dial.setAttribute("aria-valuetext", formatMinutes(Math.ceil(shown)));
  dial.setAttribute("aria-disabled", running);
  $("time").textContent = running ? formatLeft(left) : formatMinutes(minutes);
  for (const b of $("presets").children) b.setAttribute("aria-pressed", +b.value === minutes);
  const ready = state.sites.length > 0;
  $("start").textContent = ready ? `Start ${formatMinutes(minutes)} focus` : "Choose sites to block";
  $("start-note").textContent = ready ? "You can't stop a session early." : "Your block list is empty.";
  $("running-task").textContent = state.task || "Stay with it";
  $("ends").textContent = running ? `Ends at ${formatTime(state.focusUntil)}. ${plural(state.sites.length, "site")} blocked.` : "";
}

function renderStatus() {
  const count = state.sites.length;
  const on = count && isBlocking(state);
  const focus = inFocus(state);
  $("power").checked = focus || state.on;
  $("power").disabled = focus;
  $("power").title = focus ? "Locked until your focus session ends" : state.on ? "Turn off" : "Turn on";
  $("status").textContent = focus ? "Focus session on" : !state.on ? "Focus Block is off" : on ? `Blocking ${plural(count, "site")}` : count ? "Not blocking right now" : "Nothing blocked yet";
  $("detail").textContent = focus ? "Locked until the timer ends"
    : !state.on ? (state.locked.length ? "Locked sites still need the password" : "No sites blocked, no posts hidden")
    : !count ? "Add the sites that distract you"
    : state.mode === "off" ? "Blocks only in focus sessions"
    : state.mode === "schedule" ? (on ? `Until ${formatTime(state.schedule.end)}` : "Outside your scheduled hours")
    : "All day, every day";
}

/* Sites */
async function save(list, input) {
  const site = toDomain(input);
  $("error").hidden = Boolean(site);
  if (!site) {
    $("error").textContent = "Enter a website address, like youtube.com";
    return false;
  }
  await addTo(list, [site]);
  return true;
}
async function addTo(list, added) {
  const fresh = await getState();
  if (list === "allowed" && inFocus(fresh)) return;
  const other = list === "sites" ? "allowed" : "sites";
  let next = fresh[list];
  for (const site of added) {
    // A parent domain already covers its subdomains.
    if (!covering(site, next)) next = [site, ...next.filter((s) => !s.endsWith(`.${site}`))];
  }
  const patch = { [list]: next };
  // During focus the allow list stays as it is, so blocking can only get stricter.
  if (fresh[other].some((s) => added.includes(s))) patch[other] = fresh[other].filter((s) => !added.includes(s));
  await setState(patch);
}
async function removeFrom(list, removed) {
  const fresh = await getState();
  if (list === "sites" && inFocus(fresh)) return;
  await setState({ [list]: fresh[list].filter((s) => !removed.includes(s)) });
}

$("add").onsubmit = async (e) => {
  e.preventDefault();
  if (await save(e.submitter?.value || "sites", $("site").value)) $("site").value = "";
};
$("current").onclick = () => save("sites", currentSite);
const hasPack = (sites) => sites.every((s) => covering(s, state.sites));
$("packs").append(...Object.entries(PACKS).map(([name, sites]) => el("button", {
  textContent: name,
  title: sites.join(", "),
  onclick: () => (hasPack(sites) ? removeFrom("sites", sites) : addTo("sites", sites)),
})));

const favicon = (site) => el("img", {
  alt: "",
  src: chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(`https://${site}`)}&size=32`),
});

function siteRow(list, site) {
  const visits = state.stats[dayKey()]?.blocked[site];
  const meta = list === "allowed" ? ""
    : onBreak(state, site) && isBlocking(state) ? `On a break until ${formatTime(state.passes[site])}`
    : visits ? `${visits}× today` : "";
  const row = el("li", {}, favicon(site), el("span", { className: "name", textContent: site, title: site }),
    el("span", { className: "meta", textContent: meta }));
  if (list === "allowed" || !inFocus(state)) {
    const remove = el("button", { textContent: "×", title: "Remove", onclick: () => removeFrom(list, [site]) });
    remove.setAttribute("aria-label", `Remove ${site}`);
    row.append(remove);
  }
  return row;
}

function renderSites() {
  const focus = inFocus(state);
  $("allow").disabled = focus;
  $("allow").title = "Keep this address open, even if the main site is blocked";
  $("current").hidden = !currentSite || Boolean(covering(currentSite, [...state.sites, ...state.allowed]));
  $("current").textContent = `Block this site (${currentSite})`;
  [...$("packs").children].forEach((b, i) => {
    const on = hasPack(Object.values(PACKS)[i]);
    b.setAttribute("aria-pressed", on);
    b.disabled = on && focus;
  });
  $("blocked-title").hidden = !state.sites.length;
  $("blocked-title").textContent = `Blocked (${state.sites.length})`;
  $("blocked-list").replaceChildren(...state.sites.map((s) => siteRow("sites", s)));
  $("allowed-title").hidden = !state.allowed.length;
  $("allowed-list").replaceChildren(...state.allowed.map((s) => siteRow("allowed", s)));
}

/* Lock */
let canEditLocks = false; // the password was entered since this popup opened
let lockNote = ""; // result of the last password action

async function lockSite(input) {
  const site = toDomain(input);
  $("lock-error").textContent = site ? "" : "Enter a website address, like reddit.com";
  if (!site) return false;
  lockNote = "";
  const { locked } = await getState();
  if (!covering(site, locked)) await setState({ locked: [site, ...locked.filter((s) => !s.endsWith(`.${site}`))] });
  return true;
}
$("add-lock").onsubmit = async (e) => {
  e.preventDefault();
  if (await lockSite($("lock-site").value)) $("lock-site").value = "";
};
$("lock-current").onclick = () => lockSite(currentSite);
$("relock").onclick = () => chrome.storage.session.set({ unlocked: {} });
$("unlock-minutes").onchange = (e) => canEditLocks && setState({ unlockMinutes: +e.target.value });

$("manage").onsubmit = async (e) => {
  e.preventDefault();
  const result = await chrome.runtime.sendMessage({ type: "password", password: $("manage-password").value });
  $("manage-password").value = "";
  canEditLocks = Boolean(result?.ok);
  lockNote = canEditLocks ? ""
    : result?.wait ? `Too many wrong tries. Try again in ${Math.ceil(result.wait / 1000)}s.` : "Wrong password.";
  renderLock();
};
$("set-password").onsubmit = async (e) => {
  e.preventDefault();
  const password = $("new-password").value;
  const problem = password.length < 4 ? "Use at least 4 characters."
    : password !== $("repeat-password").value ? "The two passwords don't match." : "";
  $("password-error").textContent = problem;
  if (problem || (state.password && !canEditLocks)) return;
  lockNote = state.password ? "Password changed." : "Password saved. Now add a site.";
  await setState({ password: await hashPassword(password) });
  e.target.reset();
  canEditLocks = false;
  await load();
};

function renderLock() {
  const ready = Boolean(state.password);
  $("lock-sites").hidden = !ready;
  $("set-password").hidden = ready && !canEditLocks;
  $("password-title").textContent = ready ? "Change password" : "Set a password to lock sites";
  $("lock-current").hidden = !currentSite || Boolean(covering(currentSite, state.locked));
  $("lock-current").textContent = `Lock this site (${currentSite})`;
  $("lock-list").replaceChildren(...state.locked.map((site) => {
    const until = state.unlocked[site];
    const row = el("li", {}, favicon(site), el("span", { className: "name", textContent: site, title: site }),
      el("span", { className: "meta", textContent: !isUnlocked(state, site) ? "Locked"
        : until === UNTIL_CLOSED ? "Open until Chrome closes" : `Open until ${formatTime(until)}` }));
    if (canEditLocks) {
      const remove = el("button", { textContent: "×", title: "Remove", onclick: () => removeFrom("locked", [site]) });
      remove.setAttribute("aria-label", `Remove the lock on ${site}`);
      row.append(remove);
    }
    return row;
  }));
  $("relock").hidden = !state.locked.some((s) => isUnlocked(state, s));
  $("duration").hidden = $("manage").hidden = !state.locked.length;
  if (canEditLocks) $("manage").hidden = true;
  $("unlock-minutes").value = state.unlockMinutes;
  $("unlock-minutes").disabled = !canEditLocks;
  $("manage-note").textContent = lockNote || (canEditLocks || !state.locked.length) ? lockNote : "Enter the password to remove a lock or change these settings.";
}

/* Words */
$("add-word").onsubmit = async (e) => {
  e.preventDefault();
  const added = $("word").value.split(",").map((w) => w.trim().replace(/\s+/g, " ").toLowerCase()).filter(Boolean);
  const { words } = await getState();
  await setState({ words: [...new Set([...added, ...words])] });
  $("word").value = "";
};
function renderWords() {
  const hidden = state.stats[dayKey()]?.hidden || 0;
  $("words-title").hidden = !state.words.length;
  $("words-title").textContent = hidden ? `${plural(hidden, "post")} hidden today` : "Hidden words";
  $("word-list").replaceChildren(...state.words.map((word) => {
    const row = el("li", {}, el("span", { className: "name", textContent: word, title: word }));
    if (!inFocus(state)) {
      const remove = el("button", { textContent: "×", title: "Remove", onclick: async () => {
        const fresh = await getState();
        if (!inFocus(fresh)) setState({ words: fresh.words.filter((w) => w !== word) });
      } });
      remove.setAttribute("aria-label", `Remove ${word}`);
      row.append(remove);
    }
    return row;
  }));
}

/* When */
$("days").append(...DAYS.map((name, i) =>
  el("label", {}, el("input", { type: "checkbox", value: i }), el("span", { textContent: name }))));
$("rules").onchange = (e) => {
  if (e.target.name === "mode") return setState({ mode: e.target.value });
  const days = [...$("days").querySelectorAll(":checked")].map((b) => +b.value);
  // A cleared time field is empty; keep the last valid value.
  setState({ schedule: { days, start: $("from").value || state.schedule.start, end: $("to").value || state.schedule.end } });
};

function renderWhen() {
  const focus = inFocus(state);
  $("rules").disabled = focus;
  document.querySelector(".locked").hidden = !focus;
  document.querySelector(`[name=mode][value=${state.mode}]`).checked = true;
  $("schedule").hidden = state.mode !== "schedule";
  for (const box of $("days").querySelectorAll("input")) box.checked = state.schedule.days.includes(+box.value);
  $("from").value = state.schedule.start;
  $("to").value = state.schedule.end;
}

/* Stats */
function renderStats() {
  const week = [6, 5, 4, 3, 2, 1, 0].map((n) => {
    const date = daysAgo(n);
    return { name: DAYS[date.getDay()], focus: 0, blocked: {}, ...state.stats[dayKey(date)] };
  });
  const today = week[6];
  const visits = Object.values(today.blocked).reduce((a, b) => a + b, 0);
  $("totals").replaceChildren(...[
    ["Focused today", formatMinutes(today.focus)],
    ["Visits blocked today", visits],
    ["Focus streak", plural(streak(state.stats), "day")],
  ].map(([dt, dd]) => el("div", {}, el("dt", { textContent: dt }), el("dd", { textContent: dd }))));

  $("week").replaceChildren(...week.map((day) => {
    const disc = el("i");
    disc.style.setProperty("--fill", `${Math.min(day.focus / DIAL_MINUTES, 1) * 100}%`);
    return el("div", {}, disc, el("b", { textContent: formatMinutes(day.focus) }), day.name);
  }));

  const totals = {};
  for (const { blocked } of week) for (const [s, n] of Object.entries(blocked)) totals[s] = (totals[s] || 0) + n;
  const top = Object.entries(totals).sort((a, b) => b[1] - a[1]).slice(0, 4);
  $("tempting").replaceChildren(...(top.length
    ? top.map(([site, n]) => el("li", {}, favicon(site), el("span", { className: "name", textContent: site }),
      el("span", { className: "meta", textContent: plural(n, "visit") })))
    : [el("li", { className: "note", textContent: "No blocked visits yet." })]));
}

function render() {
  renderStatus();
  renderFocus();
  renderSites();
  renderLock();
  renderWords();
  renderWhen();
  renderStats();
}
async function load() {
  state = await getState();
  render();
}
chrome.storage.onChanged.addListener(load);

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
currentSite = toDomain(tab?.url || "");
await load();
showTab(state.sites.length ? tabs[0] : tabs[1]);

let wasFocus = inFocus(state);
setInterval(() => {
  const focus = inFocus(state);
  if (focus !== wasFocus) render();
  else {
    renderStatus();
    if (focus) renderFocus();
  }
  wasFocus = focus;
}, 1000);
