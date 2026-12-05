/* BENEDICT Profile — premium rebuild.
   Uses the existing BENEDICT APIs only:
   GET  /api/users/:id                 profile, followers, following, posts
   PUT  /api/users/:id/follow|unfollow  follow state
   PUT  /api/users/:id/block|unblock    block state
   GET  /api/users/:id/block-status
   PUT  /api/users/:id/remove-follower
   GET  /api/friends/status/:id, POST /api/friends/request,
   PUT  /api/friends/accept/:id, PUT /api/friends/reject/:id
   POST /api/profile/upload, POST /api/profile/cover-upload,
   PATCH /api/profile/cover-position
   PUT  /api/posts/:id/react, PUT /api/posts/:id/remove-reaction
   GET|POST /api/comments/:postId
   GET  /api/reels/user/:id, POST /api/reports */

"use strict";

/* ---------- helpers ---------- */

function getToken() {
  return localStorage.getItem("token");
}

function authHeaders(extra) {
  return Object.assign({ "Authorization": "Bearer " + getToken() }, extra || {});
}

function logoutProfile() {
  localStorage.removeItem("token");
  window.location.href = "/";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function getSafeProfileUrl(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw, window.location.origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.href;
  } catch {
    return "";
  }
}

function formatCount(n) {
  const v = Number(n) || 0;
  if (v >= 1e6) return (v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
  if (v >= 1e4) return (v / 1e3).toFixed(v >= 1e5 ? 0 : 1).replace(/\.0$/, "") + "K";
  return v.toLocaleString();
}

function timeAgo(dateValue) {
  const t = new Date(dateValue).getTime();
  if (!t) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "Just now";
  if (s < 3600) return Math.floor(s / 60) + "m";
  if (s < 86400) return Math.floor(s / 3600) + "h";
  if (s < 604800) return Math.floor(s / 86400) + "d";
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

async function readJson(response) {
  try { return await response.json(); } catch { return {}; }
}

function fetchWithTimeout(url, options, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms || 15000);
  return fetch(url, Object.assign({}, options, { signal: controller.signal }))
    .finally(() => clearTimeout(timer));
}

let toastTimer = null;
function showToast(message) {
  const el = document.getElementById("profileToast");
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

function decodeTokenPayload(token) {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(part + "===".slice((part.length + 3) % 4)));
  } catch {
    return null;
  }
}

/* ---------- state ---------- */

const profileState = {
  viewerId: "",
  userId: "",
  user: null,
  posts: [],
  isOwn: false,
  isPrivate: false,
  isFollowing: false,
  blockedByMe: false,
  blockedByThem: false,
  reelsLoaded: false
};

// Kept for the photo viewer and older shared scripts.
let activeProfileUserId = "";
let profileViewerUserId = "";
let activeProfileConnectionsTab = "followers";
let profileConnectionsSearch = "";
let activeProfileConnections = { followers: [], following: [] };
let viewerAvatarUrl = null;
let viewerCoverUrl = null;

/* ---------- navigation ---------- */

function profileGoBack() {
  if (history.length > 1 && document.referrer.startsWith(location.origin)) history.back();
  else window.location.href = "/";
}

function openProfileChat() {
  if (!profileState.userId) return;
  window.location.href = "/chat.html?user=" + encodeURIComponent(profileState.userId);
}

/* ---------- sheets ---------- */

function openProfileSheet(name) {
  document.querySelectorAll(".pf-sheet[data-sheet]").forEach(sheet => {
    sheet.hidden = sheet.dataset.sheet !== name;
  });
  document.getElementById("profileSheetBackdrop").hidden = false;
  document.body.classList.add("pf-sheet-open");
  closeCoverMenu();
}

function closeProfileSheets() {
  document.querySelectorAll(".pf-sheet[data-sheet]").forEach(sheet => { sheet.hidden = true; });
  document.getElementById("profileSheetBackdrop").hidden = true;
  document.body.classList.remove("pf-sheet-open");
}

/* ---------- cover ---------- */

let coverPosX = 50;
let coverPosY = 50;
let savedCoverPosX = 50;
let savedCoverPosY = 50;
let coverDragActive = false;
let coverDragStart = null;
let coverDragListenersReady = false;

function closeCoverMenu() {
  const menu = document.getElementById("coverMenu");
  const btn = document.getElementById("coverMenuButton");
  if (menu) menu.hidden = true;
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function openCoverPicker() {
  closeCoverMenu();
  document.getElementById("coverPhoto").click();
}

function applyCoverPosition() {
  const img = document.getElementById("profileCoverImage");
  if (img) img.style.objectPosition = coverPosX + "% " + coverPosY + "%";
}

function setCoverPhoto(path, posX, posY) {
  const img = document.getElementById("profileCoverImage");
  const cover = document.getElementById("profileCover");
  const safePath = getSafeProfileUrl(path);
  viewerCoverUrl = safePath || null;

  coverPosX = Math.max(0, Math.min(100, Number(posX ?? 50)));
  coverPosY = Math.max(0, Math.min(100, Number(posY ?? 50)));
  if (Number.isNaN(coverPosX)) coverPosX = 50;
  if (Number.isNaN(coverPosY)) coverPosY = 50;
  savedCoverPosX = coverPosX;
  savedCoverPosY = coverPosY;

  if (!img || !cover) return;

  if (!safePath) {
    img.hidden = true;
    img.removeAttribute("src");
    cover.classList.remove("has-cover");
  } else {
    const url = new URL(safePath);
    url.searchParams.set("_t", Date.now());
    img.src = url.href;
    img.hidden = false;
    img.onerror = () => { img.hidden = true; cover.classList.remove("has-cover"); };
    cover.classList.add("has-cover");
    applyCoverPosition();
  }

  const reposition = document.getElementById("coverRepositionButton");
  if (reposition) reposition.hidden = !(profileState.isOwn && viewerCoverUrl);
}

function beginCoverReposition() {
  closeCoverMenu();
  const cover = document.getElementById("profileCover");
  const img = document.getElementById("profileCoverImage");
  const controls = document.getElementById("coverPositionControls");
  if (!cover || !img || !viewerCoverUrl || !profileState.isOwn) return;

  coverDragActive = true;
  coverDragStart = null;
  controls.hidden = false;
  cover.classList.add("is-repositioning");

  if (coverDragListenersReady) return;
  coverDragListenersReady = true;

  cover.addEventListener("pointerdown", event => {
    if (!coverDragActive || event.target.closest("button, input")) return;
    cover.setPointerCapture?.(event.pointerId);
    coverDragStart = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, posX: coverPosX, posY: coverPosY };
    event.preventDefault();
  });

  cover.addEventListener("pointermove", event => {
    if (!coverDragActive || !coverDragStart || event.pointerId !== coverDragStart.pointerId) return;
    const rect = cover.getBoundingClientRect();
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!rect.width || !rect.height || !w || !h) return;

    const scale = Math.max(rect.width / w, rect.height / h);
    const overflowX = Math.max(0, w * scale - rect.width);
    const overflowY = Math.max(0, h * scale - rect.height);

    if (overflowX > 0) {
      coverPosX = Math.max(0, Math.min(100, coverDragStart.posX - ((event.clientX - coverDragStart.x) / overflowX) * 100));
    }
    if (overflowY > 0) {
      coverPosY = Math.max(0, Math.min(100, coverDragStart.posY - ((event.clientY - coverDragStart.y) / overflowY) * 100));
    }
    applyCoverPosition();
  });

  const endDrag = event => {
    if (coverDragStart && event.pointerId === coverDragStart.pointerId) coverDragStart = null;
  };
  cover.addEventListener("pointerup", endDrag);
  cover.addEventListener("pointercancel", endDrag);
}

