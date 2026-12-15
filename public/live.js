(() => {
"use strict";

const $ = (id) => document.getElementById(id);

// Application & Socket State
let socket = null;
let currentRoom = null;
let isHost = false;
let isApprovedGuest = false;
let rooms = [];
let currentUserId = "";
let currentUsername = "";

// LiveKit Media State
let liveRoom = null;
let localTracks = [];
let cameraEnabled = true;
let micEnabled = true;

// Active Stage State
let currentLayout = "grid-9";
let connectedGuests = [];
let connectedViewers = []; // Real server-connected guests [{ userId, username, profilePicture, muted }]
let guestRequests = []; // Pending guest requests for host review
let pendingGuestSeatIndex = null;
let guestRequestPromptTimer = null;
let guestRequestPromptUserId = null;
let participantTileMap = new Map(); // participant.identity -> slotIndex

// Real Wallet & Coin State
let userCoins = 0;
let hostDiamonds = 0;
let coinPackages = [];
let giftCatalog = [];

function status(msg) {
  const el = $("lobbyStatus");
  if (el) el.textContent = msg;
}

function escapeText(val) {
  return String(val == null ? "" : val).replace(/[&<>"']/g, c => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  })[c]);
}

function formatNumber(num) {
  if (num >= 1000000) return (num / 1000000).toFixed(1) + "M";
  if (num >= 1000) return (num / 1000).toFixed(1) + "K";
  return String(num || 0);
}

function parseTokenPayload() {
  const token = localStorage.getItem("token") || "";
  if (!token) return null;
  try {
    const payload = JSON.parse(atob(token.split(".")[1]));
    currentUserId = payload.id || "";
    currentUsername = payload.username || localStorage.getItem("username") || "User";
    return payload;
  } catch (_) {
    return null;
  }
}

// -----------------------------------------------------------------------------
// REAL WALLET, COIN BALANCES & GIFT TRANSACTIONS
// -----------------------------------------------------------------------------

async function verifyPaystackReturn() {
  const params = new URLSearchParams(window.location.search);
  const reference = params.get("reference");
  if (!reference) return;

  const token = localStorage.getItem("token") || "";
  if (!token) return;

  try {
    const res = await fetch("/api/wallet/verify/" + encodeURIComponent(reference), {
      headers: { "Authorization": "Bearer " + token }
    });
    const data = await res.json();

    if (res.ok && data.credited) {
      await fetchWalletBalance();
      alert("Payment verified successfully. Your coins have been credited.");
    } else {
      alert(data.message || "Payment is not yet verified. Please check your wallet.");
    }
  } catch (err) {
    alert("Unable to verify payment right now. Please check your wallet shortly.");
  } finally {
    params.delete("reference");
    params.delete("trxref");
    const cleanUrl = window.location.pathname +
      (params.toString() ? "?" + params.toString() : "") +
      window.location.hash;
    window.history.replaceState({}, document.title, cleanUrl);
  }
}

async function fetchWalletBalance() {
  const token = localStorage.getItem("token") || "";
  if (!token) return;

  try {
    const res = await fetch("/api/wallet/", {
      headers: { "Authorization": "Bearer " + token }
    });
    if (!res.ok) return;
    const data = await res.json();
    userCoins = Number(data.wallet && data.wallet.coins || 0);
    const balance = $("userCoinBalance");
    if (balance) balance.textContent = userCoins.toLocaleString();
  } catch (err) {
    console.error("Wallet balance refresh failed:", err);
  }
}

async function fetchPackagesAndGifts() {
  const token = localStorage.getItem("token") || "";
  if (!token) return;

  try {
    const res = await fetch("/api/wallet/packages");
    const data = await res.json();
    coinPackages = data.packages || [];
    renderCoinPackages();

    if (socket && socket.connected) {
      socket.emit("getLiveGiftCatalog");
    }
    await fetchWalletBalance();
  } catch (err) {
    console.error("Failed to load wallet packages:", err);
  }
}

function renderGiftGrid() {
  const container = $("giftItemsContainer");
  if (!container) return;

  const sections = [
    { id: "popular", label: "Popular" },
    { id: "premium", label: "Premium" },
    { id: "luxury", label: "Luxury" }
  ];

  const grouped = {
    popular: [],
    premium: [],
    luxury: []
  };

  giftCatalog.forEach(gift => {
    const cost = Number(gift.coins || gift.cost || 0);
    let category = gift.category;

    if (!grouped[category]) {
      category = cost >= 2500 ? "luxury" :
        cost >= 100 ? "premium" : "popular";
    }

    grouped[category].push(gift);
  });

  container.innerHTML = `
    <div class="gift-section-tabs" role="tablist" aria-label="Gift categories">
      ${sections.map((section, index) => `
        <button type="button"
          class="gift-section-tab${index === 0 ? " active" : ""}"
          data-gift-tab="${section.id}"
          role="tab"
          aria-selected="${index === 0}">
          ${section.label}
        </button>
      `).join("")}
    </div>
    <div class="gift-pages">
      ${sections.map(section => `
        <div class="gift-page" data-gift-page="${section.id}" role="tabpanel">
        </div>
      `).join("")}
    </div>
  `;

  const pages = container.querySelector(".gift-pages");

  sections.forEach(section => {
    const page = container.querySelector(
      `[data-gift-page="${section.id}"]`
    );

    (grouped[section.id] || []).forEach(gift => {
      const cost = Number(gift.coins || gift.cost || 0);
      const card = document.createElement("div");

      card.className = "gift-card";
      card.dataset.giftId = gift.id;
      card.dataset.cost = String(cost);
      card.innerHTML = `
        <div class="gift-emoji">${escapeText(gift.emoji || "🎁")}</div>
        <div class="gift-name">${escapeText(gift.name || "Gift")}</div>
        <div class="gift-cost">${cost.toLocaleString()} Coins</div>
      `;

      card.addEventListener("click", () => sendRealGift(gift.id, cost));
      page.appendChild(card);
    });
  });

  const tabs = [...container.querySelectorAll("[data-gift-tab]")];

  function activateSection(index) {
    tabs.forEach((tab, i) => {
      const active = i === index;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    });
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => {
      const page = container.querySelector(
        `[data-gift-page="${sections[index].id}"]`
      );

      if (page) {
        pages.scrollTo({
          left: page.offsetLeft - pages.offsetLeft,
          behavior: "smooth"
        });
      }

      activateSection(index);
    });
  });

  pages.addEventListener("scroll", () => {
    const index = Math.max(0, Math.min(
      sections.length - 1,
      Math.round(pages.scrollLeft / pages.clientWidth)
    ));
    activateSection(index);
  }, { passive: true });
}

function renderCoinPackages() {
  const grid = $("coinPackagesGrid");
  if (!grid) return;
  grid.innerHTML = "";

  coinPackages.forEach(pkg => {
    const card = document.createElement("div");
    card.className = "package-card" + (pkg.popular ? " popular" : "");
    const amount = Number(pkg.naira || pkg.price || 0);
    card.innerHTML = `
      <div class="package-coins">🪙 ${Number(pkg.coins || 0).toLocaleString()}</div>
      <div class="package-price">₦${amount.toLocaleString()}</div>
    `;
    card.addEventListener("click", () => purchaseCoinPackage(pkg.id));
    grid.appendChild(card);
  });
}

async function purchaseCoinPackage(packageId) {
  const token = localStorage.getItem("token") || "";
  if (!token) return alert("Please sign in first.");

  try {
    const res = await fetch("/api/wallet/initialize", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + token
      },
      body: JSON.stringify({ packageId })
    });
    const data = await res.json();

    if (!res.ok || !data.authorizationUrl) {
      return alert(data.message || "Unable to start payment.");
    }

    window.location.href = data.authorizationUrl;
  } catch (err) {
    alert("Could not start secure payment. Please try again.");
  }
}

async function sendRealGift(giftId, cost) {
  if (userCoins < cost) {
    openRechargeModal();
    return;
  }

  if (!socket || !socket.connected || !currentRoom) {
    return alert("Connect to the LIVE room before sending a gift.");
  }

  socket.emit("sendLiveGift", {
    giftId,
    recipientId: currentRoom.hostId
  }, res => {
    if (!res || !res.ok) {
      if (res && /not enough|insufficient/i.test(res.message || "")) {
        openRechargeModal();
      }
      return alert((res && res.message) || "Gift could not be sent.");
    }

    closeGiftSheet();
    fetchWalletBalance();
  });
}

const benedictGiftStreaks = new Map();

function triggerGiftBanner(sender, giftName, giftEmoji, giftId, coins, avatar, senderId, recipientName) {
  const fly = $("giftFlyContainer");
  if (!fly) return;

  const value = Number(coins) || 0;
  const catalogGift = Array.isArray(giftCatalog)
    ? giftCatalog.find(gift => String(gift.id) === String(giftId || ""))
    : null;
  const category = String(catalogGift && catalogGift.category || "").toLowerCase();

  if (category === "premium" || category === "luxury") {
    if (window.BenedictGiftRenderer &&
        typeof window.BenedictGiftRenderer.play === "function") {
      window.BenedictGiftRenderer.play({
        sender: sender || "BENEDICT Member",
        recipient: recipientName || "",
        giftName: giftName || "A special gift",
        emoji: giftEmoji || "🎁",
        giftId: String(giftId || ""),
        coins: value,
        category,
        senderAvatar: avatar || ""
      });
    } else {
      console.error("[BENEDICT LIVE] Cinematic renderer unavailable for:", giftId);
    }
    return;
  }

  // Compact popular and premium gift streaks.
  const tier = value >= 1000 ? "premium" : "popular";
  const key = `${senderId || sender || "member"}:${giftId || giftName || "gift"}`;
  const now = Date.now();
  let streak = benedictGiftStreaks.get(key);

  if (!streak || now - streak.lastAt > 2200 || !streak.banner.isConnected) {
    const banner = document.createElement("div");
    banner.className = `gift-banner gift-banner--streak gift-banner--${tier}`;
    banner.dataset.comboKey = key;

    if (avatar) {
      const image = document.createElement("img");
      image.className = "gift-banner-avatar";
      image.alt = "";
      image.src = avatar;
      image.onerror = () => {
        const fallback = document.createElement("span");
        fallback.className = "gift-banner-avatar-fallback";
        fallback.textContent = "👤";
        image.replaceWith(fallback);
      };
      banner.appendChild(image);
    } else {
      const fallback = document.createElement("span");
      fallback.className = "gift-banner-avatar-fallback";
      fallback.textContent = "👤";
      banner.appendChild(fallback);
    }

    const info = document.createElement("div");
    info.className = "gift-banner-info";

    const username = document.createElement("strong");
    username.className = "gift-banner-user";
    username.textContent = sender || "BENEDICT Member";

    const action = document.createElement("span");
    action.className = "gift-banner-action";
    action.textContent = `Sent ${giftName || "a gift"}`;

    const cost = document.createElement("small");
    cost.className = "gift-banner-cost";
    cost.textContent = `· ${value.toLocaleString()} Coins`;

    info.append(username, action, cost);

    const icon = document.createElement("div");
    icon.className = "gift-banner-icon";
    icon.textContent = giftEmoji || "🎁";

    const combo = document.createElement("strong");
    combo.className = "gift-banner-combo";
    combo.textContent = "x1";

    banner.append(info, icon, combo);
    fly.appendChild(banner);

    streak = { banner, count: 1, lastAt: now, timer: null };
    benedictGiftStreaks.set(key, streak);
  } else {
    streak.count += 1;
    streak.lastAt = now;

    const combo = streak.banner.querySelector(".gift-banner-combo");
    if (combo) {
      combo.textContent = `x${streak.count}`;
      combo.classList.remove("gift-combo-pop");
      void combo.offsetWidth;
      combo.classList.add("gift-combo-pop");
    }
  }

  if (streak.timer) clearTimeout(streak.timer);

  streak.timer = setTimeout(() => {
    streak.banner.classList.add("gift-banner--leaving");
    setTimeout(() => {
      streak.banner.remove();
      benedictGiftStreaks.delete(key);
    }, 500);
  }, 2800);
}
window.triggerGiftBanner = triggerGiftBanner;


// -----------------------------------------------------------------------------
// STAGE & 9 MULTI-GUEST LAYOUT ENGINE (REAL PARTICIPANTS)
// -----------------------------------------------------------------------------

const LAYOUT_CAPACITIES = {
  "grid-9": 9,
  "grid-6": 6,
  "grid-4": 4,
  "grid-3": 3,
  "panel": 9,
  "spotlight": 5,
  "battle": 2,
  "top-bottom": 2,
  "solo": 1
};

