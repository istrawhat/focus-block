import {
  getState, toDomain, covering, activeSites, inFocus, breaksLeft, dayKey,
  formatLeft, formatTime, BREAK_MINUTES,
} from "./shared.js";
import { createDial, DIAL_MINUTES } from "./dial.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const site = toDomain(params.get("site") || "");
const wanted = location.hash.slice(1);
const target = site && covering(toDomain(wanted) || "", [site]) ? wanted : `https://${site}`;
const drawDial = createDial($("dial"));
const WAIT = 10; // seconds to reconsider before a break starts
let waitUntil = 0;

function minutesUntil(time) {
  const now = new Date();
  const [h, m] = time.split(":");
  return (h * 60 + +m - now.getHours() * 60 - now.getMinutes() + 1440) % 1440 || 1440;
}

async function render() {
  const state = await getState();
  const blocked = Boolean(site) && activeSites(state).includes(site);
  const focus = inFocus(state);
  const name = site || "This site";
  const visits = state.stats[dayKey()]?.blocked[site] || 0;
  const breaks = breaksLeft(state);

  document.title = `${name} is ${blocked ? "blocked" : "open"}`;
  $("title").textContent = blocked && focus && state.task ? `Back to: ${state.task}` : document.title;
  $("why").textContent = !blocked ? "Blocking isn't on for this site right now."
    : focus ? `${formatLeft(state.focusUntil - Date.now())} left in your focus session.`
    : state.mode === "schedule" ? `It opens again at ${formatTime(state.schedule.end)}.`
    : "It's on your block list all day.";
  $("count").hidden = !blocked || !visits;
  $("count").textContent = visits === 1 ? `First time you've tried ${name} today.` : `You've tried ${name} ${visits} times today.`;

  drawDial(!blocked ? 0
    : focus ? (state.focusUntil - Date.now()) / 60_000
    : state.mode === "schedule" ? minutesUntil(state.schedule.end) : DIAL_MINUTES);

  $("visit").hidden = blocked || !site;
  $("visit").href = target;
  $("visit").textContent = `Go to ${name}`;

  const canBreak = blocked && !focus;
  if (!canBreak) waitUntil = 0;
  const wait = Math.ceil((waitUntil - Date.now()) / 1000);
  $("break").hidden = $("left").hidden = !canBreak;
  $("break").disabled = !breaks;
  $("break").textContent = waitUntil ? `Opens in ${Math.max(wait, 0)}s. Never mind` : `Take a ${BREAK_MINUTES}-minute break`;
  $("left").textContent = `${breaks} ${breaks === 1 ? "break" : "breaks"} left today`;

  if (waitUntil && wait <= 0) {
    waitUntil = 0;
    if (await chrome.runtime.sendMessage({ type: "break", site })) location.replace(target);
  }
}

$("break").onclick = () => {
  waitUntil = waitUntil ? 0 : Date.now() + WAIT * 1000;
  render();
};

// Goes back to the page the tab wanted, if the site is open again.
async function leaveIfOpen() {
  if (!site || activeSites(await getState()).includes(site)) return false;
  // The block rules must be lifted first, or the tab would bounce straight back here.
  if (!(await chrome.runtime.sendMessage({ type: "refresh" }))) return false;
  location.replace(target);
  return true;
}

// Count real attempts only: not reloads, and not tabs that were open when blocking began.
const [nav] = performance.getEntriesByType("navigation");
if (site && !params.has("open") && nav?.type === "navigate" && activeSites(await getState()).includes(site)) {
  chrome.runtime.sendMessage({ type: "visit", site });
}
render();
setInterval(render, 1000);
leaveIfOpen(); // e.g. a refresh after blocking was turned off
chrome.storage.onChanged.addListener((changes) => {
  render();
  // When a focus session runs out, offer the link instead of pulling the site back up.
  if (!changes.focusUntil && !changes.stats) leaveIfOpen();
});