function finishCoverReposition() {
  coverDragActive = false;
  coverDragStart = null;
  document.getElementById("coverPositionControls").hidden = true;
  document.getElementById("profileCover").classList.remove("is-repositioning");
}

async function saveCoverReposition() {
  try {
    const res = await fetch("/api/profile/cover-position", {
      method: "PATCH",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ coverPosX, coverPosY })
    });
    const data = await readJson(res);
    if (!res.ok) throw new Error(data.error || data.message || "Unable to save cover position");

    savedCoverPosX = data.coverPosX ?? coverPosX;
    savedCoverPosY = data.coverPosY ?? coverPosY;
    coverPosX = savedCoverPosX;
    coverPosY = savedCoverPosY;
    applyCoverPosition();
    finishCoverReposition();
    showToast("Cover position saved");
  } catch (error) {
    alert(error.message || "Unable to save cover position");
  }
}

function cancelCoverReposition() {
  coverPosX = savedCoverPosX;
  coverPosY = savedCoverPosY;
  applyCoverPosition();
  finishCoverReposition();
}

async function uploadCoverPhoto() {
  const input = document.getElementById("coverPhoto");
  const file = input.files[0];
  if (!file) return;

  const formData = new FormData();
  formData.append("coverPhoto", file);

  try {
    const res = await fetch("/api/profile/cover-upload", { method: "POST", headers: authHeaders(), body: formData });
    const data = await readJson(res);
    if (!res.ok || data.error) throw new Error(data.error || "Cover photo upload failed");
    setCoverPhoto(data.coverPhoto, 50, 50);
    showToast("Cover updated");
  } catch (err) {
    console.error(err);
    alert(err.message || "Cover photo upload failed");
  } finally {
    input.value = "";
  }
}

/* ---------- avatar ---------- */

function setProfileAvatar(path, name) {
  const img = document.getElementById("profileAvatarImage");
  const fallback = document.getElementById("profileAvatarPlaceholder");
  if (!img || !fallback) return;

  const safePath = getSafeProfileUrl(path);
  viewerAvatarUrl = safePath || null;
  fallback.textContent = String(name || "B").trim().charAt(0).toUpperCase() || "B";

  if (safePath) {
    const url = new URL(safePath);
    url.searchParams.set("_t", Date.now());
    img.src = url.href;
    img.hidden = false;
    fallback.hidden = true;
    img.onerror = () => { img.hidden = true; fallback.hidden = false; viewerAvatarUrl = null; };
  } else {
    img.removeAttribute("src");
    img.hidden = true;
    fallback.hidden = false;
  }
}

async function uploadProfilePictureDirect() {
  const input = document.getElementById("profilePictureDirect");
  const file = input.files[0];
  if (!file) return;

  const formData = new FormData();
  formData.append("profilePicture", file);

  try {
    const res = await fetch("/api/profile/upload", { method: "POST", headers: authHeaders(), body: formData });
    const data = await readJson(res);
    if (!res.ok || data.error) throw new Error(data.error || "Profile picture upload failed");
    setProfileAvatar(data.profilePicture, profileState.user && (profileState.user.fullName || profileState.user.username));
    showToast("Profile photo updated");
  } catch (err) {
    console.error(err);
    alert(err.message || "Profile picture upload failed");
  } finally {
    input.value = "";
  }
}

/* ---------- share ---------- */

async function shareBenedictProfile() {
  const url = window.location.origin + "/profile.html?id=" + encodeURIComponent(profileState.userId || "");
  const title = (profileState.user && (profileState.user.fullName || profileState.user.username)) || "BENEDICT Profile";
  try {
    if (navigator.share) {
      await navigator.share({ title: title + " on BENEDICT", url });
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      showToast("Profile link copied");
    } else {
      window.prompt("Copy this profile link:", url);
    }
  } catch (error) {
    if (error.name !== "AbortError") window.prompt("Copy this profile link:", url);
  }
}

/* ---------- render: identity ---------- */

function levelBadgeHtml(level) {
  try {
    if (typeof window.BenedictLevelBadge === "function") return window.BenedictLevelBadge(level);
  } catch (error) {
    console.warn("Level badge render failed:", error);
  }
  const n = Number(level);
  return Number.isFinite(n) && n > 0 ? '<span class="pf-level-fallback">Lv ' + n + "</span>" : "";
}