function determineEffectiveMode() {
  const stageWrapper = $("stageWrapper");
  if (!stageWrapper) return;

  // Solo mode if current layout is 'solo' OR if there are zero connected guests
  const isSolo = currentLayout === "solo";

  if (isSolo) {
    stageWrapper.classList.remove("mode-guests");
    stageWrapper.classList.add("mode-solo");
  } else {
    stageWrapper.classList.remove("mode-solo");
    stageWrapper.classList.add("mode-guests");
  }

  if (currentLayout === "battle" && connectedGuests.length > 0) {
    $("broadcastSection").classList.add("pk-active");
  } else {
    $("broadcastSection").classList.remove("pk-active");
  }
}

function setLayout(layoutName, emitChange = false) {
  if (!LAYOUT_CAPACITIES[layoutName]) layoutName = "grid-9";
  currentLayout = layoutName;

  determineEffectiveMode();

  const stageGrid = $("stageGrid");
  if (stageGrid) {
    stageGrid.className = "stage-grid layout-" + currentLayout;
  }

  document.querySelectorAll(".layout-card").forEach(card => {
    if (card.dataset.layout === currentLayout) {
      card.classList.add("selected");
    } else {
      card.classList.remove("selected");
    }
  });

  renderStageTiles();

  if (emitChange && isHost && socket && currentRoom) {
    const serverLayouts = {
      "solo": "full-screen",
      "panel": "fluid-panel",
      "grid-3": "fluid-grid",
      "grid-9": "fixed-grid",
      "grid-4": "fixed-panel",
      "grid-6": "side-by-side",
      "spotlight": "spotlight",
      "battle": "roundtable-1",
      "top-bottom": "roundtable-2"
    };
    socket.emit("setLiveLayout", {
      mode: serverLayouts[currentLayout] || "fixed-grid"
    });
  }
}

function renderStageTiles() {
  const stageGrid = $("stageGrid");
  if (!stageGrid) return;

  stageGrid.innerHTML = "";
  participantTileMap.clear();

  const capacity = LAYOUT_CAPACITIES[currentLayout] || 9;

  // Slot 0: Always the HOST
  const hostSlot = createHostTile();
  stageGrid.appendChild(hostSlot);
  if (currentRoom) {
    participantTileMap.set(String(currentRoom.hostId), 0);
  }

  // If in Solo layout, render only the host
  if (capacity === 1) {
    rebindParticipantMedia();
    return;
  }

  // Keep accepted guests in their requested seats; fill legacy guests into free seats.
  const guestsBySeat = new Map();
  const unassignedGuests = [];
  connectedGuests.forEach(guest => {
    const seat = Number(guest.seatIndex);
    if (seat >= 1 && seat < capacity && !guestsBySeat.has(seat)) {
      guestsBySeat.set(seat, guest);
    } else {
      unassignedGuests.push(guest);
    }
  });
  for (let slotIndex = 1; slotIndex < capacity; slotIndex++) {
    if (!guestsBySeat.has(slotIndex) && unassignedGuests.length) {
      guestsBySeat.set(slotIndex, unassignedGuests.shift());
    }
    const guest = guestsBySeat.get(slotIndex);
    if (guest) {
      const guestTile = createGuestTile(guest, slotIndex);
      stageGrid.appendChild(guestTile);
      participantTileMap.set(String(guest.userId), slotIndex);
    } else {
      stageGrid.appendChild(createEmptyTile(slotIndex));
    }
  }

  rebindParticipantMedia();
}

function createHostTile() {
  const tile = document.createElement("div");
  tile.className = "tile-slot";
  tile.dataset.slot = "0";
  tile.id = "tile_slot_0";

  // Dedicated video element
  const videoEl = document.createElement("video");
  videoEl.id = "video_slot_0";
  videoEl.autoplay = true;
  videoEl.playsInline = true;
  videoEl.muted = isHost; // Host mutes local video playback
  videoEl.style.display = "none";
  tile.appendChild(videoEl);

  // Dedicated avatar fallback
  const avatar = document.createElement("div");
  avatar.className = "tile-avatar-center";
  avatar.id = "avatar_slot_0";
  const hostDisplayName = currentRoom
    ? (currentRoom.hostName || currentRoom.hostUsername || "BENEDICT Host")
    : "BENEDICT Host";
  avatar.textContent = hostDisplayName.trim().charAt(0).toUpperCase() || "B";
  tile.appendChild(avatar);

  // Top-left Host Badge
  const badgeWrap = document.createElement("div");
  badgeWrap.className = "tile-badge-top-left";
  badgeWrap.innerHTML = '<span class="tile-host-tag">Host</span>';
  tile.appendChild(badgeWrap);

  // Bottom Diamond Icon
  const diamond = document.createElement("span");
  diamond.className = "tile-diamond-icon";
  diamond.textContent = "💎";
  tile.appendChild(diamond);

  return tile;
}


let activeGuestTileControl = null;

function ensureGuestTileControlSheet() {
  if (document.getElementById("guestTileControlsBackdrop")) return;

  const style = document.createElement("style");
  style.id = "guestTileControlsStyles";
  style.textContent = `
    #guestTileControlsBackdrop { z-index:10080; }
    #guestTileControlsBackdrop .gtc-sheet {
      width:100%; box-sizing:border-box; padding:18px 18px
      calc(24px + env(safe-area-inset-bottom)); color:#fff;
      background:#151515; border-top:1px solid rgba(212,175,55,.5);
      border-radius:24px 24px 0 0; max-height:82vh; overflow-y:auto;
    }
    .gtc-heading { display:flex; align-items:center; gap:12px; min-width:0; }
    .gtc-avatar {
      width:48px; height:48px; flex:0 0 48px; border-radius:50%;
      display:grid; place-items:center; background:#302719;
      border:1px solid #c9a448; color:#f3d47b; font-size:20px; font-weight:800;
    }
    .gtc-identity { flex:1; min-width:0; }
    .gtc-name { font-size:16px; font-weight:800; overflow-wrap:anywhere; }
    .gtc-subtitle { color:#aaa; font-size:12px; margin-top:3px; }
    .gtc-close {
      border:0; background:#292929; color:#ddd; border-radius:50%;
      width:36px; height:36px; font-size:20px;
    }
    .gtc-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; margin:22px 0 16px; }
    .gtc-action {
      min-height:82px; border:1px solid #383838; border-radius:15px;
      background:#222; color:#fff; display:flex; flex-direction:column;
      align-items:center; justify-content:center; gap:8px; font-size:13px;
      font-weight:700; padding:10px 5px;
    }
    .gtc-action .gtc-icon { font-size:23px; }
    .gtc-action:active { border-color:#d6b34f; background:#302819; }
    .gtc-danger {
      width:100%; border:1px solid rgba(220,80,80,.45); border-radius:14px;
      padding:14px; background:#291919; color:#ff9c9c; font-weight:800;
    }
    .gtc-divider { border:0; border-top:1px solid #333; margin:14px 0; }
  `;
  document.head.appendChild(style);

  const backdrop = document.createElement("div");
  backdrop.id = "guestTileControlsBackdrop";
  backdrop.className = "live-sheet-backdrop";
  backdrop.innerHTML = `
    <section class="gtc-sheet" role="dialog" aria-modal="true"
      aria-labelledby="gtcGuestName">
      <div class="sheet-handle"></div>
      <div class="gtc-heading">
        <div class="gtc-avatar" id="gtcGuestAvatar">G</div>
        <div class="gtc-identity">
          <div class="gtc-name" id="gtcGuestName">Guest</div>
          <div class="gtc-subtitle" id="gtcGuestSubtitle">LIVE stage controls</div>
        </div>
        <button class="gtc-close" id="gtcClose" type="button" aria-label="Close">×</button>
      </div>
      <div class="gtc-grid" id="gtcActions"></div>
      <div id="gtcFooter"></div>
    </section>`;
  document.body.appendChild(backdrop);

  const close = () => {
    backdrop.classList.remove("open");
    activeGuestTileControl = null;
  };

  document.getElementById("gtcClose").addEventListener("click", close);
  backdrop.addEventListener("click", event => {
    if (event.target === backdrop) close();
  });

  document.getElementById("gtcActions").addEventListener("click", async event => {
    const button = event.target.closest("[data-gtc-action]");
    if (!button) return;

    const action = button.dataset.gtcAction;
    const guest = activeGuestTileControl;
    if (!guest) return;

    if (action === "camera" || action === "microphone") {
      if (isHost || !isApprovedGuest || !liveRoom || !liveRoom.localParticipant) return;

      const isCamera = action === "camera";
      const previous = isCamera ? cameraEnabled : micEnabled;
      const next = !previous;

      try {
        if (isCamera) {
          await liveRoom.localParticipant.setCameraEnabled(next);
          cameraEnabled = next;
        } else {
          await liveRoom.localParticipant.setMicrophoneEnabled(next);
          micEnabled = next;
          const dockMic = $("dockMicBtn");
          if (dockMic) {
            dockMic.textContent = next ? "🎤" : "🔇";
            dockMic.classList.toggle("active", !next);
          }
        }

        if (isCamera) renderStageTiles();
        openGuestSelfControls(guest);
      } catch (_) {
        alert("Could not change that device setting. Please try again.");
      }
      return;
    }

    if (action === "beautify") {
      const effectButton =
        document.getElementById("beautifyBtn") ||
        document.getElementById("beautifyButton");

      if (effectButton) effectButton.click();
      else alert("Beautify controls are not available in this LIVE session.");
      return;
    }

    if (action === "mute" && isHost) {
      if (typeof window.__muteGuest === "function") {
        window.__muteGuest(guest.userId, !guest.muted);
      }
      close();
      return;
    }

    if (action === "remove" && isHost) {
      if (!confirm("Remove this guest from the LIVE stage?")) return;
      if (typeof window.__kickGuest === "function") {
        window.__kickGuest(guest.userId);
      }
      close();
    }
  });

  document.getElementById("gtcFooter").addEventListener("click", event => {
    if (!event.target.closest("[data-gtc-disconnect]")) return;
    if (isHost || !isApprovedGuest || !socket) return;
    close();
    socket.emit("leaveLiveRoom", () => {
      hideRoom();
      socket.emit("getLiveRooms");
    });
  });
}

function showGuestTileControlSheet(guest, mode) {
  ensureGuestTileControlSheet();
  activeGuestTileControl = guest;

  const backdrop = $("guestTileControlsBackdrop");
  const name = String(guest.username || "Guest");
  $("gtcGuestName").textContent = name;
  $("gtcGuestAvatar").textContent = name.charAt(0).toUpperCase();
  $("gtcGuestSubtitle").textContent =
    mode === "host" ? "Host controls" : "Your stage controls";

  const actions = $("gtcActions");
  const footer = $("gtcFooter");

  if (mode === "host") {
    actions.innerHTML = `
      <button class="gtc-action" type="button" data-gtc-action="mute">
        <span class="gtc-icon">${guest.muted ? "🎤" : "🔇"}</span>
        <span>${guest.muted ? "Unmute" : "Mute"}</span>
      </button>
      <button class="gtc-action" type="button" data-gtc-action="remove">
        <span class="gtc-icon">✕</span><span>Remove guest</span>
      </button>`;
    footer.innerHTML = "";
  } else {
    actions.innerHTML = `
      <button class="gtc-action" type="button" data-gtc-action="camera">
        <span class="gtc-icon">${cameraEnabled ? "📷" : "🚫"}</span>
        <span>${cameraEnabled ? "Turn camera off" : "Turn camera on"}</span>
      </button>
      <button class="gtc-action" type="button" data-gtc-action="microphone">
        <span class="gtc-icon">${micEnabled ? "🎤" : "🔇"}</span>
        <span>${micEnabled ? "Mute microphone" : "Unmute microphone"}</span>
      </button>
      <button class="gtc-action" type="button" data-gtc-action="beautify">
        <span class="gtc-icon">✧</span><span>Modify</span>
      </button>`;
    footer.innerHTML = `
      <hr class="gtc-divider">
      <button class="gtc-danger" type="button" data-gtc-disconnect>
        Disconnect from stage
      </button>`;
  }

  backdrop.classList.add("open");
}

function openGuestSelfControls(guest) {
  if (isHost || !isApprovedGuest) return;
  showGuestTileControlSheet(guest, "self");
}

function openHostGuestControls(guest) {
  if (!isHost) return;
  showGuestTileControlSheet(guest, "host");
}

