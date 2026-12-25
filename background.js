import {
  getState, setState, toDomain, covering, inFocus, isBlocking, activeSites,
  lockedSites, hashPassword, UNTIL_CLOSED, breaksLeft, dayKey, formatMinutes, BREAKS_PER_DAY, BREAK_MINUTES,
} from "./shared.js";

const incognito = chrome.extension.inIncognitoContext;
// The address the tab wanted goes after the #, so the page can return there once unblocked.
const blockedUrl = (site, url, extra = "") =>
  chrome.runtime.getURL(`/blocked.html?site=${encodeURIComponent(site)}${extra}#${url}`);
const lockUrl = (site, url) => chrome.runtime.getURL(`/lock.html?site=${encodeURIComponent(site)}#${url}`);
const redirectRule = (site, url, extra) => ({
  action: { type: "redirect", redirect: { regexSubstitution: url } },
  condition: { regexFilter: "^https?://.*", requestDomains: [site], resourceTypes: ["main_frame"], ...extra },
});
const icons = (suffix) => ({ 16: `/icons/16${suffix}.png`, 32: `/icons/32${suffix}.png` });

async function apply() {
  await finishFocus();
  const state = await getState();
  const active = activeSites(state);

  // Redirect before the page loads.
  const old = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: old.map((r) => r.id),
    addRules: [
      ...active.map((site) => ({
        ...redirectRule(site, blockedUrl(site, "\\0"), state.allowed.length && { excludedRequestDomains: state.allowed }),
        priority: 2, // a site that is both blocked and locked shows as blocked
      })),
      ...lockedSites(state).map((site) => redirectRule(site, lockUrl(site, "\\0"))),
    ].map((rule, i) => ({ ...rule, id: i + 1 })),
  });

  // Tabs that were already open when blocking began.
  for (const tab of await chrome.tabs.query({})) blockTab(tab.id, tab.url, state, "&open=1");

  const now = Date.now();
  const focus = inFocus(state);
  chrome.action.setIcon({ path: icons(isBlocking(state) ? "" : "-off") });
  chrome.action.setBadgeBackgroundColor({ color: "#131c31" });
  chrome.action.setBadgeTextColor({ color: "#ffffff" });
  chrome.action.setBadgeText({ text: focus ? `${Math.ceil((state.focusUntil - now) / 60_000)}m` : "" });

  const next = Math.min(...[state.focusUntil, ...Object.values(state.passes), ...Object.values(state.unlocked)]
    .filter((t) => t > now && t < UNTIL_CLOSED));
  if (Number.isFinite(next)) await chrome.alarms.create("next", { when: next + 200 });
}

function blockTab(tabId, url, state, extra) {
  const host = toDomain(url || "");
  if (!host) return;
  const blocked = !covering(host, state.allowed) && covering(host, activeSites(state));
  const locked = covering(host, lockedSites(state));
  const to = blocked ? blockedUrl(blocked, url, extra) : locked && lockUrl(locked, url);
  if (to) chrome.tabs.update(tabId, { url: to }).catch(() => {});
}

async function addStats(date, change) {
  const { stats } = await getState();
  const day = (stats[date] ??= { focus: 0, blocked: {} });
  change(day);
  for (const old of Object.keys(stats).sort().slice(0, -120)) delete stats[old];
  await setState({ stats });
}

// Credits a session once its time is up.
async function finishFocus() {
  const { focusStart, focusUntil, task } = await getState();
  if (incognito || !focusStart || focusUntil > Date.now()) return;
  const minutes = Math.round((focusUntil - focusStart) / 60_000);
  await setState({ focusStart: 0, focusUntil: 0, task: "" });
  await addStats(dayKey(new Date(focusStart)), (day) => (day.focus += minutes));
  if (Date.now() - focusUntil < 5 * 60_000) {
    chrome.notifications.create({
      type: "basic",
      iconUrl: "/icons/128.png",
      title: "Focus session complete",
      message: `${formatMinutes(minutes)} done${task ? `: ${task}` : ""}. Take a short break.`,
    });
  }
}

async function takeBreak(site) {
  const state = await getState();
  const left = breaksLeft(state);
  if (inFocus(state) || left < 1) return false;
  await setState({
    passes: { ...state.passes, [site]: Date.now() + BREAK_MINUTES * 60_000 },
    breaks: { date: dayKey(), used: BREAKS_PER_DAY - left + 1 },
  });
  await apply();
  return true;
}

async function checkPassword(attempt) {
  const { password, tries } = await getState();
  const wait = tries.until - Date.now();
  if (wait > 0) return { ok: false, wait };
  const ok = Boolean(password) && (await hashPassword(attempt, password.salt)).hash === password.hash;
  const count = ok ? 0 : tries.count + 1;
  const pause = count >= 5 ? 30_000 : 0;
  await setState({ tries: { count, until: pause && Date.now() + pause } });
  return { ok, wait: pause };
}

async function unlock(site, attempt) {
  const result = await checkPassword(attempt);
  if (result.ok) {
    const { unlocked, unlockMinutes } = await getState();
    const until = unlockMinutes ? Date.now() + unlockMinutes * 60_000 : UNTIL_CLOSED;
    await chrome.storage.session.set({ unlocked: { ...unlocked, [site]: until } });
    await apply();
  }
  return result;
}

// One at a time, so overlapping triggers can't clash over rules or stats.
let queue = Promise.resolve();
const enqueue = (job) => (queue = queue.then(job).catch(console.error));
const refresh = () => enqueue(apply);

async function start() {
  // Catches schedule boundaries and updates the badge.
  await chrome.alarms.create("tick", { periodInMinutes: 1 });
  refresh();
}

chrome.runtime.onInstalled.addListener(start);
chrome.runtime.onStartup.addListener(start);
chrome.alarms.onAlarm.addListener(refresh);
chrome.storage.onChanged.addListener((changes) => {
  if (Object.keys(changes).some((key) => key !== "stats")) refresh();
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type === "break") {
    enqueue(() => takeBreak(message.site)).then(reply);
    return true;
  }
  if (message.type === "unlock") {
    enqueue(() => unlock(message.site, message.password)).then(reply);
    return true;
  }
  if (message.type === "password") {
    enqueue(() => checkPassword(message.password)).then(reply);
    return true;
  }
  if (message.type === "refresh") {
    enqueue(() => apply().then(() => true)).then(reply);
    return true;
  }
  if (message.type === "hidden" && !incognito) {
    enqueue(() => addStats(dayKey(), (day) => (day.hidden = (day.hidden || 0) + message.count)));
  }
  if (message.type === "visit" && !incognito) {
    enqueue(() => addStats(dayKey(), ({ blocked }) => (blocked[message.site] = (blocked[message.site] || 0) + 1)));
  }
});

// Fallback for navigations the network rules never see (e.g. pages served from a site's own cache).
chrome.tabs.onUpdated.addListener(async (tabId, change) => {
  if (change.url) blockTab(tabId, change.url, await getState(), "");
});
