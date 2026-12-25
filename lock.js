import { getState, toDomain, covering, lockedSites } from "./shared.js";

const $ = (id) => document.getElementById(id);
const site = toDomain(new URLSearchParams(location.search).get("site") || "");
const wanted = location.hash.slice(1);
const target = site && covering(toDomain(wanted) || "", [site]) ? wanted : `https://${site}`;
let waitUntil = 0;

document.title = $("title").textContent = `${site || "This site"} is locked`;

async function render() {
  const { unlockMinutes } = await getState();
  $("why").textContent = unlockMinutes
    ? `Enter your password to open it for ${unlockMinutes === 60 ? "1 hour" : `${unlockMinutes} minutes`}.`
    : "Enter your password to open it until Chrome closes.";
}

function showWait() {
  const left = Math.ceil((waitUntil - Date.now()) / 1000);
  $("open").disabled = left > 0;
  if (left > 0) $("error").textContent = `Too many wrong tries. Try again in ${left}s.`;
  else if (waitUntil) {
    waitUntil = 0;
    $("error").textContent = "";
  }
}

$("unlock").onsubmit = async (e) => {
  e.preventDefault();
  if ($("open").disabled || !$("password").value) return;
  $("open").disabled = true;
  const result = await chrome.runtime.sendMessage({ type: "unlock", site, password: $("password").value });
  if (result?.ok) return location.replace(target);
  $("open").disabled = false;
  $("error").textContent = "Wrong password.";
  $("password").select();
  if (result?.wait) waitUntil = Date.now() + result.wait;
  showWait();
};

// The site may have been opened from another tab, or taken off the lock list.
async function leaveIfOpen() {
  if (!site || lockedSites(await getState()).includes(site)) return;
  // The rules must be lifted first, or the tab would bounce straight back here.
  if (await chrome.runtime.sendMessage({ type: "refresh" })) location.replace(target);
}

render();
leaveIfOpen();
setInterval(showWait, 1000);
chrome.storage.onChanged.addListener((changes) => {
  render();
  if (changes.locked || changes.unlocked) leaveIfOpen();
});