function renderIdentity() {
  const user = profileState.user;
  const isPrivate = profileState.isPrivate;
  const name = user.fullName || user.username || "";
  const isFounder = user.isFounder === true && user.founderBadge === "founder_elite";

  const verified = user.isVerified === true
    ? '<span class="pf-verified' + (user.verificationType === "founder" ? " founder" : "") +
      '" title="' + (user.verificationType === "founder" ? "BENEDICT Founder Verified" : "BENEDICT Verified Member") +
      '" aria-label="Verified">✓</span>'
    : "";

  const level = levelBadgeHtml(user.level);
  const levelHtml = level
    ? (profileState.isOwn
        ? '<button type="button" class="pf-level" onclick="window.location.href=\'/levels.html\'" aria-label="Open your Levels and Achievements">' + level + "</button>"
        : '<span class="pf-level">' + level + "</span>")
    : "";

  const metaParts = [];
  if (!isPrivate) {
    if (user.occupation) metaParts.push("<span>" + escapeHtml(user.occupation) + "</span>");
    if (user.location) metaParts.push("<span>" + escapeHtml(user.location) + "</span>");
    const site = getSafeProfileUrl(user.website);
    if (site) {
      const label = site.replace(/^https?:\/\//, "").replace(/\/$/, "");
      metaParts.push('<a href="' + escapeHtml(site) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(label.length > 28 ? label.slice(0, 27) + "…" : label) + "</a>");
    }
  }
  const hasAbout = !isPrivate && (user.occupation || user.location || user.hometown || user.school ||
    user.relationshipStatus || getSafeProfileUrl(user.website) || user.birthday);

  document.getElementById("profileIdentity").innerHTML =
    '<div class="pf-name-row">' +
      '<h1 class="pf-name' + (user.isFounder === true ? " founder" : "") + '">' + escapeHtml(name) + "</h1>" + verified +
    "</div>" +
    '<div class="pf-sub">' +
      '<span class="pf-handle">@' + escapeHtml(user.username || "") + "</span>" +
      (isFounder ? '<span class="pf-tier" title="BENEDICT Founder Elite">✦ Founder Elite</span>' : "") +
      levelHtml +
    "</div>" +
    (user.bio && !isPrivate ? '<p class="pf-bio">' + escapeHtml(user.bio) + "</p>" : "") +
    ((metaParts.length || hasAbout)
      ? '<div class="pf-meta">' + metaParts.join('<span class="pf-dot">·</span>') +
        (hasAbout ? '<button type="button" class="pf-about-link" onclick="openProfileSheet(\'about\')">About ›</button>' : "") +
        "</div>"
      : "");
}

function renderAbout() {
  const user = profileState.user;
  const rows = [];
  const add = (label, value) => {
    if (value) rows.push('<div class="pf-row"><span>' + label + "</span><strong>" + value + "</strong></div>");
  };
  add("Work", escapeHtml(user.occupation));
  add("Lives in", escapeHtml(user.location));
  add("From", escapeHtml(user.hometown));
  add("School", escapeHtml(user.school));
  add("Relationship", escapeHtml(user.relationshipStatus));
  const site = getSafeProfileUrl(user.website);
  if (site) add("Website", '<a href="' + escapeHtml(site) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(site.replace(/^https?:\/\//, "")) + "</a>");
  if (user.birthday) {
    const d = new Date(user.birthday);
    if (!Number.isNaN(d.getTime())) add("Birthday", escapeHtml(d.toLocaleDateString(undefined, { month: "long", day: "numeric" })));
  }
  if (user.createdAt) {
    const d = new Date(user.createdAt);
    if (!Number.isNaN(d.getTime())) add("Joined", escapeHtml(d.toLocaleDateString(undefined, { month: "long", year: "numeric" })));
  }
  document.getElementById("profileDetails").innerHTML =
    (rows.join("") || '<p class="pf-note">No details shared yet.</p>') +
    (profileState.isOwn ? '<p class="pf-note">Only you can see your birthday. Manage what others see in Settings.</p>' : "");
}

function renderBadges() {
  const user = profileState.user;
  const items = [];
  if (user.isFounder === true && user.founderBadge === "founder_elite") {
    items.push('<div class="pf-badge featured"><span>✦</span><div><strong>Founder Elite</strong><small>BENEDICT founding member</small></div></div>');
  }
  const level = levelBadgeHtml(user.level);
  if (level) items.push('<div class="pf-badge level">' + level + "</div>");
  const achievements = Array.isArray(user.earnedAchievements) ? user.earnedAchievements : [];
  achievements.forEach(item => {
    items.push('<div class="pf-badge" title="' + escapeHtml(item.title || "") + '"><span>' +
      escapeHtml(item.icon || "🏆") + "</span><div><strong>" + escapeHtml(item.title || "Achievement") + "</strong></div></div>");
  });
  document.getElementById("profileBadgesList").innerHTML = items.length
    ? items.join("")
    : '<p class="pf-note">No badges earned yet.</p>';
  if (profileState.isOwn) {
    document.getElementById("profileBadgesList").insertAdjacentHTML("beforeend",
      '<button type="button" class="pf-btn gold pf-wide" onclick="window.location.href=\'/levels.html\'">View Levels &amp; achievements</button>');
  }
  return achievements.length;
}

function renderHighlights(achievementCount) {
  const wrap = document.getElementById("profileHighlights");
  const items = [];
  const ring = (inner, label, onclick, extra) =>
    '<button type="button" class="pf-hl ' + (extra || "") + '" onclick="' + onclick + '">' +
      '<span class="pf-hl-ring"><span class="pf-hl-in">' + inner + "</span></span><span class=\"pf-hl-label\">" + label + "</span></button>";

  if (profileState.isOwn) items.push(ring('<span class="pf-hl-plus">+</span>', "New", "window.location.href='/stories.html'", "new"));
  items.push(ring("🏆", "Badges" + (achievementCount ? " · " + achievementCount : ""), "openProfileSheet('badges')"));
  if (profileState.isOwn) {
    items.push(ring("💎", "Levels", "window.location.href='/levels.html'"));
    items.push(ring('<span class="pf-hl-live">LIVE</span>', "Go LIVE", "window.location.href='/live.html'", "live"));
  }
  items.push(ring("✦", "About", "openProfileSheet('about')"));

  wrap.innerHTML = items.join("");
  wrap.hidden = profileState.isPrivate;
}

function renderStats() {
  document.getElementById("profileFollowersCount").textContent = formatCount(activeProfileConnections.followers.length);
  document.getElementById("profileFollowingCount").textContent = formatCount(activeProfileConnections.following.length);
  const likes = profileState.posts.reduce((sum, post) => sum + (Array.isArray(post.reactions) ? post.reactions.length : 0), 0);
  document.getElementById("profileTotalLikes").textContent = formatCount(likes);
  document.getElementById("profileStats").hidden = profileState.isPrivate;
}

function updateProfileConnectionCounts() {
  renderStats();
}

/* ---------- render: actions ---------- */

function renderFollowButton() {
  const slot = document.getElementById("profileFollowActions");
  if (profileState.blockedByMe || profileState.blockedByThem) {
    slot.innerHTML = '<button type="button" class="pf-btn" disabled>' + (profileState.blockedByMe ? "Blocked" : "Unavailable") + "</button>";
    return;
  }
  slot.innerHTML = profileState.isFollowing
    ? '<button type="button" class="pf-btn" onclick="unfollowProfileUser(\'' + profileState.userId + '\')">Following</button>'
    : '<button type="button" class="pf-btn gold" onclick="followProfileUser(\'' + profileState.userId + '\')">Follow</button>';
}

function renderActions() {
  const own = profileState.isOwn;
  document.getElementById("profileOwnerActionRow").hidden = !own;
  document.getElementById("profileVisitorActionRow").hidden = own;
  document.getElementById("coverMenuButton").hidden = !own;
  document.getElementById("profileAvatarButton").hidden = !own;
  document.getElementById("profileBackButton").hidden = own;

  if (own) return;

  renderFollowButton();
  const blocked = profileState.blockedByMe || profileState.blockedByThem;
  document.getElementById("profileMessageButton").hidden = blocked;

  const blockButton = document.getElementById("profileBlockButton");
  blockButton.textContent = profileState.blockedByMe ? "Unblock" : "Block";
  blockButton.dataset.blocked = profileState.blockedByMe ? "true" : "false";
  blockButton.hidden = profileState.blockedByThem;
  blockButton.onclick = () => toggleProfileBlock(profileState.userId, blockButton);
  document.getElementById("profileReportButton").onclick = () => reportProfileAccount(profileState.userId);

  const friendSlot = document.getElementById("profileFriendActions");
  if (blocked || profileState.isPrivate) friendSlot.innerHTML = "";
}

async function loadBlockStatus() {
  try {
    const res = await fetch("/api/users/" + encodeURIComponent(profileState.userId) + "/block-status", { headers: authHeaders() });
    if (!res.ok) return;
    const data = await readJson(res);
    profileState.blockedByMe = data.blockedByMe === true;
    profileState.blockedByThem = data.blockedByThem === true;
    renderActions();
  } catch (err) {
    console.error("Profile block status error:", err);
  }
}

async function loadFriendStatus() {
  const slot = document.getElementById("profileFriendActions");
  if (profileState.isOwn || profileState.isPrivate) { slot.innerHTML = ""; return; }
  try {
    const res = await fetch("/api/friends/status/" + encodeURIComponent(profileState.userId), { headers: authHeaders() });
    const data = await readJson(res);
    if (!res.ok) { slot.innerHTML = ""; return; }
    if (profileState.blockedByMe || profileState.blockedByThem) { slot.innerHTML = ""; return; }

    let html = "";
    if (data.status === "friends") {
      html = '<div class="pf-friend-state">🤝 You are friends</div>';
    } else if (data.status === "sent") {
      html = '<div class="pf-friend-state">🕐 Friend request sent</div>';
    } else if (data.status === "received") {
      html = '<div class="pf-friend-label">Sent you a friend request</div><div class="pf-friend-row">' +
        '<button type="button" class="pf-btn gold" onclick="acceptProfileFriendRequest(\'' + escapeHtml(data.requestId) + '\')">Accept</button>' +
        '<button type="button" class="pf-btn" onclick="rejectProfileFriendRequest(\'' + escapeHtml(data.requestId) + '\')">Decline</button></div>';
    } else {
      html = '<button type="button" class="pf-btn pf-wide" onclick="sendProfileFriendRequest(\'' + profileState.userId + '\')">👥 Add Friend</button>';
    }
    slot.innerHTML = html;
  } catch (err) {
    console.error("Friend status error:", err);
    slot.innerHTML = "";
  }
}

/* ---------- render: posts ---------- */

function postAuthorId(post) {
  return String(post.user?._id || post.user || post.author?._id || post.author || "");
}

function isPostLikedByViewer(post) {
  const reactions = Array.isArray(post.reactions) ? post.reactions : [];
  return !!profileState.viewerId && reactions.some(r => String(r && (r.user?._id || r.user)) === String(profileState.viewerId));
}

function postTile(post) {
  const id = escapeHtml(post._id);
  const img = getSafeProfileUrl(post.image);
  const likes = Array.isArray(post.reactions) ? post.reactions.length : 0;
  const pinned = post.pinnedAt || post.pinned === true;
  const inner = img
    ? '<img src="' + escapeHtml(img) + '" alt="" loading="lazy">'
    : '<span class="pf-text-tile">' + escapeHtml(String(post.content || "").slice(0, 120)) + "</span>";
  return '<button type="button" class="pf-thumb' + (img ? "" : " text") + '" onclick="openProfilePost(\'' + id + '\')" aria-label="Open post">' +
    inner +
    (pinned ? '<span class="pf-pin">Pinned</span>' : "") +
    '<span class="pf-thumb-meta">♥ ' + formatCount(likes) + "</span></button>";
}

function renderPosts() {
  const postsEl = document.getElementById("profilePosts");
  const photosEl = document.getElementById("profilePhotos");

  if (profileState.isPrivate) {
    const lock = '<div class="pf-empty"><strong>🔒 This account is private</strong><span>Follow this account to see their posts.</span></div>';
    postsEl.innerHTML = lock;
    photosEl.innerHTML = lock;
    return;
  }

  const posts = profileState.posts.slice().sort((a, b) => {
    const pa = a.pinnedAt ? new Date(a.pinnedAt).getTime() : 0;
    const pb = b.pinnedAt ? new Date(b.pinnedAt).getTime() : 0;
    if (pa !== pb) return pb - pa;
    return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
  });

  postsEl.innerHTML = posts.length
    ? posts.map(postTile).join("")
    : '<div class="pf-empty"><strong>No posts yet</strong><span>' +
      (profileState.isOwn ? 'Share your first moment.</span><a class="pf-btn gold" href="/create.html">Create post</a>' : "Posts will appear here.</span>") +
      "</div>";

  const photoPosts = posts.filter(p => getSafeProfileUrl(p.image));
  photosEl.innerHTML = photoPosts.length
    ? photoPosts.map(postTile).join("")
    : '<div class="pf-empty"><strong>No media yet</strong><span>Photos shared in posts appear here.</span></div>';
}

function renderProfileLoadError(message) {
  const retry = '<div class="pf-empty"><strong>' + escapeHtml(message) +
    '</strong><button type="button" class="pf-btn gold" onclick="loadProfilePage()">Try again</button></div>';
  document.getElementById("profilePosts").innerHTML = retry;
  document.getElementById("profilePhotos").innerHTML = "";
  if (!profileState.user) {
    document.getElementById("profileIdentity").innerHTML = '<p class="pf-note">' + escapeHtml(message) + "</p>";
  }
}

async function loadProfileReels() {
  if (profileState.reelsLoaded || profileState.isPrivate || !profileState.userId) return;
  profileState.reelsLoaded = true;
  const container = document.getElementById("profileReels");
  try {
    const res = await fetch("/api/reels/user/" + encodeURIComponent(profileState.userId), { headers: authHeaders() });
    if (!res.ok) return;
    const reels = await readJson(res);
    if (!Array.isArray(reels) || !reels.length) return;
    container.innerHTML = reels.map(reel => {
      const video = getSafeProfileUrl(reel.video);
      if (!video) return "";
      return '<a class="pf-thumb reel" href="/reels.html?reel=' + encodeURIComponent(String(reel._id || "")) + '" aria-label="Watch Reel">' +
        '<video src="' + escapeHtml(video) + '" muted playsinline preload="metadata"></video>' +
        '<span class="pf-thumb-meta">▶ Reel</span></a>';
    }).join("");
    container.hidden = !container.innerHTML.trim();
  } catch (error) {
    console.warn("Profile Reels unavailable:", error);
  }
}

function showProfileTab(tab, button) {
  const panels = { posts: "postsTab", media: "mediaTab", photos: "mediaTab", tagged: "taggedTab" };
  const target = panels[tab] || "postsTab";
  ["postsTab", "mediaTab", "taggedTab"].forEach(id => { document.getElementById(id).hidden = id !== target; });
  document.querySelectorAll("#profileTabs [data-tab]").forEach(btn => {
    const active = button ? btn === button : btn.dataset.tab === tab;
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  if (target === "mediaTab") loadProfileReels();
}

/* ---------- post detail sheet ---------- */

function findPost(postId) {
  return profileState.posts.find(p => String(p._id) === String(postId));
}

function openProfilePost(postId) {
  const post = findPost(postId);
  if (!post) return;
  const user = profileState.user;
  const id = escapeHtml(post._id);
  const img = getSafeProfileUrl(post.image);
  const liked = isPostLikedByViewer(post);
  const likes = Array.isArray(post.reactions) ? post.reactions.length : 0;
  const comments = typeof post.commentCount === "number" ? post.commentCount : 0;
  const avatar = getSafeProfileUrl(user.profilePicture);
  const name = user.fullName || user.username || "";

  document.getElementById("profilePostDetail").innerHTML =
    '<article class="pf-post" id="profile-post-' + id + '">' +
      '<header class="pf-post-head">' +
        (avatar ? '<img src="' + escapeHtml(avatar) + '" alt="">' : '<span class="pf-mini-fallback">' + escapeHtml(name.charAt(0).toUpperCase()) + "</span>") +
        "<div><strong>" + escapeHtml(name) + "</strong><small>" + escapeHtml(timeAgo(post.createdAt)) + "</small></div>" +
      "</header>" +
      (post.content ? '<p class="pf-post-text">' + escapeHtml(post.content) + "</p>" : "") +
      (img ? '<img class="pf-post-media" src="' + escapeHtml(img) + '" alt="Post image">' : "") +
      '<div class="pf-post-bar">' +
        '<button type="button" id="profile-like-btn-' + id + '" class="pf-icon-btn' + (liked ? " liked" : "") +
          '" data-liked="' + liked + '" aria-pressed="' + liked + '" onclick="profilePostToggleLike(\'' + id + '\')">' +
          '<svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-9.5-9.2C1 8.2 3.4 4.5 7 4.5c2 0 3.6 1.1 5 3 1.4-1.9 3-3 5-3 3.6 0 6 3.7 4.5 7.3C19.5 16.4 12 21 12 21z"/></svg>' +
          '<span id="profile-reactions-count-' + id + '">' + formatCount(likes) + "</span></button>" +
        '<button type="button" class="pf-icon-btn" onclick="document.getElementById(\'profile-comment-input-' + id + '\')?.focus()">' +
          '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1 1 21 12z"/></svg>' +
          '<span id="profile-comments-count-' + id + '">' + formatCount(comments) + "</span></button>" +
      "</div>" +
      '<div class="pf-comments" id="profile-comments-' + id + '"><p class="pf-note">Loading comments…</p></div>' +
      '<div class="pf-comment-box">' +
        '<input id="profile-comment-input-' + id + '" type="text" maxlength="2000" placeholder="Add a comment…" ' +
          'onkeydown="if(event.key===\'Enter\'&&!event.shiftKey){event.preventDefault();profilePostAddComment(\'' + id + '\');}">' +
        '<button type="button" onclick="profilePostAddComment(\'' + id + '\')">Post</button>' +
      "</div>" +
    "</article>";

  openProfileSheet("post");
  profilePostLoadComments(post._id);
}

async function profilePostToggleLike(postId) {
  if (!getToken()) { alert("Please log in to like posts."); return; }
  const btn = document.getElementById("profile-like-btn-" + postId);
  const countEl = document.getElementById("profile-reactions-count-" + postId);
  const isLiked = btn ? btn.getAttribute("data-liked") === "true" : false;

  const endpoint = "/api/posts/" + encodeURIComponent(postId) + (isLiked ? "/remove-reaction" : "/react");
  const options = { method: "PUT", headers: authHeaders({ "Content-Type": "application/json" }) };
  if (!isLiked) options.body = JSON.stringify({ type: "like" });

  if (btn) btn.disabled = true;
  try {
    const res = await fetch(endpoint, options);
    const data = await readJson(res);
    if (!res.ok || data.error) {
      alert(data.error || data.message || (isLiked ? "Could not unlike post." : "Could not like post."));
      return;
    }
    const reactions = Array.isArray(data.reactions) ? data.reactions : null;
    const post = findPost(postId);
    if (post && reactions) post.reactions = reactions;
    const next = !isLiked;
    if (btn) {
      btn.setAttribute("data-liked", String(next));
      btn.setAttribute("aria-pressed", String(next));
      btn.classList.toggle("liked", next);
    }
    if (countEl && post) countEl.textContent = formatCount(post.reactions.length);
    renderStats();
    renderPosts();
  } catch (err) {
    console.error("Toggle like error:", err);
    alert("Failed to update reaction.");
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function profilePostLoadComments(postId) {
  const box = document.getElementById("profile-comments-" + postId);
  if (!box) return;
  try {
    const token = getToken();
    const res = await fetch("/api/comments/" + encodeURIComponent(postId), { headers: token ? authHeaders() : {} });
    const data = await readJson(res);
    if (!res.ok) throw new Error(data.error || data.message || "Could not load comments.");
    const comments = Array.isArray(data) ? data : (data.comments || []);

    const post = findPost(postId);
    if (post) post.commentCount = comments.length;
    const countEl = document.getElementById("profile-comments-count-" + postId);
    if (countEl) countEl.textContent = formatCount(comments.length);

    box.innerHTML = comments.length
      ? comments.map(c => {
          const who = c.user?.username || c.user?.fullName || "User";
          return '<p class="pf-comment"><strong>' + escapeHtml(who) + "</strong> " + escapeHtml(c.text || "") + "</p>";
        }).join("")
      : '<p class="pf-note">No comments yet. Start the conversation.</p>';
  } catch (err) {
    console.error(err);
    box.innerHTML = '<p class="pf-note">Could not load comments.</p>';
  }
}

async function profilePostAddComment(postId) {
  const input = document.getElementById("profile-comment-input-" + postId);
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;
  if (!getToken()) { alert("Please log in to comment."); return; }

  const btn = input.parentElement ? input.parentElement.querySelector("button") : null;
  if (btn) btn.disabled = true;
  try {
    const res = await fetch("/api/comments/" + encodeURIComponent(postId), {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ text })
    });
    const data = await readJson(res);
    if (!res.ok || data.error) {
      alert(data.error || data.message || "Could not post your comment.");
      return;
    }
    input.value = "";
    await profilePostLoadComments(postId);
  } catch (err) {
    console.error(err);
    alert("Failed to post comment.");
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ---------- follow / friends / block / report ---------- */

async function followProfileUser(userId) {
  try {
    const res = await fetch("/api/users/" + encodeURIComponent(userId) + "/follow", { method: "PUT", headers: authHeaders() });
    const data = await readJson(res);
    if (!res.ok || data.error) { alert(data.error || "Unable to follow user"); return; }
    await loadProfilePage({ silent: true });
  } catch (err) {
    console.error(err);
    alert("Unable to follow user");
  }
}

async function unfollowProfileUser(userId) {
  try {
    const res = await fetch("/api/users/" + encodeURIComponent(userId) + "/unfollow", {
      method: "PUT", headers: authHeaders({ "Content-Type": "application/json" })
    });
    const data = await readJson(res);
    if (!res.ok) { alert(data.error || ("Unfollow failed: HTTP " + res.status)); return; }
    await loadProfilePage({ silent: true });
  } catch (err) {
    console.error("UNFOLLOW ERROR:", err);
    alert("Unable to unfollow user: " + err.message);
  }
}

async function sendProfileFriendRequest(userId) {
  try {
    const res = await fetch("/api/friends/request", {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ receiver: userId })
    });
    const data = await readJson(res);
    if (!res.ok) { alert(data.message || "Unable to send friend request"); return; }
    showToast("Friend request sent");
    loadFriendStatus();
  } catch (err) {
    console.error("FRIEND REQUEST ERROR:", err);
    alert("Unable to send friend request");
  }
}

async function acceptProfileFriendRequest(requestId) {
  try {
    const res = await fetch("/api/friends/accept/" + encodeURIComponent(requestId), { method: "PUT", headers: authHeaders() });
    const data = await readJson(res);
    if (!res.ok) { alert(data.message || "Unable to accept request"); return; }
    showToast("You are now friends");
    loadFriendStatus();
  } catch (err) {
    console.error("ACCEPT FRIEND ERROR:", err);
    alert("Unable to accept friend request");
  }
}

async function rejectProfileFriendRequest(requestId) {
  try {
    const res = await fetch("/api/friends/reject/" + encodeURIComponent(requestId), { method: "PUT", headers: authHeaders() });
    const data = await readJson(res);
    if (!res.ok) { alert(data.message || "Unable to reject request"); return; }
    loadFriendStatus();
  } catch (err) {
    console.error("REJECT FRIEND ERROR:", err);
    alert("Unable to reject friend request");
  }
}

async function toggleProfileBlock(userId, button) {
  const blocking = button.dataset.blocked !== "true";
  if (blocking && !confirm("Block this account? They won't be able to interact with you.")) return;
  button.disabled = true;
  try {
    const res = await fetch("/api/users/" + encodeURIComponent(userId) + (blocking ? "/block" : "/unblock"), {
      method: "PUT", headers: authHeaders()
    });
    const result = await readJson(res);
    if (!res.ok) throw new Error(result.message || result.error || "Unable to update block status");
    window.location.reload();
  } catch (error) {
    alert(error.message);
    button.disabled = false;
  }
}

async function reportProfileAccount(userId) {
  if (!getToken()) { alert("Please log in to report an account."); return; }
  const reasons = [
    ["spam", "Spam"],
    ["harassment", "Harassment or bullying"],
    ["hate_speech", "Hate speech"],
    ["violence", "Violence"],
    ["nudity", "Nudity or sexual content"],
    ["impersonation", "Impersonation"],
    ["scam", "Scam or fraud"],
    ["other", "Other"]
  ];
  const menu = reasons.map((item, i) => (i + 1) + ". " + item[1]).join("\n");
  const choice = prompt("Report this account to BENEDICT administrators.\n\n" + menu + "\n\nEnter a number from 1 to " + reasons.length + ":");
  if (choice === null) return;
  const index = Number(choice) - 1;
  if (!Number.isInteger(index) || index < 0 || index >= reasons.length) { alert("Please enter a valid report reason number."); return; }
  const details = prompt("Optional: add details about this report (maximum 1000 characters).");
  if (details === null) return;
  if (details.trim().length > 1000) { alert("Report details must be 1000 characters or fewer."); return; }
  try {
    const res = await fetch("/api/reports", {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ targetType: "user", targetId: userId, reason: reasons[index][0], details: details.trim() })
    });
    const data = await readJson(res);
    if (!res.ok) throw new Error(data.message || "Unable to submit report.");
    closeProfileSheets();
    showToast("Report submitted for review");
  } catch (error) {
    alert(error.message || "Unable to submit report.");
  }
}

// Older inline handlers on other pages may call these names.
window.toggleProfileBlock = toggleProfileBlock;
window.reportProfileAccount = reportProfileAccount;

/* ---------- connections sheet ---------- */

function openProfileConnections(type) {
  if (type !== "followers" && type !== "following") return;
  activeProfileConnectionsTab = type;
  profileConnectionsSearch = "";
  const modal = document.getElementById("profileConnectionsModal");
  const search = document.getElementById("profileConnectionsSearch");
  if (!modal) return;
  if (search) search.value = "";
  modal.hidden = false;
  document.body.classList.add("pf-sheet-open");
  renderProfileConnections();
}

function setProfileConnectionsTab(type) {
  if (type !== "followers" && type !== "following") return;
  activeProfileConnectionsTab = type;
  renderProfileConnections();
}

function renderProfileConnections() {
  const list = document.getElementById("profileConnectionsList");
  const tabs = document.getElementById("profileConnectionsTabs");
  if (!list || !tabs) return;

  const followers = activeProfileConnections.followers || [];
  const following = activeProfileConnections.following || [];
  const isOwner = profileState.isOwn;

  tabs.querySelectorAll("[data-connection-tab]").forEach(button => {
    const type = button.dataset.connectionTab;
    const count = type === "followers" ? followers.length : following.length;
    button.textContent = (type === "followers" ? "Followers " : "Following ") + count;
    button.setAttribute("aria-selected", type === activeProfileConnectionsTab ? "true" : "false");
  });

  const people = activeProfileConnections[activeProfileConnectionsTab] || [];
  const query = profileConnectionsSearch.trim().toLowerCase();
  const filtered = people.filter(person => {
    if (!person || !person._id) return false;
    const name = String(person.fullName || "").toLowerCase();
    const username = String(person.username || "").toLowerCase();
    return !query || name.includes(query) || username.includes(query);
  });

  list.replaceChildren();
  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "pf-note pf-center";
    empty.textContent = query ? "No matching connections."
      : activeProfileConnectionsTab === "followers" ? "No followers to show yet." : "Not following anyone yet.";
    list.appendChild(empty);
    return;
  }

  filtered.forEach(person => {
    const personId = String(person._id);
    const name = person.fullName || person.username || "Benedict member";

    const row = document.createElement("div");
    row.className = "pf-person";

    const identity = document.createElement("a");
    identity.className = "pf-person-id";
    identity.href = "/profile.html?id=" + encodeURIComponent(personId);

    const fallback = () => {
      const f = document.createElement("span");
      f.className = "pf-person-avatar fallback";
      f.textContent = String(name).charAt(0).toUpperCase();
      return f;
    };
    const pic = getSafeProfileUrl(person.profilePicture);
    if (pic) {
      const avatar = document.createElement("img");
      avatar.className = "pf-person-avatar";
      avatar.src = pic;
      avatar.alt = "";
      avatar.onerror = function () { this.replaceWith(fallback()); };
      identity.appendChild(avatar);
    } else {
      identity.appendChild(fallback());
    }

    const details = document.createElement("span");
    details.className = "pf-person-text";
    const n = document.createElement("strong");
    n.textContent = name;
    details.appendChild(n);
    if (person.username) {
      const h = document.createElement("small");
      h.textContent = "@" + person.username;
      details.appendChild(h);
    }
    identity.appendChild(details);
    row.appendChild(identity);

    if (isOwner) {
      const actions = document.createElement("div");
      actions.className = "pf-person-actions";
      const mk = (label, cls, fn) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "pf-chip-btn " + cls;
        b.textContent = label;
        b.addEventListener("click", fn);
        actions.appendChild(b);
      };
      if (activeProfileConnectionsTab === "followers") {
        const already = following.some(item => item && String(item._id) === personId);
        mk(already ? "Following" : "Follow back", already ? "" : "gold", () => toggleProfileConnectionFollow(person, already));
        mk("Remove", "ghost", () => removeProfileFollower(person));
      } else {
        mk("Following", "", () => toggleProfileConnectionFollow(person, true));
      }
      row.appendChild(actions);
    }
    list.appendChild(row);
  });
}

async function toggleProfileConnectionFollow(person, isFollowing) {
  if (!person || !person._id || !getToken()) return;
  try {
    const res = await fetch("/api/users/" + encodeURIComponent(person._id) + "/" + (isFollowing ? "unfollow" : "follow"), {
      method: "PUT", headers: authHeaders()
    });
    const data = await readJson(res);
    if (!res.ok) throw new Error(data.error || data.message || "Could not update follow");
    const current = activeProfileConnections.following || [];
    if (isFollowing) {
      activeProfileConnections.following = current.filter(item => item && String(item._id) !== String(person._id));
    } else if (!current.some(item => item && String(item._id) === String(person._id))) {
      activeProfileConnections.following = [...current, person];
    }
    renderStats();
    renderProfileConnections();
  } catch (error) {
    alert(error.message || "Could not update this connection.");
  }
}

async function removeProfileFollower(person) {
  if (!person || !person._id) return;
  if (!confirm("Remove this follower? They will no longer follow your profile.")) return;
  if (!getToken()) return;
  try {
    const res = await fetch("/api/users/" + encodeURIComponent(person._id) + "/remove-follower", {
      method: "PUT", headers: authHeaders()
    });
    const data = await readJson(res);
    if (!res.ok) throw new Error(data.error || data.message || "Could not remove follower");
    activeProfileConnections.followers = (activeProfileConnections.followers || [])
      .filter(item => item && String(item._id) !== String(person._id));
    renderStats();
    renderProfileConnections();
  } catch (error) {
    alert(error.message || "Could not remove this follower.");
  }
}

function closeProfileConnections() {
  const modal = document.getElementById("profileConnectionsModal");
  if (!modal) return;
  modal.hidden = true;
  document.body.classList.remove("pf-sheet-open");
}

document.addEventListener("input", event => {
  if (event.target && event.target.id === "profileConnectionsSearch") {
    profileConnectionsSearch = event.target.value || "";
    renderProfileConnections();
  }
});

document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  closeProfileConnections();
  closeProfileSheets();
  closeCoverMenu();
});