function createGuestTile(guest, slotIndex) {
  const tile = document.createElement("div");
  tile.className = "tile-slot";
  tile.dataset.slot = String(slotIndex);
  tile.id = "tile_slot_" + slotIndex;

  const isCurrentMe = String(guest.userId) === String(currentUserId);

  const videoEl = document.createElement("video");
  videoEl.id = "video_slot_" + slotIndex;
  videoEl.autoplay = true;
  videoEl.playsInline = true;
  videoEl.muted = isCurrentMe;
  videoEl.style.display = "none";
  tile.appendChild(videoEl);

  const avatar = document.createElement("div");
  avatar.className = "tile-avatar-center";
  avatar.id = "avatar_slot_" + slotIndex;
  avatar.textContent = (guest.username || "Guest").charAt(0).toUpperCase();
  tile.appendChild(avatar);

  const badgeWrap = document.createElement("div");
  badgeWrap.className = "tile-badge-top-left";
  badgeWrap.innerHTML = `<span class="tile-level-badge">★1</span>`;
  tile.appendChild(badgeWrap);

  const namePill = document.createElement("div");
  namePill.className = "tile-name-pill";
  namePill.innerHTML = `
    <span class="tile-name-text">${escapeText(isCurrentMe ? "You" : (guest.username || "Guest"))}</span>
    ${guest.muted ? '<span class="tile-mic-status">🔇</span>' : ''}
  `;
  tile.appendChild(namePill);

  tile.addEventListener("click", event => {
    if (event.target.closest("button, a, input")) return;

    if (isCurrentMe) {
      if (isApprovedGuest) openGuestSelfControls(guest);
      return;
    }

    if (isHost) openHostGuestControls(guest);
  });

  return tile;
}

function createEmptyTile(slotIndex) {
  const tile = document.createElement("div");
  tile.className = "tile-slot tile-empty";
  tile.dataset.slot = String(slotIndex);
  tile.id = "tile_slot_" + slotIndex;

  const isPending = !isHost && pendingGuestSeatIndex === slotIndex;
  if (isPending) tile.classList.add("is-requesting");
  tile.innerHTML = `
    <div class="tile-empty-plus">${isPending ? "✓" : "+"}</div>
    <div class="tile-empty-text">${isPending ? "Request Sent" : (isHost ? "Invite" : "Join")}</div>
  `;

  tile.addEventListener("click", () => {
    if (isHost) openLayoutSheet();
    else if (!pendingGuestSeatIndex) requestToJoinAsGuest(slotIndex);
  });
  return tile;
}

// -----------------------------------------------------------------------------
// LIVEKIT TRACK MAPPING TO TILES (NO GLOBAL DUMPING)
// -----------------------------------------------------------------------------

function rebindParticipantMedia() {
  if (!liveRoom) return;

  // 1. Host local media
  if (isHost) {
    const videoEl = $("video_slot_0");
    const avatarEl = $("avatar_slot_0");
    const localVideoTrack = localTracks.find(t => t.kind === "video");
    if (localVideoTrack && videoEl && cameraEnabled) {
      localVideoTrack.attach(videoEl);
      videoEl.style.display = "block";
      if (avatarEl) avatarEl.style.display = "none";
    }
  }

  // 2. Approved guest local media
  if (isApprovedGuest) {
    const mySlot = participantTileMap.get(String(currentUserId));
    if (mySlot !== undefined) {
      const videoEl = $("video_slot_" + mySlot);
      const avatarEl = $("avatar_slot_" + mySlot);
      const localVideoTrack = localTracks.find(t => t.kind === "video");
      if (localVideoTrack && videoEl && cameraEnabled) {
        localVideoTrack.attach(videoEl);
        videoEl.style.display = "block";
        if (avatarEl) avatarEl.style.display = "none";
      }
    }
  }

  // 3. Remote participants (host or guests)
  if (liveRoom.remoteParticipants) {
    liveRoom.remoteParticipants.forEach(participant => {
      attachParticipantTracksToSlot(participant);
    });
  }
}

function attachParticipantTracksToSlot(participant) {
  const identity = String(participant.identity);
  const slotIndex = participantTileMap.get(identity);
  if (slotIndex === undefined) return;

  const videoEl = $("video_slot_" + slotIndex);
  const avatarEl = $("avatar_slot_" + slotIndex);

  participant.trackPublications.forEach(pub => {
    if (pub.track) {
      if (pub.track.kind === "video" && videoEl) {
        pub.track.attach(videoEl);
        videoEl.style.display = "block";
        if (avatarEl) avatarEl.style.display = "none";
      } else if (pub.track.kind === "audio") {
        // Ensure audio plays
        const audioEl = document.createElement("audio");
        audioEl.autoplay = true;
        pub.track.attach(audioEl);
      }
    }
  });
}

// -----------------------------------------------------------------------------
// LIVE COMMENTS STREAM
// -----------------------------------------------------------------------------

function addComment(author, message, isSystem = false, badgeText = "★1") {
  const scroll = $("commentsScroll");
  if (!scroll) return;

  const item = document.createElement("div");
  item.className = "comment-item" + (isSystem ? " comment-system" : "");

  if (isSystem) {
    item.textContent = message;
  } else {
    item.innerHTML = `
      <span class="comment-badge">${escapeText(badgeText)}</span>
      <span class="comment-username">${escapeText(author)}</span>
      <span class="comment-text">${escapeText(message)}</span>
    `;
  }

  scroll.appendChild(item);
  scroll.scrollTop = scroll.scrollHeight;
}

// -----------------------------------------------------------------------------
// REAL GUEST REQUESTS & CO-HOST MANAGEMENT
// -----------------------------------------------------------------------------

function requestToJoinAsGuest(seatIndex, onResult) {
  if (isHost || pendingGuestSeatIndex) {
    if (typeof onResult === "function") onResult(false, { message: "A request is already pending." });
    return;
  }
  if (!socket || !socket.connected || !currentRoom) {
    if (typeof onResult === "function") onResult(false, { message: "Please connect to the LIVE stream." });
    else alert("Please connect to live stream.");
    return;
  }
  if (!Number.isInteger(Number(seatIndex))) {
    const capacity = LAYOUT_CAPACITIES[currentLayout] || 9;
    const occupied = new Set(connectedGuests.map(g => Number(g.seatIndex)).filter(n => Number.isInteger(n) && n > 0));
    seatIndex = 1;
    while (seatIndex < capacity && occupied.has(seatIndex)) seatIndex++;
    if (seatIndex >= capacity) {
      if (typeof onResult === "function") onResult(false, { message: "There are no empty guest seats." });
      else alert("There are no empty guest seats.");
      return;
    }
  }
  pendingGuestSeatIndex = Number(seatIndex);
  renderStageTiles();
  socket.emit("requestLiveGuest", {
    roomId: currentRoom.id,
    seatIndex: pendingGuestSeatIndex
  }, res => {
    if (!res || !res.ok) {
      pendingGuestSeatIndex = null;
      renderStageTiles();
      if (typeof onResult === "function") onResult(false, res || {});
      else alert((res && res.message) || "Could not request guest seat.");
      return;
    }
    if (typeof onResult === "function") onResult(true, res);
  });
}


function ensureGuestRequestPromptStyles() {
  if (document.getElementById("benedictGuestRequestPromptStyles")) return;
  const style = document.createElement("style");
  style.id = "benedictGuestRequestPromptStyles";
  style.textContent = `
    #benedictGuestRequestPrompt {
      position:absolute; z-index:95; top:76px; left:12px; right:12px;
      max-width:360px; margin:0 auto; padding:8px;
      color:#f8f3e8; background:rgba(13,13,13,.96);
      border:1px solid rgba(212,175,55,.72); border-radius:13px;
      box-shadow:0 12px 38px rgba(0,0,0,.55);
      animation:benedictGuestPromptIn .22s ease-out;
    }
    #benedictGuestRequestPrompt .bgr-head {display:flex;align-items:center;gap:8px}
    #benedictGuestRequestPrompt .bgr-avatar {
      width:36px;height:36px;border-radius:50%;object-fit:cover;
      background:#292319;border:1px solid #d4af37;flex:none;
    }
    #benedictGuestRequestPrompt .bgr-info {min-width:0;flex:1}
    #benedictGuestRequestPrompt .bgr-name {font-weight:700;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #benedictGuestRequestPrompt .bgr-user {font-size:11px;color:#b9ad91;margin-top:3px}
    #benedictGuestRequestPrompt .bgr-seat {font-size:11px;color:#e5c66a;white-space:nowrap}
    #benedictGuestRequestPrompt .bgr-message {font-size:11px;color:#d7d0c1;margin:4px 0}
    #benedictGuestRequestPrompt .bgr-actions {display:flex;gap:6px}
    #benedictGuestRequestPrompt button {
      flex:1;border-radius:8px;padding:7px 6px;font-weight:700;
      border:1px solid #d4af37;background:#d4af37;color:#17130a;
    }
    #benedictGuestRequestPrompt button.bgr-decline {
      background:#211a18;color:#ffb6a9;border-color:#70443c;
    }
    #benedictGuestRequestPrompt .bgr-time {font-size:11px;color:#e5c66a;text-align:right;margin-top:7px}
    #benedictGuestRequestPrompt .bgr-track {height:3px;background:#403824;border-radius:4px;overflow:hidden;margin-top:5px}
    #benedictGuestRequestPrompt .bgr-fill {height:100%;width:100%;background:#d4af37;transform-origin:left}
    @keyframes benedictGuestPromptIn {from{opacity:0;transform:translateY(-9px)}to{opacity:1;transform:translateY(0)}}
  `;
  document.head.appendChild(style);
}

function closeGuestRequestPrompt(userId) {
  if (userId && guestRequestPromptUserId && String(userId) !== String(guestRequestPromptUserId)) return;
  if (guestRequestPromptTimer) clearInterval(guestRequestPromptTimer);
  guestRequestPromptTimer = null;
  guestRequestPromptUserId = null;
  const card = document.getElementById("benedictGuestRequestPrompt");
  if (card) card.remove();
}

function showNextGuestRequestPrompt() {
  if (!isHost || guestRequestPromptUserId) return;
  const req = guestRequests[0];
  if (!req) return;
  const section = $("broadcastSection");
  if (!section) return;

  ensureGuestRequestPromptStyles();
  closeGuestRequestPrompt();
  guestRequestPromptUserId = req.userId;

  const card = document.createElement("div");
  card.id = "benedictGuestRequestPrompt";
  const avatar = req.avatar
    ? `<img class="bgr-avatar" src="${escapeText(req.avatar)}" alt="">`
    : `<div class="bgr-avatar" style="display:grid;place-items:center;color:#e5c66a;font-size:18px;">${escapeText((req.name || "B").slice(0,1).toUpperCase())}</div>`;
  card.innerHTML = `
    <div class="bgr-head">
      ${avatar}
      <div class="bgr-info">
        <div class="bgr-name">${escapeText(req.name || "BENEDICT Member")}</div>
        <div class="bgr-user">@${escapeText(req.username || "member")}</div>
      </div>
      <div class="bgr-seat">Seat #${Number(req.seatIndex) || 1}</div>
    </div>
    <div class="bgr-message">Wants to join your LIVE stage</div>
    <div class="bgr-actions">
      <button type="button" class="bgr-decline" id="bgrDecline">Decline</button>
      <button type="button" id="bgrAccept">Accept</button>
    </div></div>
  `;
  section.appendChild(card);
  card.querySelector("#bgrAccept").addEventListener("click", () => window.__approveGuest(req.userId));
  card.querySelector("#bgrDecline").addEventListener("click", () => window.__rejectGuest(req.userId));
}

