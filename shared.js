// State and rules shared by the background worker, the popup and the blocked page.
export const DEFAULTS = {
  on: true, // master switch for site blocking and the word filter
  sites: [],
  allowed: [], // exceptions, e.g. business.facebook.com while facebook.com is blocked
  words: [], // posts containing these are hidden on social sites
  mode: "always", // "always" | "schedule" | "off"
  schedule: { days: [0, 1, 2, 3, 4], start: "09:00", end: "17:00" }, // 0 = Sunday
  locked: [], // sites that need the password, whatever the switch or mode says
  password: null, // { salt, hash }
  tries: { count: 0, until: 0 }, // wrong passwords in a row, and when the next try is allowed
  unlockMinutes: 15, // 0 = until Chrome closes
  focusStart: 0,
  focusUntil: 0, // ms timestamp; blocks regardless of mode until then
  task: "",
  passes: {}, // site -> ms timestamp its break ends
  breaks: { date: "", used: 0 },
  stats: {}, // "2026-12-24" -> { focus: minutes, blocked: { site: visits }, hidden: posts }
};
export const BREAKS_PER_DAY = 3;
export const BREAK_MINUTES = 5;

// Unlocks (site -> ms timestamp) live in session storage, so closing Chrome locks everything again.
export async function getState() {
  const [state, { unlocked }] = await Promise.all([
    chrome.storage.local.get(DEFAULTS),
    chrome.storage.session.get({ unlocked: {} }),
  ]);
  return { ...state, unlocked };
}
export const setState = (patch) => chrome.storage.local.set(patch);

// "https://www.YouTube.com/watch?v=1" -> "youtube.com"; null if it isn't a website.
export function toDomain(input) {
  const text = input.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    if (!/^https?:$/.test(url.protocol)) return null;
    const host = url.hostname.replace(/^www\./, "").replace(/\.$/, "");
    return /^[a-z\d-]+(\.[a-z\d-]+)+$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

// The entry in the list that covers this domain (subdomains included), if any.
export const covering = (host, list) => list.find((s) => host === s || host.endsWith(`.${s}`));

export const inFocus = (state, now = Date.now()) => state.focusUntil > now;

export function inSchedule({ days, start, end }, date = new Date()) {
  const time = date.toTimeString().slice(0, 5);
  const today = date.getDay();
  if (start < end) return days.includes(today) && time >= start && time < end;
  // Runs past midnight: the late part belongs to the day it started on.
  return (days.includes(today) && time >= start) || (days.includes((today + 6) % 7) && time < end);
}

export function isBlocking(state) {
  if (inFocus(state)) return true;
  if (!state.on) return false;
  if (state.mode === "schedule") return inSchedule(state.schedule);
  return state.mode === "always";
}

export const onBreak = (state, site) => !inFocus(state) && (state.passes[site] || 0) > Date.now();

// The sites blocked at this moment.
export const activeSites = (state) => (isBlocking(state) ? state.sites.filter((s) => !onBreak(state, s)) : []);

export const UNTIL_CLOSED = Number.MAX_SAFE_INTEGER;
export const isUnlocked = (state, site) => (state.unlocked[site] || 0) > Date.now();
export const lockedSites = (state) => state.locked.filter((s) => !isUnlocked(state, s));

export async function hashPassword(password, salt = crypto.randomUUID()) {
  const encode = (text) => new TextEncoder().encode(text);
  const key = await crypto.subtle.importKey("raw", encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: encode(salt), iterations: 300_000 }, key, 256);
  return { salt, hash: Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, "0")).join("") };
}

export const dayKey = (date = new Date()) => date.toLocaleDateString("en-CA");
export const daysAgo = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d;
};
export const breaksLeft = ({ breaks }) => BREAKS_PER_DAY - (breaks.date === dayKey() ? breaks.used : 0);

export function streak(stats) {
  const focused = (n) => stats[dayKey(daysAgo(n))]?.focus > 0;
  let n = focused(0) ? 0 : 1; // today still has time
  let count = 0;
  while (focused(n++)) count++;
  return count;
}

export function formatLeft(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const pad = (n) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const rest = `${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  return h ? `${h}:${rest}` : rest;
}

const clock = (date) => date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const formatTime = (time) => clock(typeof time === "string" ? new Date(`2000-01-01T${time}`) : new Date(time));

export function formatMinutes(min) {
  const h = Math.floor(min / 60);
  return [h && `${h}h`, (min % 60 || !h) && `${min % 60}m`].filter(Boolean).join(" ");
}
