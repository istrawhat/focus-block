// Content script: hides posts that contain a blocked word.
(() => {
  const POSTS = {
    "facebook.com": '[role="feed"] > div, [aria-posinset], [data-pagelet^="FeedUnit"], [role="article"]',
    "instagram.com": 'article, a[href*="/p/"], a[href*="/reel/"]',
    "youtube.com":
      "ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, " +
      "ytd-playlist-renderer, ytd-channel-renderer, ytd-reel-item-renderer, ytd-comment-thread-renderer, " +
      "yt-lockup-view-model, ytm-shorts-lockup-view-model, ytm-rich-item-renderer, ytm-video-with-context-renderer",
    "reddit.com": 'shreddit-post, article, shreddit-comment, [data-testid="search-post-unit"], .thing.link, .thing.comment',
    "x.com": '[data-testid="cellInnerDiv"]',
    "twitter.com": '[data-testid="cellInnerDiv"]',
  };
  const host = Object.keys(POSTS).find((h) => location.hostname === h || location.hostname.endsWith(`.${h}`));
  const selector = POSTS[host];
  if (!selector) return;

  const HIDDEN = "data-focus-block-hidden";
  const counted = new WeakSet();
  let pattern = null;
  let newlyHidden = 0;

  // "ad" must not hide "read". Bangla words take endings (নির্বাচন, নির্বাচনে), so only their start is fixed.
  function compile(words) {
    if (!words.length) return null;
    const parts = words.map((word) => {
      const text = word.normalize("NFC").replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&").replace(/\s+/g, "\\s+");
      return /\p{Script=Latin}$/u.test(word) ? `${text}(?![\\p{L}\\p{M}])` : text;
    });
    return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${parts.join("|")})`, "iu");
  }

  function textOf(post) {
    const parts = [];
    const walker = document.createTreeWalker(post, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (!/^(SCRIPT|STYLE)$/.test(walker.currentNode.parentNode.nodeName)) parts.push(walker.currentNode.data);
    }
    for (const img of post.querySelectorAll("img[alt]")) parts.push(img.alt);
    return parts.join(" ").normalize("NFC");
  }

  function check(post) {
    const hide = Boolean(pattern) && pattern.test(textOf(post));
    if (hide === post.hasAttribute(HIDDEN)) return;
    post.toggleAttribute(HIDDEN, hide);
    // A post inside a hidden post isn't a second one.
    if (hide && !counted.has(post) && !post.parentElement?.closest(`[${HIDDEN}]`)) {
      counted.add(post);
      newlyHidden++;
    }
  }
  const checkAll = () => document.querySelectorAll(selector).forEach(check);

  // Runs before the browser paints, so matching posts never flash up.
  new MutationObserver((mutations) => {
    if (!pattern) return;
    const posts = new Set();
    for (const { target, addedNodes } of mutations) {
      const el = target.nodeType === 1 ? target : target.parentElement;
      for (let post = el?.closest(selector); post; post = post.parentElement?.closest(selector)) posts.add(post);
      for (const node of addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches(selector)) posts.add(node);
        node.querySelectorAll(selector).forEach((post) => posts.add(post));
      }
    }
    posts.forEach(check);
  }).observe(document, { childList: true, subtree: true, characterData: true });

  const load = async () => {
    const { on, words } = await chrome.storage.local.get({ on: true, words: [] });
    pattern = on ? compile(words) : null;
    checkAll();
  };
  chrome.storage.onChanged.addListener((changes) => (changes.words || changes.on) && load());
  load();

  function report() {
    if (!chrome.runtime?.id) return clearInterval(timer); // extension was reloaded
    if (!newlyHidden) return;
    chrome.runtime.sendMessage({ type: "hidden", count: newlyHidden }).catch(() => {});
    newlyHidden = 0;
  }
  const timer = setInterval(report, 2000);
  addEventListener("pagehide", report);
})();