function renderGuestManagement() {
  const list = $("guestManagementList");
  const reqList = $("guestRequestsList");
  const viewerList = $("liveViewerList");
  if (!list || !reqList || !viewerList) return;

  const viewerHeading = $("liveViewerHeading");
  if (viewerHeading) {
    const total = Number(currentRoom && currentRoom.viewerCount) || 0;
    const watching = Math.max(0, total - (isHost ? 1 : 0));
    viewerHeading.textContent = `Watching (${watching})`;
  }

  const personRow = (person, status, actions = "") => {
    const avatar = person.avatar
      ? `<img class="guest-panel-avatar" src="${escapeText(person.avatar)}" alt="">`
      : `<div class="guest-panel-avatar">${escapeText((person.username || person.name || "B").slice(0,1).toUpperCase())}</div>`;
    const label = person.username || person.name || "BENEDICT Member";
    return `<div class="guest-panel-row">
      <div class="guest-panel-person">
        ${avatar}
        <div style="min-width:0;">
          <div class="guest-panel-name">${escapeText(label)}</div>
          <div class="guest-panel-sub">${escapeText(status)}</div>
        </div>
      </div>
      <div class="guest-panel-actions">${actions}</div>
    </div>`;
  };

  list.innerHTML = connectedGuests.length
    ? connectedGuests.map(g => personRow(
        g, g.muted ? "On stage · Mic muted" : "On stage · Connected",
        isHost ? `
          <button type="button" class="lobby-btn" style="padding:4px 8px;font-size:11px;"
            onclick="window.__muteGuest('${g.userId}', ${!g.muted})">${g.muted ? "Unmute" : "Mute"}</button>
          <button type="button" class="lobby-btn" style="padding:4px 8px;font-size:11px;border-color:#ff3b30;color:#ff3b30;"
            onclick="window.__kickGuest('${g.userId}')">Remove</button>` : ""
      )).join("")
    : '<div class="guest-panel-empty">No guests on stage yet.</div>';

  reqList.innerHTML = "";
  if (isHost && guestRequests.length) {
    reqList.innerHTML = guestRequests.map(req => personRow(
      req, "Requesting a guest seat",
      `<button type="button" class="lobby-btn primary" style="padding:5px 9px;font-size:11px;"
        onclick="window.__approveGuest('${req.userId}')">Accept</button>
       <button type="button" class="lobby-btn" style="padding:5px 8px;font-size:11px;border-color:#ff3b30;color:#ff3b30;"
        onclick="window.__rejectGuest('${req.userId}')">Decline</button>`
    )).join("");
  } else {
    reqList.innerHTML = isHost
      ? '<div class="guest-panel-empty">No pending requests.</div>'
      : '<div class="guest-panel-empty">Guest requests are managed by the host.</div>';
  }

  viewerList.innerHTML = connectedViewers.length
    ? connectedViewers.map(v => personRow(v, "Watching LIVE", isHost ? `
        <button type="button" class="lobby-btn" style="padding:4px 8px;font-size:11px;"
          onclick="window.__inviteViewer('${v.userId}')">Invite</button>` : "")).join("")
    : '<div class="guest-panel-empty">No viewers listed yet.</div>';
}

window.__muteGuest = (userId, muted) => {
  if (!isHost || !socket) return;
  socket.emit("liveModerationAction", {
    action: muted ? "mute" : "unmute",
    targetUserId: userId
  }, res => {
    if (res && res.ok) {
      const g = connectedGuests.find(x => x.userId === userId);
      if (g) g.muted = res.muted;
      renderStageTiles();
      renderGuestManagement();
    }
  });
};

window.__kickGuest = (userId) => {
  if (!isHost || !socket) return;
  socket.emit("removeLiveGuest", { userId }, res => {
    if (res && res.ok) {
      connectedGuests = connectedGuests.filter(x => x.userId !== userId);
      determineEffectiveMode();
      renderStageTiles();
      renderGuestManagement();
    }
  });
};

window.__inviteViewer = (userId) => {
  if (!isHost || !socket) return;
  socket.emit("inviteLiveGuest", { userId }, res => {
    if (res && !res.ok) alert(res.message || "Could not invite viewer.");
  });
};

window.__approveGuest = (userId) => {
  if (!isHost || !socket) return;
  socket.emit("respondLiveGuestRequest", { userId, accept: true }, res => {
    if (res && res.ok) {
      guestRequests = guestRequests.filter(x => String(x.userId) !== String(userId));
      closeGuestRequestPrompt(userId);
      determineEffectiveMode();
      renderStageTiles();
      renderGuestManagement();
      showNextGuestRequestPrompt();
    } else if (res && res.message) {
      alert(res.message);
    }
  });
};

window.__rejectGuest = (userId) => {
  if (!isHost || !socket) return;
  socket.emit("respondLiveGuestRequest", { userId, accept: false }, res => {
    if (res && res.ok) {
      guestRequests = guestRequests.filter(x => String(x.userId) !== String(userId));
      closeGuestRequestPrompt(userId);
      renderGuestManagement();
      showNextGuestRequestPrompt();
    } else if (res && res.message) {
      alert(res.message);
    }
  });
};

// -----------------------------------------------------------------------------
// REAL LIVEKIT WEBRTC STREAMING INTEGRATION
// -----------------------------------------------------------------------------

function stopLocalMedia() {
  if (liveRoom) {
    const room = liveRoom;
    liveRoom = null;
    try { room.disconnect(); } catch (_) {}
  }

  localTracks.forEach(track => {
    try {
      track.detach();
      track.stop();
    } catch (_) {}
  });
  localTracks = [];

  cameraEnabled = true;
  micEnabled = true;
  $("dockMicBtn").classList.remove("active");
}

function setLiveConnectionStatus(message, visible = true) {
  const overlay = $("liveConnectionOverlay");
  const label = $("liveConnectionStatus");
  if (!overlay || !label) return;
  label.textContent = message || "";
  overlay.hidden = !visible;
}

async function startLocalMedia(studioStream = null) {
  if (!currentRoom || liveRoom) return;
  setLiveConnectionStatus("Connecting to BENEDICT LIVE…", true);

  const sdk = window.LiveKit;
  if (!sdk || !sdk.Room || !sdk.createLocalTracks) {
    console.warn("LiveKit client script unavailable; video streaming will be inactive.");
    return;
  }

  try {
    const response = await fetch("/api/live/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + (localStorage.getItem("token") || "")
      },
      body: JSON.stringify({ roomId: currentRoom.id })
    });

    const credentials = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(credentials.message || "Could not connect to the LIVE server.");
    }

    const room = new sdk.Room({
      adaptiveStream: true,
      dynacast: true
    });
    liveRoom = room;

    // Handle incoming remote tracks (never overwrite host tile blindly)
    room.on(sdk.RoomEvent.TrackSubscribed, (track, publication, participant) => {
      const identity = String(participant.identity);
      const slotIndex = participantTileMap.get(identity);
      if (slotIndex === undefined) return;

      if (track.kind === "video") {
        const videoEl = $("video_slot_" + slotIndex);
        const avatarEl = $("avatar_slot_" + slotIndex);
        if (videoEl) {
          track.attach(videoEl);
          videoEl.style.display = "block";
          if (avatarEl) avatarEl.style.display = "none";
        }
      } else if (track.kind === "audio") {
        const audioEl = document.createElement("audio");
        audioEl.autoplay = true;
        track.attach(audioEl);
      }
    });

    room.on(sdk.RoomEvent.TrackUnsubscribed, (track, publication, participant) => {
      const identity = String(participant.identity);
      const slotIndex = participantTileMap.get(identity);
      if (slotIndex === undefined) return;

      if (track.kind === "video") {
        const videoEl = $("video_slot_" + slotIndex);
        const avatarEl = $("avatar_slot_" + slotIndex);
        if (videoEl) {
          try { track.detach(videoEl); } catch (_) {}
          videoEl.style.display = "none";
          if (avatarEl) avatarEl.style.display = "flex";
        }
      }
    });

    // Real Active Speaker Detection via LiveKit
    room.on(sdk.RoomEvent.ActiveSpeakersChanged, (speakers) => {
      // Clear speaking glow on all slots
      document.querySelectorAll(".tile-slot").forEach(tile => {
        tile.classList.remove("speaking");
      });

      if (!Array.isArray(speakers)) return;

      speakers.forEach(speaker => {
        const identity = String(speaker.identity);
        const slot = participantTileMap.get(identity);
        if (slot !== undefined) {
          const tileEl = $("tile_slot_" + slot);
          if (tileEl) tileEl.classList.add("speaking");
        }
      });
    });

    await room.connect(credentials.serverUrl, credentials.token);

    // Publish Studio camera tracks directly when provided.
    // This reuses the existing camera stream instead of opening a second camera.
    const canPublish = isHost || isApprovedGuest;
    if (canPublish) {
      if (studioStream) {
        const mediaTracks = studioStream.getTracks();

        for (const mediaTrack of mediaTracks) {
          const source = mediaTrack.kind === "video"
            ? (sdk.Track?.Source?.Camera || "camera")
            : (sdk.Track?.Source?.Microphone || "microphone");

          const publication = await room.localParticipant.publishTrack(
            mediaTrack,
            { source }
          );

          if (publication && publication.track) {
            localTracks.push(publication.track);
          }
        }
      } else {
        // Existing guest camera path remains unchanged.
        localTracks = await sdk.createLocalTracks({
          audio: true,
          video: { facingMode: "user" }
        });

        for (const track of localTracks) {
          await room.localParticipant.publishTrack(track);
        }
      }

      rebindParticipantMedia();
    }
    setLiveConnectionStatus("", false);
  } catch (error) {
    console.error("LiveKit connection error:", error);
    try {
      if (liveRoom) liveRoom.disconnect();
    } catch (_) {}
    liveRoom = null;
    localTracks = [];
    throw error;
  }
}

// -----------------------------------------------------------------------------
// ROOM LIFECYCLE & NAVIGATION
// -----------------------------------------------------------------------------

function showRoom(room) {
  currentRoom = room;
  $("studioScreen").hidden = true;
  $("broadcastSection").hidden = false;

  const actualHostName = room.hostName || room.hostUsername ||
    (isHost ? currentUsername : "") || "BENEDICT Host";
  $("hostNameLabel").textContent = actualHostName;
  $("diamondCountLabel").textContent = formatNumber(Number(room.likes) || 0);

  const hostAvatarImage = $("hostAvatar");
  if (hostAvatarImage && room.hostAvatar) {
    hostAvatarImage.src = room.hostAvatar;
  }

  $("viewerCountPill").textContent = room.viewerCount || 1;

  if (isHost) {
    $("topActionBtn").textContent = "End";
    $("topActionBtn").style.background = "#ff3b30";
  } else {
    $("topActionBtn").textContent = "+ Join";
    $("topActionBtn").style.background = "#ff5e00";
  }

  // Set real connected guests from room state
  connectedGuests = Array.isArray(room.guests)
    ? room.guests.map(g => ({
        ...g,
        username: g.username || g.name || "Guest"
      }))
    : [];
  const backendToUiLayout = {
    "full-screen": "solo",
    "fluid-panel": "panel",
    "fluid-grid": "grid-3",
    "fixed-grid": "grid-9",
    "fixed-panel": "grid-4",
    "side-by-side": "grid-6",
    "spotlight": "spotlight",
    "roundtable-1": "battle",
    "roundtable-2": "top-bottom"
  };
  currentLayout = backendToUiLayout[room.layoutMode] || room.layout || "grid-9";

  determineEffectiveMode();
  setLayout(currentLayout);

  fetchWalletBalance();
  fetchPackagesAndGifts();


}

function hideRoom() {
  stopLocalMedia();
  currentRoom = null;
  isHost = false;
  isApprovedGuest = false;
  connectedGuests = [];
  guestRequests = [];
  $("broadcastSection").hidden = true;
  $("studioScreen").hidden = false;
  $("commentsScroll").innerHTML = "";
  closeLayoutSheet();
  closeGiftSheet();
  closeRechargeModal();
}

function renderRoomsList() {
  const container = $("roomsListContainer");
  $("roomCountLabel").textContent = rooms.length + (rooms.length === 1 ? " room" : " rooms");
  container.innerHTML = "";

  if (!rooms.length) {
    const empty = document.createElement("div");
    empty.style.cssText = "grid-column: span 2; text-align:center; padding: 24px; color:#777; font-size:13px;";
    empty.textContent = "No broadcast currently live. Start the first room!";
    container.appendChild(empty);
    return;
  }

  rooms.forEach(room => {
    const card = document.createElement("div");
    card.className = "room-card";
    card.innerHTML = `
      <div>
        <div class="room-live-badge">● LIVE</div>
        <div class="room-title">${escapeText(room.title || "Live Session")}</div>
        <div class="room-viewers">${room.viewerCount || 1} in room</div>
      </div>
      <button class="lobby-btn primary" type="button" style="width:100%; margin-top:8px;">Join Live</button>
    `;
    card.querySelector("button").addEventListener("click", () => {
      if (!socket || !socket.connected) return status("Please sign in and reconnect.");
      socket.emit("joinLiveRoom", { roomId: room.id }, res => {
        if (!res || !res.ok) return alert(res && res.message || "Could not join room.");
        isHost = false;
        showRoom(res.room || room);
        startLocalMedia();
      });
    });
    container.appendChild(card);
  });
}