/* ---------- load ---------- */

let profileLoadSeq = 0;

async function loadProfilePage(options) {
  const silent = options && options.silent;
  const token = getToken();
  if (!token) { window.location.href = "/"; return; }

  const payload = decodeTokenPayload(token);
  if (!payload || !payload.id) { logoutProfile(); return; }

  profileState.viewerId = String(payload.id);
  profileViewerUserId = profileState.viewerId;

  const requested = new URLSearchParams(window.location.search).get("id");
  const userId = String(requested || payload.id);
  if (!/^[a-f\d]{24}$/i.test(userId)) { window.location.href = "/"; return; }

  profileState.userId = userId;
  activeProfileUserId = userId;
  profileState.isOwn = userId === profileState.viewerId;

  const seq = ++profileLoadSeq;
  if (!silent && !profileState.user) {
    document.getElementById("profilePosts").innerHTML =
      '<div class="pf-thumb pf-skel"></div><div class="pf-thumb pf-skel"></div><div class="pf-thumb pf-skel"></div>';
  }

  let data;
  try {
    const res = await fetchWithTimeout("/api/users/" + encodeURIComponent(userId), { headers: authHeaders() }, 15000);
    data = await readJson(res);
    if (res.status === 401) { logoutProfile(); return; }
    if (!res.ok || !data.user) throw new Error(data.error || data.message || (res.status === 404 ? "Profile not found" : "Couldn't load this profile"));
  } catch (error) {
    if (seq !== profileLoadSeq) return;
    console.error("Profile load error:", error);
    renderProfileLoadError(error.name === "AbortError" ? "This is taking too long. Check your connection." : (error.message || "Couldn't load this profile"));
    return;
  }
  if (seq !== profileLoadSeq) return;

  const user = data.user;
  profileState.user = user;
  profileState.isPrivate = data.isPrivate === true;
  window.__profileIsPrivate = profileState.isPrivate;
  window.__isOwnProfile = profileState.isOwn;
  window.__profileName = user.fullName || user.username || "";

  activeProfileConnections = {
    followers: Array.isArray(user.followers) ? user.followers : [],
    following: Array.isArray(user.following) ? user.following : []
  };
  profileState.isFollowing = activeProfileConnections.followers
    .some(f => String(f && (f._id || f)) === profileState.viewerId);

  const posts = Array.isArray(data.posts) ? data.posts : [];
  profileState.posts = posts.filter(p => postAuthorId(p) === userId);

  document.title = (window.__profileName ? window.__profileName + " · " : "") + "BENEDICT";

  if (user.coverPhoto && !profileState.isPrivate) setCoverPhoto(user.coverPhoto, user.coverPosX ?? 50, user.coverPosY ?? 50);
  else setCoverPhoto("", 50, 50);
  setProfileAvatar(user.profilePicture, window.__profileName);

  renderIdentity();
  renderAbout();
  const achievementCount = renderBadges();
  renderHighlights(achievementCount);
  renderStats();
  renderActions();
  renderPosts();

  if (!profileState.isOwn) {
    loadBlockStatus().then(loadFriendStatus);
  }
}