// -----------------------------------------------------------------------------
// SOCKET.IO CONNECTION & REAL EVENT HANDLING
// -----------------------------------------------------------------------------

function connect() {
  parseTokenPayload();
  const token = localStorage.getItem("token") || "";
  if (!token) {
    status("Please sign in to BENEDICT before joining Live.");
    return;
  }

  if (typeof window.io !== "function") {
    status("Socket client unavailable. Check connection.");
    return;
  }

  socket = window.io({ auth: { token } });

  const requestedNotificationRoomId =
    new URLSearchParams(window.location.search).get("roomId") || "";
  let notificationJoinAttempted = false;

  socket.on("connect", () => {
    status("Connected securely to BENEDICT Live.");
    socket.emit("getLiveRooms");

    if (
      requestedNotificationRoomId &&
      /^[a-f0-9]{16}$/i.test(requestedNotificationRoomId) &&
      !notificationJoinAttempted
    ) {
      notificationJoinAttempted = true;
      status("Joining the LIVE broadcast...");

      socket.emit("joinLiveRoom", {
        roomId: requestedNotificationRoomId
      }, res => {
        if (!res || !res.ok) {
          alert(res && res.message || "This LIVE broadcast is no longer available.");
          window.location.assign("/notifications.html");
          return;
        }

        // Notification visitors join as viewers, never as hosts.
        isHost = false;
        isApprovedGuest = false;
        showRoom(res.room);
        startLocalMedia();
      });
    }

    socket.emit("getLiveGiftCatalog");
    verifyPaystackReturn();
  });

  socket.on("connect_error", err => {
    status("Live connection error: " + (err && err.message || "Please sign in again."));
  });

  socket.on("liveGiftCatalog", data => {
    giftCatalog = (data && data.gifts) || [];
    renderGiftGrid();
  });

  socket.on("liveRoomsUpdated", list => {
    rooms = Array.isArray(list) ? list : [];
  });

  socket.on("liveRoomState", room => {
    if (!currentRoom && room && room.id) showRoom(room);
  });

  socket.on("liveViewerCount", data => {
    if (currentRoom && data && data.roomId === currentRoom.id) {
      currentRoom.viewerCount = data.viewerCount;
      $("viewerCountPill").textContent = data.viewerCount;
      renderGuestManagement();
    }
  });

  socket.on("liveChatMessage", data => {
  if (!currentRoom || !data || String(data.roomId) !== String(currentRoom.id)) return;
  const authorName = data.displayName || data.username ||
    (String(data.userId) === String(currentUserId) ? currentUsername : "BENEDICT Member");
  const level = Math.max(1, Number(data.level) || 1);
  addComment(authorName, data.message || "", false, `LV${level}`);
});

  socket.on("liveLike", data => {
    if (!currentRoom || !data || data.roomId !== currentRoom.id) return;
    if (Number.isFinite(Number(data.likes))) {
      currentRoom.likes = Number(data.likes);
      $("diamondCountLabel").textContent = formatNumber(currentRoom.likes);
    }
  });

  let lastLiveLikeTapAt = 0;

  // BENEDICT gold B reaction animation
  if (!document.getElementById("benedictGoldLikeStyle")) {
    const style = document.createElement("style");
    style.id = "benedictGoldLikeStyle";
    style.textContent = `
      .benedict-gold-like {
        position: fixed;
        z-index: 99999;
        width: 46px;
        height: 46px;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: 50%;
        pointer-events: none;
        color: #3b2500;
        font-family: Georgia, serif;
        font-size: 29px;
        font-weight: 900;
        background: radial-gradient(circle at 32% 25%, #fff5bd 0%, #f8d45b 27%, #d99a16 65%, #8a5700 100%);
        border: 2px solid #ffe9a0;
        box-shadow: 0 0 12px #ffd54a, 0 0 28px rgba(255,190,35,.75), inset 0 2px 5px rgba(255,255,255,.8);
        animation: benedictGoldLikeFloat 850ms ease-out forwards;
      }
      @keyframes benedictGoldLikeFloat {
        0% { opacity: 0; transform: translate(-50%, -35%) scale(.45) rotate(-12deg); }
        18% { opacity: 1; transform: translate(-50%, -50%) scale(1.12) rotate(5deg); }
        100% { opacity: 0; transform: translate(-50%, -145px) scale(.78) rotate(15deg); }
      }
    `;
    document.head.appendChild(style);
  }

  const liveLikeArea = $("broadcastSection");
  if (liveLikeArea && !liveLikeArea.dataset.likeTapReady) {
    liveLikeArea.dataset.likeTapReady = "1";
    liveLikeArea.addEventListener("click", event => {
      if (!currentRoom || !socket || !socket.connected) return;

      // No LIVE likes while any modal or bottom sheet is open.
      // Also prevent taps inside a sheet from bubbling into the video stage.
      if (document.querySelector(".live-sheet-backdrop.open")) return;
      if (event.target.closest(".live-sheet-backdrop")) return;

      // Gift panel must never generate likes.
      if (event.target.closest("#giftSheetBackdrop")) return;

      // In guest mode, only the host video tile remains tappable.
      const compactGuestStage = event.target.closest(".stage-wrapper.mode-guests");
      const hostTile = event.target.closest(".tile-slot[data-slot='0']");
      if (compactGuestStage && !hostTile) return;

      // Exclude guest tiles, comments, empty seats and controls.
      if (event.target.closest(
        "button, input, textarea, select, a, " +
        "[contenteditable='true'], .comments-container, .live-dock, " +
        ".tile-slot:not([data-slot='0'])"
      )) return;

      const now = Date.now();
      if (now - lastLiveLikeTapAt < 300) return;
      lastLiveLikeTapAt = now;

      const logo = document.createElement("div");
      logo.className = "benedict-gold-like";
      logo.textContent = "B";
      logo.setAttribute("aria-hidden", "true");
      logo.style.left = event.clientX + "px";
      logo.style.top = event.clientY + "px";
      document.body.appendChild(logo);
      logo.addEventListener("animationend", () => logo.remove(), { once: true });

      socket.emit("liveLike", () => {});
    });
  }

  socket.on("liveEnded", data => {
    if (currentRoom && data && data.roomId === currentRoom.id) {
      alert("This live broadcast has ended.");
      hideRoom();
      socket.emit("getLiveRooms");
    }
  });

  // Real Multi-Guest Events
  socket.on("liveGuestJoinRequest", req => {
    if (!isHost || !req || !currentRoom || req.roomId !== currentRoom.id) return;
    if (!guestRequests.some(r => r.userId === req.userId)) {
      guestRequests.push(req);
      renderGuestManagement();
      showNextGuestRequestPrompt();
    }
  });

  socket.on("liveGuestJoinRequestExpired", data => {
    // Legacy compatibility: dismiss the temporary prompt only.
    // Never remove a pending request from the host's request list here.
    if (!data || !currentRoom || data.roomId !== currentRoom.id) return;
    closeGuestRequestPrompt(data.userId);
    showNextGuestRequestPrompt();
  });

  socket.on("liveGuestJoinRequestCancelled", data => {
    if (!data || !currentRoom || data.roomId !== currentRoom.id) return;
    guestRequests = guestRequests.filter(r => String(r.userId) !== String(data.userId));
    closeGuestRequestPrompt(data.userId);
    renderGuestManagement();
    showNextGuestRequestPrompt();
  });

  socket.on("liveGuestJoinRequestResolved", async data => {
    if (!data || !currentRoom || data.roomId !== currentRoom.id || isHost) return;
    pendingGuestSeatIndex = null;
    const requestButton = document.getElementById("btnSubmitViewerGuestRequest");
    const requestStatus = document.getElementById("viewerGuestRequestStatus");
    if (requestButton) {
      requestButton.disabled = false;
      requestButton.textContent = "Request";
    }
    if (data.accepted) {
      closeGuestRequestSheet();
      isApprovedGuest = true;
      stopLocalMedia();
      await startLocalMedia();
    } else {
      isApprovedGuest = false;
      renderStageTiles();
      if (requestStatus) requestStatus.textContent = data.timedOut
        ? "Your request expired. You can request again."
        : "The host declined. You can request again.";
      alert(data.timedOut
        ? "Your guest seat request expired. You can request again."
        : "The host declined your guest seat request.");
    }
  });

  socket.on("liveGuestJoined", data => {
    if (data && data.guest) {
      if (!connectedGuests.some(g => g.userId === data.guest.userId)) {
        connectedGuests.push(data.guest);
      }
      determineEffectiveMode();
      renderStageTiles();
      renderGuestManagement();
    }
  });

  socket.on("liveGuestLeft", data => {
    if (data && data.userId) {
      const g = connectedGuests.find(x => x.userId === data.userId);
      connectedGuests = connectedGuests.filter(x => x.userId !== data.userId);

      if (String(data.userId) === String(currentUserId)) {
        isApprovedGuest = false;
        stopLocalMedia();
        startLocalMedia();
      }

      determineEffectiveMode();
      renderStageTiles();
      renderGuestManagement();
    }
  });

  socket.on("liveGuestRemoved", data => {
    if (!currentRoom || !data ||
        String(data.roomId) !== String(currentRoom.id)) return;
    isApprovedGuest = false;
    alert("You were removed from the guest stage.");
    stopLocalMedia();
    startLocalMedia();
  });

  socket.on("liveGuestMicModerated", data => {
    if (currentRoom && data &&
        String(data.roomId) === String(currentRoom.id) && data.userId) {
      const g = connectedGuests.find(x => x.userId === data.userId);
      if (g) {
        g.muted = !!data.muted;
        renderStageTiles();
      }
      if (String(data.userId) === String(currentUserId)) {
        micEnabled = !data.muted;
        $("dockMicBtn").textContent = micEnabled ? "🎤" : "🔇";
      }
    }
  });

  socket.on("liveStageUpdated", data => {
    if (!currentRoom || !data || data.roomId !== currentRoom.id) return;
    if (data.guests && data.guests.some(g => String(g.userId) === String(currentUserId))) pendingGuestSeatIndex = null;
    connectedGuests = Array.isArray(data.guests)
      ? data.guests.map(g => ({
          ...g,
          username: g.username || g.name || "Guest"
        }))
      : [];
    connectedViewers = Array.isArray(data.viewers) ? data.viewers : [];
    determineEffectiveMode();
    renderStageTiles();
    renderGuestManagement();
  });

  socket.on("liveLayoutUpdated", data => {
    if (!currentRoom || !data || data.roomId !== currentRoom.id || !data.mode) return;
    const uiLayouts = {
      "full-screen": "solo",
      "fluid-panel": "panel",
      "fluid-grid": "grid-3",
      "fixed-grid": "grid-9",
      "fixed-panel": "grid-4",
      "side-by-side": "grid-6",
      "spotlight": "spotlight",
      "roundtable-1": "battle",
      "roundtable-2": "top-bottom"
    };
    setLayout(uiLayouts[data.mode] || "grid-9", false);
  });

  // Real Verified Gift Broadcast Event

  socket.on("liveGiftGalleryUpdated", data => {
    if (!currentRoom || !data || !data.recipientId) return;
    if (String(data.recipientId) !== String(currentRoom.hostId)) return;
    if (!data.gallery) return;

    currentGiftGallery = data.gallery;
    renderHostGiftGallery(currentGiftGallery);
  });

  socket.on("liveGift", data => {
    if (!currentRoom || !data || data.roomId !== currentRoom.id) return;
    triggerGiftBanner(
      data.senderName,
      data.giftName,
      data.emoji,
      data.giftId,
      data.coins,
      data.senderAvatar,
      data.senderId,
      data.recipientName
    );
    if (data.hostDiamonds !== undefined) {
      hostDiamonds = data.hostDiamonds;
    }
    addComment(data.senderName, `sent ${data.giftEmoji} ${data.giftName}!`, false, "💎VIP");
  });
}

// -----------------------------------------------------------------------------
// EVENT LISTENERS & CONTROLS
// -----------------------------------------------------------------------------

// BENEDICT LIVE STUDIO -> COUNTDOWN -> BROADCAST
let benedictStudio = null;

function initializeBenedictStudio() {
  const root = document.querySelector("#benedict-prelive");
  if (!root || !window.BenedictPreLiveStudio) {
    console.error("BENEDICT LIVE Studio component unavailable.");
    return;
  }

  if (benedictStudio) return;

  benedictStudio = new window.BenedictPreLiveStudio(root, {
    onGoLive: async payload => {
      if (!socket || !socket.connected) {
        alert("Please wait for BENEDICT Live to connect.");
        return;
      }

      const settings = (payload && payload.settings) || {};
      const title = settings.title || settings.topic ||
        "BENEDICT Live Broadcast";

      const uiToBackendLayout = {
        solo: "full-screen",
        panel: "fluid-panel",
        "grid-3": "fluid-grid",
        "grid-9": "fixed-grid",
        "grid-4": "fixed-panel",
        "grid-6": "side-by-side",
        spotlight: "spotlight",
        battle: "roundtable-1",
        "top-bottom": "roundtable-2"
      };

      // Use the layout selected in Pre-LIVE Studio for the actual broadcast.
      const backendToUiLayout = Object.fromEntries(
        Object.entries(uiToBackendLayout).map(([ui, backend]) => [backend, ui])
      );
      const selectedLayout =
        backendToUiLayout[settings.layout] || currentLayout || "grid-9";
      setLayout(selectedLayout, false);


      await new Promise((resolve, reject) => {
        socket.emit("createLiveRoom", {
          title,
          layoutMode: settings.layout || uiToBackendLayout[selectedLayout] || "fixed-grid",
          layoutSlots: LAYOUT_CAPACITIES[selectedLayout] || 1
        }, res => {
          if (!res || !res.ok) {
            reject(new Error(res && res.message || "Could not start live."));
            return;
          }

          isHost = true;
          showRoom(res.room);

          // Keep the Studio camera alive and pass its existing stream to LiveKit.
          const studioStream = payload && payload.stream;

          if (benedictStudio) {
            benedictStudio.destroy({ stopTracks: false });
            benedictStudio = null;
          }

          (async () => {
            try {
              await startLocalMedia(studioStream);
              if (!liveRoom) {
                throw new Error("LIVE connection did not complete. Please try again.");
              }
              if (benedictStudio) {
                benedictStudio.destroy({ stopTracks: false });
                benedictStudio = null;
              }
              resolve();
            } catch (error) {
              hideRoom();
              reject(error);
            }
          })();
        });
      });
    }
  });
}

// Top bar action button (Join or End)
$("topActionBtn").addEventListener("click", () => {
  if (isHost) {
    if (!confirm("End this live stream for all viewers?")) return;
    socket.emit("endLiveRoom", { roomId: currentRoom.id }, () => {
      hideRoom();
      socket.emit("getLiveRooms");
    });
  } else {
    requestToJoinAsGuest();
  }
});

$("exitLiveBtn").addEventListener("click", () => {
  if (isHost) {
    if (!confirm("End live broadcast?")) return;
    socket.emit("endLiveRoom", { roomId: currentRoom.id }, () => {
      hideRoom();
      socket.emit("getLiveRooms");
    });
  } else {
    socket.emit("leaveLiveRoom", () => {
      hideRoom();
      socket.emit("getLiveRooms");
    });
  }
});

// Dock Mic Toggle
$("dockMicBtn").addEventListener("click", async () => {
  if (!isHost && !isApprovedGuest) {
    return alert("Join the stage as a host or guest to use microphone.");
  }

  micEnabled = !micEnabled;
  $("dockMicBtn").textContent = micEnabled ? "🎤" : "🔇";
  if (!micEnabled) {
    $("dockMicBtn").classList.add("active");
  } else {
    $("dockMicBtn").classList.remove("active");
  }

  if (liveRoom && liveRoom.localParticipant) {
    try {
      await liveRoom.localParticipant.setMicrophoneEnabled(micEnabled);
    } catch (_) {}
  }
});

// Dock Guest button -> open Layout & Guest sheet
$("dockGuestBtn").addEventListener("click", () => {
  if (isHost) openLayoutSheet();
  else openGuestRequestSheet();
});

$("guestSettingsBtn").addEventListener("click", () => {
  const layouts = $("layoutOptionsList");
  const guests = $("guestManagementView");
  const title = $("guestSheetTitle");
  const btn = $("guestSettingsBtn");
  const showingLayouts = layouts && layouts.style.display !== "none";

  if (showingLayouts) {
    layouts.style.display = "none";
    if (guests) guests.style.display = "";
    title.textContent = "Multi-Guest";
    btn.textContent = "⚙";
    btn.title = "Guest layouts";
  } else {
    layouts.style.display = "";
    if (guests) guests.style.display = "none";
    title.textContent = "Guest Layouts";
    btn.textContent = "‹";
    btn.title = "Back to guests";
  }
});

$("layoutPickerBtn").addEventListener("click", openLayoutSheet);
$("closeLayoutSheet").addEventListener("click", closeLayoutSheet);
$("layoutSheetBackdrop").addEventListener("click", (e) => {
  if (e.target === $("layoutSheetBackdrop")) closeLayoutSheet();
});


function ensureViewerGuestRequestSheet() {
  if (document.getElementById("viewerGuestRequestSheet")) return;

  if (!document.getElementById("viewerGuestRequestSheetStyles")) {
    const style = document.createElement("style");
    style.id = "viewerGuestRequestSheetStyles";
    style.textContent = `
      #viewerGuestRequestBackdrop{position:fixed;inset:0;z-index:10050;display:none;align-items:flex-end;background:rgba(0,0,0,.65)}
      #viewerGuestRequestBackdrop.open{display:flex}
      #viewerGuestRequestSheet{width:100%;box-sizing:border-box;background:#171717;color:#fff;border-radius:22px 22px 0 0;padding:18px 20px calc(24px + env(safe-area-inset-bottom));border-top:1px solid rgba(212,175,55,.4)}
      #viewerGuestRequestSheet .viewer-tools{display:flex;justify-content:flex-end;gap:10px}
      #viewerGuestRequestSheet .viewer-tool{width:40px;height:40px;border-radius:50%;border:1px solid #444;background:#252525;color:#fff;font-size:19px}
      #viewerGuestRequestSheet .viewer-close{float:left;background:none;border:0;color:#aaa;font-size:25px}
      #viewerGuestRequestSheet .viewer-avatars{display:flex;justify-content:center;align-items:center;margin:22px auto 18px;height:76px}
      #viewerGuestRequestSheet .viewer-avatar{width:68px;height:68px;object-fit:cover;border-radius:50%;background:#333;border:3px solid #171717}
      #viewerGuestHostAvatar{margin-right:-13px;z-index:1}
      #viewerGuestUserAvatar{margin-left:-13px}
      #viewerGuestRequestSheet h3{text-align:center;font-size:20px;margin:8px 0 12px}
      #viewerGuestRequestSheet .viewer-disclaimer{color:#aaa;font-size:13px;line-height:1.55;text-align:center;margin:0 auto 20px;max-width:340px}
      #viewerGuestRequestStatus{text-align:center;color:#d8b957;font-size:13px;min-height:20px;margin-bottom:12px}
      #btnSubmitViewerGuestRequest{display:block;width:100%;border:0;border-radius:28px;padding:15px;background:linear-gradient(100deg,#c49a32,#f0d47a);color:#17120a;font-weight:800;font-size:16px}
      #btnSubmitViewerGuestRequest:disabled{opacity:.65}
    `;
    document.head.appendChild(style);
  }

  const backdrop = document.createElement("div");
  backdrop.id = "viewerGuestRequestBackdrop";
  backdrop.innerHTML = `
    <section id="viewerGuestRequestSheet" role="dialog" aria-modal="true">
      <button type="button" class="viewer-close" id="closeViewerGuestRequest">×</button>
      <div class="viewer-tools">
        <button type="button" class="viewer-tool" id="viewerGuestBeautify" title="Beautify">✧</button>
        <button type="button" class="viewer-tool" id="viewerGuestDeviceSettings" title="Device settings">⚙</button>
      </div>
      <div class="viewer-avatars">
        <img class="viewer-avatar" id="viewerGuestHostAvatar" alt="Host avatar">
        <img class="viewer-avatar" id="viewerGuestUserAvatar" alt="Your avatar">
      </div>
      <h3>Request to join as a guest</h3>
      <p class="viewer-disclaimer">Viewers of the LIVE stream will see and hear you. Make sure your camera and microphone are ready before connecting.</p>
      <div id="viewerGuestRequestStatus" aria-live="polite"></div>
      <button type="button" id="btnSubmitViewerGuestRequest">Request</button>
    </section>`;
  document.body.appendChild(backdrop);

  document.getElementById("closeViewerGuestRequest").addEventListener("click", closeGuestRequestSheet);
  backdrop.addEventListener("click", e => {
    if (e.target === backdrop) closeGuestRequestSheet();
  });
  document.getElementById("btnSubmitViewerGuestRequest").addEventListener("click", submitViewerGuestRequest);

  document.getElementById("viewerGuestBeautify").addEventListener("click", () => {
    const el = document.getElementById("beautifyBtn") || document.getElementById("beautifyButton");
    if (el) el.click();
  });
  document.getElementById("viewerGuestDeviceSettings").addEventListener("click", () => {
    const el = document.getElementById("settingsBtn") || document.getElementById("deviceSettingsBtn");
    if (el) el.click();
  });
}