/* ---------- cover menu + photo viewer ---------- */

document.getElementById("coverMenuButton").addEventListener("click", event => {
  event.stopPropagation();
  const menu = document.getElementById("coverMenu");
  menu.hidden = !menu.hidden;
  event.currentTarget.setAttribute("aria-expanded", String(!menu.hidden));
});
document.addEventListener("click", event => {
  if (!event.target.closest("#coverMenu, #coverMenuButton")) closeCoverMenu();
});

(() => {
  const viewer = document.getElementById("photoViewer");
  const stage = document.getElementById("pvStage");
  const image = document.getElementById("pvImage");
  const actions = document.getElementById("pvActions");
  if (!viewer || !stage || !image || !actions) return;

  let scale = 1, x = 0, y = 0;
  const pointers = new Map();
  let pinchStart = 1, pinchDistance = 0;
  let startX = 0, startY = 0, lastTap = 0, dragStartX = 0, dragStartY = 0;

  const applyTransform = () => { image.style.transform = "translate(" + x + "px," + y + "px) scale(" + scale + ")"; };
  const resetZoom = () => { scale = 1; x = 0; y = 0; pointers.clear(); applyTransform(); };
  const addAction = (label, cb) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.addEventListener("click", cb);
    actions.appendChild(b);
  };

  window.openPhotoViewer = function (type) {
    const url = type === "avatar" ? viewerAvatarUrl : viewerCoverUrl;
    if (!url) {
      if (profileState.isOwn) document.getElementById(type === "avatar" ? "profilePictureDirect" : "coverPhoto")?.click();
      return;
    }
    resetZoom();
    image.src = url;
    image.alt = type === "avatar" ? "Profile picture" : "Cover photo";
    image.className = type === "avatar" ? "pv-avatar" : "pv-cover";
    document.getElementById("pvLabel").textContent = type === "avatar" ? "Profile picture" : "Cover photo";
    document.getElementById("pvOwner").textContent = window.__profileName || "";
    actions.replaceChildren();
    if (type === "avatar") {
      addAction("View full photo", () => {
        image.classList.toggle("full");
        resetZoom();
        const b = actions.querySelector("button");
        if (b) b.textContent = image.classList.contains("full") ? "View round photo" : "View full photo";
      });
    }
    if (profileState.isOwn) {
      addAction(type === "avatar" ? "Change photo" : "Change cover", () => {
        window.closePhotoViewer();
        document.getElementById(type === "avatar" ? "profilePictureDirect" : "coverPhoto")?.click();
      });
    }
    viewer.hidden = false;
    document.body.classList.add("pf-sheet-open");
    history.pushState({ benedictPhotoViewer: true }, "", "#photo");
  };

  window.closePhotoViewer = function (fromPop) {
    if (viewer.hidden) return;
    viewer.hidden = true;
    document.body.classList.remove("pf-sheet-open");
    resetZoom();
    image.removeAttribute("src");
    if (!fromPop && location.hash === "#photo") history.back();
  };

  window.addEventListener("popstate", () => { if (!viewer.hidden) window.closePhotoViewer(true); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !viewer.hidden) window.closePhotoViewer(); });
  viewer.addEventListener("click", e => { if (e.target === viewer || e.target === stage) window.closePhotoViewer(); });

  document.getElementById("profileAvatarImage").addEventListener("click", () => window.openPhotoViewer("avatar"));
  document.getElementById("profileAvatarPlaceholder").addEventListener("click", () => window.openPhotoViewer("avatar"));
  document.getElementById("profileCover").addEventListener("click", e => {
    if (coverDragActive || e.target.closest("button, input, .pf-cover-menu, .pf-cover-reposition")) return;
    if (viewerCoverUrl) window.openPhotoViewer("cover");
  });

  stage.addEventListener("pointerdown", e => {
    if (viewer.hidden) return;
    stage.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) { startX = e.clientX; startY = e.clientY; dragStartX = x; dragStartY = y; }
    else if (pointers.size === 2) {
      const p = [...pointers.values()];
      pinchDistance = Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y);
      pinchStart = scale;
    }
  });
  stage.addEventListener("pointermove", e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const p = [...pointers.values()];
      const d = Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y);
      if (pinchDistance) { scale = Math.max(1, Math.min(4, pinchStart * d / pinchDistance)); applyTransform(); }
    } else if (pointers.size === 1 && scale > 1) {
      x = dragStartX + e.clientX - startX;
      y = dragStartY + e.clientY - startY;
      applyTransform();
    }
  });
  const pointerEnd = e => {
    const point = pointers.get(e.pointerId);
    if (point && pointers.size === 1 && scale === 1) {
      const dy = e.clientY - startY, dx = e.clientX - startX;
      if (dy > 120 && Math.abs(dy) > Math.abs(dx)) window.closePhotoViewer();
    }
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchDistance = 0;
  };
  stage.addEventListener("pointerup", pointerEnd);
  stage.addEventListener("pointercancel", pointerEnd);
  stage.addEventListener("click", e => {
    if (e.target !== image) return;
    const now = Date.now();
    if (now - lastTap < 300) { scale = scale > 1 ? 1 : 2.5; if (scale === 1) { x = 0; y = 0; } applyTransform(); }
    lastTap = now;
  });
})();

loadProfilePage();