function setViewerRequestAvatar(element, source, initial) {
  if (!element) return;

  const fallback = "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <rect width="100" height="100" fill="#302817"/>
      <text x="50" y="62" text-anchor="middle"
        font-family="Arial,sans-serif" font-size="48"
        font-weight="700" fill="#e5c66a">${initial}</text>
    </svg>`
  );

  element.style.visibility = "visible";
  element.onerror = () => {
    element.onerror = null;
    element.src = fallback;
  };
  element.src = source || fallback;
}

function openGuestRequestSheet() {
  if (isHost) return openLayoutSheet();
  if (!currentRoom) return;
  ensureViewerGuestRequestSheet();

  const hostAvatar = document.getElementById("viewerGuestHostAvatar");
  const userAvatar = document.getElementById("viewerGuestUserAvatar");
  const button = document.getElementById("btnSubmitViewerGuestRequest");
  const status = document.getElementById("viewerGuestRequestStatus");

  setViewerRequestAvatar(hostAvatar, currentRoom.hostAvatar || "", "H");
  setViewerRequestAvatar(userAvatar, "", "Y");

  const viewerId = currentUserId || getLiveViewerId();
  if (viewerId) {
    const token = localStorage.getItem("token") || "";
    fetch("/api/users/" + encodeURIComponent(viewerId), {
      headers: {
        Accept: "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {})
      }
    }).then(async response => {
      if (!response.ok) throw new Error("Viewer profile request failed: " + response.status);
      return response.json();
    }).then(data => {
      const user = data && (data.user || data.profile || data);
      const picture = user && (
        user.profilePicture || user.avatar || user.profileImage
      );
      if (picture && userAvatar && userAvatar.isConnected) {
        setViewerRequestAvatar(userAvatar, picture, "Y");
      }
    }).catch(error => {
      console.warn("[LIVE] Could not load viewer avatar; showing fallback:", error);
    });
  }

  button.textContent = pendingGuestSeatIndex ? "Requested" : "Request";
  button.disabled = !!pendingGuestSeatIndex;
  status.textContent = pendingGuestSeatIndex
    ? "Your request has been sent. Waiting for the host."
    : "";
  document.getElementById("viewerGuestRequestBackdrop").classList.add("open");
}

function closeGuestRequestSheet() {
  const el = document.getElementById("viewerGuestRequestBackdrop");
  if (el) el.classList.remove("open");
}

function submitViewerGuestRequest() {
  const button = document.getElementById("btnSubmitViewerGuestRequest");
  const status = document.getElementById("viewerGuestRequestStatus");
  if (!button || !status || isHost || pendingGuestSeatIndex) return;

  button.disabled = true;
  button.textContent = "Requesting...";
  status.textContent = "";

  requestToJoinAsGuest(undefined, (ok, result) => {
    if (ok) {
      button.textContent = "Requested";
      button.disabled = true;
      status.textContent = "Your request has been sent. Waiting for the host.";
    } else {
      button.textContent = "Request";
      button.disabled = false;
      status.textContent = (result && result.message) || "Could not send request. Please try again.";
    }
  });
}

function openLayoutSheet() {
  $("layoutSheetBackdrop").classList.add("open");
  $("layoutOptionsList").style.display = "none";
  $("guestManagementView").style.display = "";
  $("guestSheetTitle").textContent = "Multi-Guest";
  $("guestSettingsBtn").textContent = "⚙";
  renderGuestManagement();
}
function closeLayoutSheet() {
  $("layoutSheetBackdrop").classList.remove("open");
}


let currentGiftGallery = null;
let giftGalleryRecipientId = "";
let giftGalleryRecipientName = "";

function requestHostGiftGallery() {
  if (!currentRoom || !currentRoom.hostId || !socket || !socket.connected) {
    return;
  }

  giftGalleryRecipientId = String(currentRoom.hostId);
  giftGalleryRecipientName =
    currentRoom.hostName || currentRoom.hostUsername || "BENEDICT Host";

  const nameEl = $("profileCardHostName");
  const avatarEl = $("profileCardHostAvatar");
  const leagueEl = $("profileCardHostLeague");
  const progressEl = $("profileGalleryProgress");

  if (nameEl) nameEl.textContent = giftGalleryRecipientName;
  if (avatarEl) {
    avatarEl.src = currentRoom.hostAvatar || $("hostAvatar")?.src || "";
  }
  if (leagueEl) leagueEl.textContent = "Loading league...";
  if (progressEl) progressEl.textContent = "Loading collection...";

  socket.emit("getLiveGiftGallery", {
    recipientId: giftGalleryRecipientId
  }, response => {
    if (!response || !response.ok || !response.gallery) {
      if (progressEl) {
        progressEl.textContent =
          response?.message || "Gift Gallery could not be loaded.";
      }
      if (leagueEl) leagueEl.textContent = "League unavailable";
      return;
    }

    currentGiftGallery = response.gallery;
    renderHostGiftGallery(currentGiftGallery);
  });
}

function renderHostGiftGallery(gallery) {
  if (!gallery) return;

  const league = gallery.league || "D5";
  const total = Number(gallery.totalGifts) || 0;
  const completed = Number(gallery.completedGifts) || 0;
  const percent = total ? Math.min(100, completed / total * 100) : 0;

  const leagueEl = $("profileCardHostLeague");
  const progressEl = $("profileGalleryProgress");

  if (leagueEl) leagueEl.textContent = "🏅 League " + league;
  if (progressEl) {
    progressEl.textContent = completed + "/" + total + " trophies collected";
  }

  const content = $("giftGalleryContent");
  if (!content) return;

  const gifts = Array.isArray(gallery.gifts) ? gallery.gifts : [];
  const categories = [
    ["popular", "Popular Gifts"],
    ["premium", "Premium Gifts"],
    ["luxury", "Luxury Gifts"]
  ];

  let output = `<div class="gift-gallery-scroll-area">
    <div class="gallery-summary">
      <div class="gallery-summary-top">
        <span class="gallery-league">🏅 League ${escapeText(league)}</span>
        <span class="gallery-count">${completed}/${total} collected</span>
      </div>
      <div class="gallery-progress-track">
        <div class="gallery-progress-fill" style="width:${percent}%"></div>
      </div>
    </div>
  `;

  for (const [category, label] of categories) {
    const items = gifts.filter(
      gift => String(gift.category || "").toLowerCase() === category
    );
    if (!items.length) continue;

    const unlocked = items.filter(gift =>
      Number(gift.progress || 0) >= Number(gift.required || 1)
    ).length;

    output += `
      <section class="gallery-shelf">
        <div class="shelf-header">
          <div class="shelf-title-wrap">
            <span class="shelf-pip"></span>
            <h3 class="shelf-title">${label}</h3>
          </div>
          <span class="shelf-counter">${unlocked}/${items.length}</span>
        </div>
        <div class="shelf-recess">
    `;

    for (const gift of items) {
      const required = Math.max(1, Number(gift.required) || 1);
      const progress = Math.min(required, Number(gift.progress) || 0);
      const isUnlocked = progress >= required;
      const supporter = gift.supporter || {};

      let supporterHtml = "";

      if (isUnlocked && (supporter.fullName || supporter.username)) {
        const supporterName = supporter.fullName || supporter.username;
        const supporterAvatar = supporter.profilePicture
          ? `<img src="${escapeText(supporter.profilePicture)}" alt="">`
          : "";

        supporterHtml = `
          <div class="gallery-supporter">
            ${supporterAvatar}<span>${escapeText(supporterName)}</span>
          </div>
        `;
      } else if (isUnlocked) {
        supporterHtml = `<div class="gallery-supporter">Collected</div>`;
      }

      output += `
        <article class="pedestal-tile ${isUnlocked ? "is-unlocked" : "is-locked"}">
          ${isUnlocked
            ? `<span class="collect-tag">✓ COLLECTED</span>`
            : `<span class="lock-indicator">🔒</span>`}
          <div class="spotlight"></div>
          <div class="gift-visual">
            <div class="gift-icon" role="img" aria-label="${escapeText(gift.name || gift.giftId || "Gift")}">${escapeText(gift.emoji || "🎁")}</div>
            <div class="pedestal-base"></div>
          </div>
          <div class="pedestal-meta">
            <div class="gift-name">${escapeText(gift.name || gift.giftId || "Gift")}</div>
            <div class="gift-price">🪙 ${formatNumber(Number(gift.coins) || 0)}</div>
            <div class="gift-progress">${progress}/${required}</div>
            ${supporterHtml}
          </div>
        </article>
      `;
    }

    output += `</div></section>`;
  }

  if (!gifts.length) {
    output += `<div class="gallery-footer">No trophies have been assigned yet.</div>`;
  }

  output += `</div>`;
  content.innerHTML = output;
}

let liveHostProfileState = null;

function getLiveViewerId() {
  try {
    const token = localStorage.getItem("token") || "";
    if (!token) return "";
    const part = token.split(".")[1];
    if (!part) return "";
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(normalized));
    return String(payload.id || payload._id || payload.userId || "");
  } catch (_) {
    return "";
  }
}

async function requestHostProfile() {
  if (!currentRoom || !currentRoom.hostId) return;

  const hostId = String(currentRoom.hostId);
  const token = localStorage.getItem("token") || "";
  const bioEl = $("profileCardHostBio");
  const actionsEl = $("liveProfileActions");
  const followBtn = $("liveProfileFollowBtn");
  const countEl = $("profileCardFollowerCount");
  const usernameEl = $("profileCardHostUsername");

  liveHostProfileState = { userId: hostId, isFollowing: false };

  if (bioEl) bioEl.textContent = "Loading profile...";
  if (actionsEl) actionsEl.hidden = true;
  if (countEl) countEl.textContent = "—";

  try {
    const response = await fetch("/api/users/" + encodeURIComponent(hostId), {
      headers: token ? { Authorization: "Bearer " + token } : {}
    });
    const data = await response.json();

    if (!response.ok || !data.user) {
      throw new Error(data.error || "Unable to load host profile.");
    }

    const user = data.user;
    const viewerId = getLiveViewerId();
    const isSelf = viewerId && viewerId === hostId;
    const isPrivate = Boolean(data.isPrivate);
    const followers = Array.isArray(user.followers) ? user.followers : [];

    const name = user.fullName || user.username ||
      currentRoom.hostName || currentRoom.hostUsername || "BENEDICT Host";

    const nameEl = $("profileCardHostName");
    const avatarEl = $("profileCardHostAvatar");

    if (nameEl) nameEl.textContent = name;
    if (usernameEl) {
      usernameEl.textContent = user.username ? "@" + user.username : "";
    }
    if (avatarEl && user.profilePicture) {
      avatarEl.src = user.profilePicture;
    }

    if (bioEl) {
      bioEl.textContent = isPrivate
        ? "This profile is private."
        : (user.bio || "No bio added yet.");
    }

    if (countEl) {
      countEl.textContent = isPrivate
        ? "Private"
        : followers.length.toLocaleString();
    }

    const isFollowing = !isPrivate && viewerId
      ? followers.some(person =>
          String(person && person._id ? person._id : person) === viewerId
        )
      : false;

    liveHostProfileState = {
      userId: hostId,
      isFollowing,
      isSelf,
      isPrivate
    };

    if (actionsEl) actionsEl.hidden = Boolean(isSelf);
    if (followBtn) {
      followBtn.textContent = isFollowing ? "Following" : "Follow";
      followBtn.disabled = !token;
      followBtn.title = token ? "" : "Sign in to follow";
    }
  } catch (error) {
    console.error("LIVE host profile error:", error);
    if (bioEl) bioEl.textContent = error.message || "Unable to load profile.";
    if (actionsEl) actionsEl.hidden = true;
  }
}

async function toggleLiveHostFollow() {
  const state = liveHostProfileState;
  if (!state || !state.userId || state.isSelf) return;

  const token = localStorage.getItem("token") || "";
  if (!token) {
    alert("Please sign in to follow this host.");
    return;
  }

  const button = $("liveProfileFollowBtn");
  if (!button) return;

  const wasFollowing = Boolean(state.isFollowing);
  button.disabled = true;
  button.textContent = wasFollowing ? "Unfollowing..." : "Following...";

  try {
    const action = wasFollowing ? "unfollow" : "follow";
    const response = await fetch(
      "/api/users/" + encodeURIComponent(state.userId) + "/" + action,
      {
        method: "PUT",
        headers: { Authorization: "Bearer " + token }
      }
    );

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || data.message || "Follow action failed.");
    }

    state.isFollowing = !wasFollowing;
    button.textContent = state.isFollowing ? "Following" : "Follow";

    const countEl = $("profileCardFollowerCount");
    if (countEl && countEl.textContent !== "Private") {
      const currentCount = Number(countEl.textContent.replace(/,/g, "")) || 0;
      const nextCount = Math.max(0, currentCount + (state.isFollowing ? 1 : -1));
      countEl.textContent = nextCount.toLocaleString();
    }
  } catch (error) {
    alert(error.message || "Unable to update follow status.");
    button.textContent = wasFollowing ? "Following" : "Follow";
  } finally {
    button.disabled = false;
  }
}

function messageLiveHost() {
  const state = liveHostProfileState;
  if (!state || !state.userId) return;

  if (state.isSelf) {
    alert("You cannot message yourself.");
    return;
  }

  window.location.href =
    "/chat.html?user=" + encodeURIComponent(state.userId);
}

function openHostGiftGallery() {
  if (!currentGiftGallery) {
    requestHostGiftGallery();
  }
  $("hostProfileBackdrop").classList.remove("open");
  $("giftGalleryBackdrop").classList.add("open");
}

function closeHostProfileCard() {
  $("hostProfileBackdrop").classList.remove("open");
}

function closeHostGiftGallery() {
  $("giftGalleryBackdrop").classList.remove("open");
}

function openGiftSheet() {
  $("giftSheetBackdrop").classList.add("open");
  fetchWalletBalance();
}
function closeGiftSheet() {
  $("giftSheetBackdrop").classList.remove("open");
}

function openRechargeModal() {
  $("rechargeModalBackdrop").classList.add("open");
}
function closeRechargeModal() {
  $("rechargeModalBackdrop").classList.remove("open");
}

$("closeRechargeModal").addEventListener("click", closeRechargeModal);
$("rechargeModalBackdrop").addEventListener("click", (e) => {
  if (e.target === $("rechargeModalBackdrop")) closeRechargeModal();
});

// Layout selector clicks
document.querySelectorAll(".layout-card").forEach(card => {
  card.addEventListener("click", () => {
    const layout = card.dataset.layout;
    if (layout) {
      setLayout(layout, true);
      closeLayoutSheet();
    }
  });
});

// Dock Gift & Rose buttons
$("dockRoseBtn").addEventListener("click", () => {
  sendRealGift("gift_rose", 1);
});
$("dockGiftBtn").addEventListener("click", openGiftSheet);

// Host profile card -> weekly Gift Gallery
const hostCapsule = document.querySelector(".host-capsule");
if (hostCapsule) {
  hostCapsule.addEventListener("click", event => {
    if (event.target.closest("#topActionBtn")) return;
    if (!currentRoom) return;
    $("hostProfileBackdrop").classList.add("open");
    requestHostProfile();
    requestHostGiftGallery();
  });
}

$("closeHostProfile").addEventListener("click", closeHostProfileCard);
$("liveProfileFollowBtn").addEventListener("click", toggleLiveHostFollow);
$("liveProfileMessageBtn").addEventListener("click", messageLiveHost);

$("hostProfileBackdrop").addEventListener("click", event => {
  if (event.target === $("hostProfileBackdrop")) closeHostProfileCard();
});

$("openHostGalleryBtn").addEventListener("click", openHostGiftGallery);
$("closeGiftGallery").addEventListener("click", closeHostGiftGallery);
$("giftGalleryBackdrop").addEventListener("click", event => {
  if (event.target === $("giftGalleryBackdrop")) closeHostGiftGallery();
});

$("closeGiftSheet").addEventListener("click", closeGiftSheet);
$("giftSheetBackdrop").addEventListener("click", (e) => {
  if (e.target === $("giftSheetBackdrop")) closeGiftSheet();
});

$("rechargeCoinsBtn").addEventListener("click", () => {
  closeGiftSheet();
  openRechargeModal();
});

$("dockShareBtn").addEventListener("click", () => {
  if (navigator.share) {
    navigator.share({
      title: "BENEDICT Live Stream",
      text: "Join my live broadcast on BENEDICT!",
      url: window.location.href
    }).catch(() => {});
  } else {
    navigator.clipboard.writeText(window.location.href).then(() => {
      alert("Live stream link copied to clipboard!");
    });
  }
});

// Chat submit
$("chatSubmitForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("chatInput");
  const message = input.value.trim();
  if (!message || !socket || !currentRoom) return;

  socket.emit("liveChatMessage", { message }, res => {
    if (res && !res.ok) alert(res.message || "Failed to send comment.");
  });

  // The server broadcasts this comment back to the sender and all viewers.
  input.value = "";
});


// BENEDICT LIVE: keyboard + typing dock controller.
// The only code that reacts to the on-screen keyboard. It keeps the LIVE
// frame at a stable height, so the stage never shrinks or moves, and lifts
// only the dock (and the comment overlay) by the measured keyboard height.
function setupLiveKeyboardViewport() {
  const root = document.documentElement;
  const broadcast = document.getElementById("broadcastSection");
  const chatInput = document.getElementById("chatInput");
  const dock = document.querySelector(".live-dock");

  if (!broadcast || !chatInput || !dock) return;

  const MIN_KEYBOARD = 60; // smaller changes are browser toolbars, not keyboards
  let frameHeight = 0;
  let vkHeight = 0;
  let keyboardHeight = 0;
  let keyboardWasVisible = false;
  let frameTimer = 0;

  const focused = () => document.activeElement === chatInput;

  const setFrame = () => {
    const h = Math.round(window.innerHeight || root.clientHeight || 0);
    if (h <= 0) return;
    frameHeight = h;
    root.style.setProperty("--benedict-live-fixed-height", `${h}px`);
  };

  // Keyboard height: VirtualKeyboard API when available (Chrome/Edge with
  // overlays-content), otherwise the part of the frame the visual viewport
  // no longer shows. One number, applied in one place.
  const measureKeyboard = () => {
    const vv = window.visualViewport;
    const vvBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
    const fromViewport = Math.max(0, Math.round(frameHeight - vvBottom));
    const kb = Math.max(vkHeight, fromViewport);
    return kb >= MIN_KEYBOARD ? kb : 0;
  };

  const apply = () => {
    if (window.scrollY) window.scrollTo(0, 0);

    keyboardHeight = measureKeyboard();
    const visible = keyboardHeight > 0;

    root.style.setProperty("--live-kb", `${keyboardHeight}px`);
    broadcast.classList.toggle("kb-visible", visible);
    broadcast.classList.toggle("keyboard-open", focused() || visible);
    root.style.setProperty("--live-dock-h", `${dock.offsetHeight || 56}px`);

    // Android back button hides the keyboard without blurring the input.
    if (keyboardWasVisible && !visible && focused()) chatInput.blur();
    keyboardWasVisible = visible;
  };

  // The frame height is only re-read while nobody is typing, after the
  // viewport settles. This stops keyboard animations from being mistaken
  // for a new screen size (the old "reopen" drift).
  const onViewportChange = () => {
    apply();
    clearTimeout(frameTimer);
    if (focused() || keyboardHeight > 0) return;
    frameTimer = setTimeout(() => {
      if (focused()) return;
      setFrame();
      apply();
    }, 250);
  };

  const vk = navigator.virtualKeyboard;
  if (vk && "overlaysContent" in vk) {
    try {
      vk.overlaysContent = true;
      vk.addEventListener("geometrychange", (event) => {
        const rect = (event && event.target && event.target.boundingRect)
          || vk.boundingRect;
        vkHeight = rect ? Math.round(rect.height) : 0;
        apply();
      });
    } catch (err) {
      vkHeight = 0; // visualViewport measurement still works
    }
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", onViewportChange);
    window.visualViewport.addEventListener("scroll", apply);
  }
  window.addEventListener("resize", onViewportChange);
  window.addEventListener("orientationchange", () => {
    if (focused()) chatInput.blur();
    setTimeout(() => { setFrame(); apply(); }, 300);
  });

  const scrollCommentsToEnd = () => {
    const list = document.getElementById("commentsScroll");
    if (list) list.scrollTop = list.scrollHeight;
  };

  chatInput.addEventListener("focus", () => {
    broadcast.classList.add("keyboard-open");
    scrollCommentsToEnd();
    // Some browsers report the keyboard a little after focus.
    [80, 250, 500].forEach((delay) => setTimeout(apply, delay));
  });

  chatInput.addEventListener("blur", () => {
    const strip = document.getElementById("liveEmojiStrip");
    if (strip) strip.hidden = true;
    // The dock follows the keyboard down via the measured height.
    setTimeout(apply, 0);
  });

  // Typing buttons must not steal focus, otherwise the keyboard starts to
  // close and the dock moves away from the finger before the tap lands.
  const keepFocus = (event) => {
    if (focused()) event.preventDefault();
  };
  dock.querySelectorAll(".typing-keep, button[type='submit'], .live-emoji-strip button")
    .forEach((btn) => {
      btn.addEventListener("pointerdown", keepFocus);
      btn.addEventListener("mousedown", keepFocus);
    });

  const emojiBtn = document.getElementById("dockEmojiBtn");
  const emojiStrip = document.getElementById("liveEmojiStrip");
  if (emojiBtn && emojiStrip) {
    emojiBtn.addEventListener("click", () => {
      emojiStrip.hidden = !emojiStrip.hidden;
    });
    emojiStrip.addEventListener("click", (event) => {
      const btn = event.target.closest("button");
      if (!btn) return;
      const emoji = btn.textContent;
      const max = Number(chatInput.maxLength) > 0 ? chatInput.maxLength : 300;
      if (chatInput.value.length + emoji.length > max) return;
      const start = chatInput.selectionStart ?? chatInput.value.length;
      const end = chatInput.selectionEnd ?? chatInput.value.length;
      chatInput.setRangeText(emoji, start, end, "end");
      chatInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  // Heart reuses the existing "liveLike" socket event (same as tap-to-like).
  const heartBtn = document.getElementById("dockHeartBtn");
  if (heartBtn) {
    heartBtn.addEventListener("click", () => {
      if (!currentRoom || !socket || !socket.connected) return;
      socket.emit("liveLike", () => {});
      const r = heartBtn.getBoundingClientRect();
      const fx = document.createElement("div");
      fx.className = "benedict-gold-like";
      fx.textContent = "B";
      fx.setAttribute("aria-hidden", "true");
      fx.style.left = `${r.left + r.width / 2}px`;
      fx.style.top = `${r.top}px`;
      document.body.appendChild(fx);
      const remove = () => fx.remove();
      fx.addEventListener("animationend", remove, { once: true });
      setTimeout(remove, 1200);
    });
  }

  // Gift keeps its existing click handler; just close the keyboard first.
  const giftBtn = document.getElementById("dockGiftBtn");
  if (giftBtn) {
    giftBtn.addEventListener("click", () => {
      if (focused()) chatInput.blur();
    });
  }

  setFrame();
  apply();
}

window.addEventListener("pagehide", stopLocalMedia);
window.addEventListener("beforeunload", () => {
  if (socket && currentRoom && !isHost) socket.emit("leaveLiveRoom");
});

// Init: notification visitors skip host Studio initialization.
const openingNotifiedLive =
  !!new URLSearchParams(window.location.search).get("roomId");

if (openingNotifiedLive) {
  $("studioScreen").hidden = true;
  status("Connecting to the LIVE broadcast...");
} else {
  initializeBenedictStudio();
}

setupLiveKeyboardViewport();

connect();

})();


// BENEDICT FOUNDER GIFT PREVIEW
(function initFounderGiftPreview() {
  async function installPreview() {
    const token = localStorage.getItem("token") || "";
    if (!token) return;

    let response;
    try {
      response = await fetch("/api/live/gift-preview", {
        headers: { Authorization: "Bearer " + token },
        cache: "no-store"
      });
    } catch (error) {
      return;
    }

    // Non-Founders receive no preview control.
    if (!response.ok) return;

    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      return;
    }

    const gifts = Array.isArray(payload.gifts) ? payload.gifts : [];
    if (!gifts.length || !window.BenedictGiftRenderer ||
        typeof window.BenedictGiftRenderer.play !== "function") return;

    if (document.getElementById("benedictFounderGiftPreview")) return;

    const style = document.createElement("style");
    style.textContent = `
      #benedictFounderGiftPreview {
        position: fixed;
        right: 10px;
        bottom: calc(86px + env(safe-area-inset-bottom, 0px));
        z-index: 10000;
        width: min(250px, calc(100vw - 28px));
        color: #f5ead1;
        font: 12px system-ui, sans-serif;
        pointer-events: auto;
      }
      #benedictFounderGiftPreview button,
      #benedictFounderGiftPreview select {
        box-sizing: border-box;
        width: 100%;
        min-height: 38px;
        border: 1px solid rgba(205,165,90,.55);
        border-radius: 9px;
        background: #111;
        color: #f2d49a;
        padding: 8px 10px;
        font: inherit;
      }
      #benedictFounderGiftPreview .bfgp-panel {
        display: none;
        margin-bottom: 7px;
        padding: 10px;
        border: 1px solid rgba(205,165,90,.5);
        border-radius: 12px;
        background: rgba(8,8,8,.97);
        box-shadow: 0 8px 28px rgba(0,0,0,.45);
      }
      #benedictFounderGiftPreview.open .bfgp-panel { display: block; }
      #benedictFounderGiftPreview .bfgp-title {
        margin: 0 0 8px;
        color: #d9b56f;
        font-weight: 700;
      }
      #benedictFounderGiftPreview .bfgp-play {
        margin-top: 8px;
        background: linear-gradient(135deg,#5d421c,#b58a43);
        color: #fff7e8;
        font-weight: 700;
      }
      #benedictFounderGiftPreview .bfgp-toggle {
        width: auto;
        margin-left: auto;
        display: block;
        background: rgba(12,12,12,.94);
      }
    `;
    document.head.appendChild(style);

    const root = document.createElement("div");
    root.id = "benedictFounderGiftPreview";
    root.innerHTML = `
      <div class="bfgp-panel">
        <div class="bfgp-title">BENEDICT · Founder Preview</div>
        <select aria-label="Choose a gift animation"></select>
        <button type="button" class="bfgp-play">Preview animation</button>
      </div>
      <button type="button" class="bfgp-toggle">Founder Preview</button>
    `;

    const select = root.querySelector("select");
    const panel = root.querySelector(".bfgp-panel");
    const toggle = root.querySelector(".bfgp-toggle");
    const play = root.querySelector(".bfgp-play");

    const premium = gifts.filter(g => String(g.category).toLowerCase() === "premium");
    const luxury = gifts.filter(g => String(g.category).toLowerCase() === "luxury");

    for (const [label, items] of [["Premium", premium], ["Luxury", luxury]]) {
      if (!items.length) continue;
      const group = document.createElement("optgroup");
      group.label = label;
      for (const gift of items) {
        const option = document.createElement("option");
        option.value = gift.id;
        option.textContent = `${gift.name || gift.id} · ${Number(gift.coins || 0).toLocaleString()} coins`;
        group.appendChild(option);
      }
      select.appendChild(group);
    }

    toggle.addEventListener("click", () => {
      root.classList.toggle("open");
      toggle.textContent = root.classList.contains("open")
        ? "Close Preview" : "Founder Preview";
    });

    play.addEventListener("click", () => {
      const gift = gifts.find(item => String(item.id) === select.value);
      if (!gift) return;

      // Direct renderer call only: no socket, payment, wallet, or gallery action.
      window.BenedictGiftRenderer.play({
        sender: "BENEDICT Founder",
        recipient: "",
        giftName: gift.name || gift.id,
        emoji: gift.emoji || "🎁",
        giftId: String(gift.id),
        coins: Number(gift.coins) || 0,
        category: String(gift.category || "").toLowerCase()
      });
    });

    document.body.appendChild(root);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", installPreview, { once: true });
  } else {
    installPreview();
  }
})();
