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
let connectedGuests = []; // Real server-connected guests [{ userId, username, profilePicture, muted }]
let guestRequests = []; // Pending guest requests for host review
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

async function fetchWalletBalance() {
  const token = localStorage.getItem("token") || "";
  if (!token) return;
  try {
    const res = await fetch("/api/wallet/balance", {
      headers: { "Authorization": "Bearer " + token }
    });
    const data = await res.json();
    if (data.ok) {
      userCoins = data.coins || 0;
      const coinEl = $("userCoinBalance");
      if (coinEl) coinEl.textContent = userCoins.toLocaleString();
    }
  } catch (err) {
    console.error("Failed to load real wallet balance:", err);
  }
}

async function fetchPackagesAndGifts() {
  const token = localStorage.getItem("token") || "";
  if (!token) return;
  try {
    const res = await fetch("/api/wallet/packages", {
      headers: { "Authorization": "Bearer " + token }
    });
    const data = await res.json();
    if (data.ok) {
      coinPackages = data.packages || [];
      giftCatalog = data.gifts || [];
      renderGiftGrid();
      renderCoinPackages();
    }
  } catch (err) {
    console.error("Failed to load coin packages:", err);
  }
}

function renderGiftGrid() {
  const container = $("giftItemsContainer");
  if (!container) return;
  container.innerHTML = "";

  giftCatalog.forEach(gift => {
    const card = document.createElement("div");
    card.className = "gift-card";
    card.dataset.giftId = gift.id;
    card.dataset.cost = String(gift.cost);
    card.innerHTML = `
      <div class="gift-emoji">${gift.emoji}</div>
      <div class="gift-name">${escapeText(gift.name)}</div>
      <div class="gift-cost">${gift.cost} ${gift.cost === 1 ? "Coin" : "Coins"}</div>
    `;
    card.addEventListener("click", () => {
      sendRealGift(gift.id, gift.cost);
    });
    container.appendChild(card);
  });
}

function renderCoinPackages() {
  const grid = $("coinPackagesGrid");
  if (!grid) return;
  grid.innerHTML = "";

  coinPackages.forEach(pkg => {
    const card = document.createElement("div");
    card.className = "package-card" + (pkg.popular ? " popular" : "");
    card.style.opacity = "0.7";
    card.innerHTML = `
      <div class="package-coins">🪙 ${pkg.coins.toLocaleString()}</div>
      <div style="font-size:11px; color:#aaa;">${escapeText(pkg.label)}</div>
      <div class="package-price" style="background:#333; color:#aaa;">$${pkg.priceUsd.toFixed(2)} (Unavailable)</div>
    `;
    card.addEventListener("click", () => {
      alert("Coin recharge is currently disabled pending payment provider gateway integration. Free or unverified coin credits are strictly disabled.");
    });
    grid.appendChild(card);
  });
}

async function purchaseCoinPackage(packageId) {
  const token = localStorage.getItem("token") || "";
  if (!token) return alert("Please sign in first.");

  try {
    const res = await fetch("/api/wallet/recharge", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + token
      },
      body: JSON.stringify({ packageId })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      return alert(data.message || "Recharge failed. Please verify payment.");
    }

    userCoins = data.coins;
    $("userCoinBalance").textContent = userCoins.toLocaleString();
    closeRechargeModal();
    alert(data.message || "Coins successfully credited to your wallet!");
  } catch (err) {
    alert("Recharge error. Please check your network connection.");
  }
}

async function sendRealGift(giftId, cost) {
  if (userCoins < cost) {
    openRechargeModal();
    return;
  }

  const token = localStorage.getItem("token") || "";
  if (!token || !currentRoom) return;

  const idempotencyKey = "tx_" + Date.now() + "_" + Math.random().toString(36).substring(2, 9);

  try {
    const res = await fetch("/api/wallet/send-gift", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + token
      },
      body: JSON.stringify({
        roomId: currentRoom.id,
        giftId,
        recipientId: currentRoom.hostId,
        idempotencyKey
      })
    });

    const data = await res.json();
    if (!res.ok || !data.ok) {
      if (res.status === 400 && data.message && data.message.includes("Insufficient")) {
        openRechargeModal();
      }
      return alert(data.message || "Could not send gift.");
    }

    userCoins = data.remainingCoins;
    $("userCoinBalance").textContent = userCoins.toLocaleString();

    if (data.hostDiamonds !== undefined) {
      hostDiamonds = data.hostDiamonds;
      $("diamondCountLabel").textContent = formatNumber(hostDiamonds);
    }

    triggerGiftBanner("You", data.giftName, data.giftEmoji);
    closeGiftSheet();
  } catch (err) {
    alert("Network error sending gift.");
  }
}

function triggerGiftBanner(sender, giftName, giftEmoji) {
  const fly = $("giftFlyContainer");
  if (!fly) return;

  const banner = document.createElement("div");
  banner.className = "gift-banner";
  banner.innerHTML = `
    <div class="gift-banner-icon">${giftEmoji}</div>
    <div class="gift-banner-info">
      <strong>${escapeText(sender)}</strong>
      <span>Sent a ${escapeText(giftName)}</span>
    </div>
  `;
  fly.appendChild(banner);

  setTimeout(() => {
    banner.style.transition = "opacity 0.4s ease, transform 0.4s ease";
    banner.style.opacity = "0";
    banner.style.transform = "translateY(-20px)";
    setTimeout(() => banner.remove(), 400);
  }, 2400);
}

// -----------------------------------------------------------------------------
// STAGE & 9 MULTI-GUEST LAYOUT ENGINE (REAL PARTICIPANTS)
// -----------------------------------------------------------------------------

const LAYOUT_CAPACITIES = {
  "grid-9": 9,
  "grid-6": 6,
  "grid-4": 4,
  "grid-3": 3,
  "panel": 4,
  "spotlight": 5,
  "battle": 2,
  "top-bottom": 2,
  "solo": 1
};

function determineEffectiveMode() {
  const stageWrapper = $("stageWrapper");
  if (!stageWrapper) return;

  // Solo mode only if layout is explicitly 'solo'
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
    socket.emit("switchLiveLayout", { layout: currentLayout });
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
    scheduleGuestStageFit();
    return;
  }

  // Render slots 1 to capacity - 1
  for (let slotIndex = 1; slotIndex < capacity; slotIndex++) {
    const guestIdx = slotIndex - 1;
    if (guestIdx < connectedGuests.length) {
      const realGuest = connectedGuests[guestIdx];
      const guestTile = createGuestTile(realGuest, slotIndex);
      stageGrid.appendChild(guestTile);
      participantTileMap.set(String(realGuest.userId), slotIndex);
    } else {
      const emptyTile = createEmptyTile(slotIndex);
      stageGrid.appendChild(emptyTile);
    }
  }

  rebindParticipantMedia();
  scheduleGuestStageFit();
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
  avatar.textContent = isHost ? "You" : "Host";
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

  return tile;
}

function createEmptyTile(slotIndex) {
  const tile = document.createElement("div");
  tile.className = "tile-slot tile-empty";
  tile.dataset.slot = String(slotIndex);
  tile.id = "tile_slot_" + slotIndex;

  const isHostViewer = isHost;
  tile.innerHTML = `
    <div class="tile-empty-plus">+</div>
    <div class="tile-empty-text">${isHostViewer ? "Invite" : "Join"}</div>
  `;

  tile.addEventListener("click", () => {
    if (isHost) {
      openLayoutSheet();
    } else {
      requestToJoinAsGuest();
    }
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

function requestToJoinAsGuest() {
  if (isHost) return;
  if (!socket || !socket.connected) return alert("Please connect to live stream.");

  socket.emit("requestJoinGuest", {}, res => {
    if (res && res.ok) {
      addComment("System", "Guest seat request sent to the host.", true);
      alert("Your request to join the stage was sent to the host!");
    } else {
      alert((res && res.message) || "Could not request guest seat.");
    }
  });
}

function renderGuestManagement() {
  const list = $("guestManagementList");
  if (!list) return;
  list.innerHTML = "";

  if (connectedGuests.length === 0) {
    list.innerHTML = '<div style="font-size:12px; color:#777;">No guests currently on stage.</div>';
  } else {
    connectedGuests.forEach(g => {
      const row = document.createElement("div");
      row.style.cssText = "display:flex; align-items:center; justify-content:space-between; background:#22242a; padding:8px 12px; border-radius:10px;";
      row.innerHTML = `
        <div style="display:flex; align-items:center; gap:8px;">
          <span class="tile-level-badge">★1</span>
          <span style="font-size:12px; font-weight:600; color:#eee;">${escapeText(g.username)}</span>
        </div>
        <div style="display:flex; gap:6px;">
          ${isHost ? `
            <button type="button" class="lobby-btn" style="padding:4px 8px; font-size:11px;" onclick="window.__muteGuest('${g.userId}', ${!g.muted})">
              ${g.muted ? "Unmute" : "Mute"}
            </button>
            <button type="button" class="lobby-btn" style="padding:4px 8px; font-size:11px; border-color:#ff3b30; color:#ff3b30;" onclick="window.__kickGuest('${g.userId}')">
              Remove
            </button>
          ` : ''}
        </div>
      `;
      list.appendChild(row);
    });
  }

  // Render pending requests for host
  const reqList = $("guestRequestsList");
  if (!reqList) return;
  reqList.innerHTML = "";

  if (isHost && guestRequests.length > 0) {
    const title = document.createElement("h5");
    title.style.cssText = "font-size:12px; color:#ffd700; margin-bottom:6px;";
    title.textContent = `Pending Requests (${guestRequests.length})`;
    reqList.appendChild(title);

    guestRequests.forEach(req => {
      const row = document.createElement("div");
      row.style.cssText = "display:flex; align-items:center; justify-content:space-between; background:#28261e; border:1px solid #4a3e1a; padding:8px 12px; border-radius:10px;";
      row.innerHTML = `
        <span style="font-size:12px; font-weight:600; color:#fff;">${escapeText(req.username)}</span>
        <div style="display:flex; gap:6px;">
          <button type="button" class="lobby-btn primary" style="padding:4px 10px; font-size:11px;" onclick="window.__approveGuest('${req.userId}')">
            Approve
          </button>
          <button type="button" class="lobby-btn" style="padding:4px 8px; font-size:11px; border-color:#ff3b30; color:#ff3b30;" onclick="window.__rejectGuest('${req.userId}')">
            Decline
          </button>
        </div>
      `;
      reqList.appendChild(row);
    });
  }
}

window.__muteGuest = (userId, muted) => {
  if (!isHost || !socket) return;
  socket.emit("muteGuestAudio", { userId, muted }, res => {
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
  socket.emit("removeGuest", { userId }, res => {
    if (res && res.ok) {
      connectedGuests = connectedGuests.filter(x => x.userId !== userId);
      determineEffectiveMode();
      renderStageTiles();
      renderGuestManagement();
    }
  });
};

window.__approveGuest = (userId) => {
  if (!isHost || !socket) return;
  socket.emit("approveGuestRequest", { userId }, res => {
    if (res && res.ok) {
      guestRequests = guestRequests.filter(x => x.userId !== userId);
      if (res.guest && !connectedGuests.some(x => x.userId === res.guest.userId)) {
        connectedGuests.push(res.guest);
      }
      determineEffectiveMode();
      renderStageTiles();
      renderGuestManagement();
    }
  });
};

window.__rejectGuest = (userId) => {
  if (!isHost || !socket) return;
  socket.emit("rejectGuestRequest", { userId }, () => {
    guestRequests = guestRequests.filter(x => x.userId !== userId);
    renderGuestManagement();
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

  isApprovedGuest = false;
  cameraEnabled = true;
  micEnabled = true;
  $("dockMicBtn").classList.remove("active");
}

async function startLocalMedia() {
  if (!currentRoom || liveRoom) return;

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
      console.warn("LiveKit token unavailable:", credentials.message);
      return;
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

    // If host or approved guest, publish local media tracks
    const canPublish = isHost || isApprovedGuest;
    if (canPublish) {
      localTracks = await sdk.createLocalTracks({
        audio: true,
        video: { facingMode: "user" }
      });

      for (const track of localTracks) {
        await room.localParticipant.publishTrack(track);
      }

      rebindParticipantMedia();
    }
  } catch (error) {
    console.error("LiveKit connection error:", error);
  }
}

// -----------------------------------------------------------------------------
// ROOM LIFECYCLE & NAVIGATION
// -----------------------------------------------------------------------------

function showRoom(room) {
  currentRoom = room;
  $("lobbySection").hidden = true;
  $("broadcastSection").hidden = false;

  $("hostNameLabel").textContent = room.title || (isHost ? "You" : "BENEDICT Host");
  $("viewerCountPill").textContent = room.viewerCount || 1;

  if (isHost) {
    $("topActionBtn").textContent = "End";
    $("topActionBtn").style.background = "#ff3b30";
  } else {
    $("topActionBtn").textContent = "+ Join";
    $("topActionBtn").style.background = "#ff5e00";
  }

  // Set real connected guests from room state
  connectedGuests = Array.isArray(room.guests) ? [...room.guests] : [];
  currentLayout = room.layout || "grid-9";

  determineEffectiveMode();
  setLayout(currentLayout);

  fetchWalletBalance();
  fetchPackagesAndGifts();

  addComment("System", `Welcome to ${room.title || "BENEDICT Live"}!`, true);
}

function hideRoom() {
  stopLocalMedia();
  currentRoom = null;
  isHost = false;
  isApprovedGuest = false;
  connectedGuests = [];
  guestRequests = [];
  $("broadcastSection").hidden = true;
  $("lobbySection").hidden = false;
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
    $("goLiveBtn").disabled = true;
    return;
  }

  if (typeof window.io !== "function") {
    status("Socket client unavailable. Check connection.");
    return;
  }

  socket = window.io({ auth: { token } });

  socket.on("connect", () => {
    status("Connected securely to BENEDICT Live.");
    $("goLiveBtn").disabled = false;
    socket.emit("getLiveRooms");
  });

  socket.on("connect_error", err => {
    status("Live connection error: " + (err && err.message || "Please sign in again."));
  });

  socket.on("liveRoomsUpdated", list => {
    rooms = Array.isArray(list) ? list : [];
    renderRoomsList();
  });

  socket.on("liveRoomState", room => {
    if (!currentRoom && room && room.id) showRoom(room);
  });

  socket.on("liveViewerCount", data => {
    if (currentRoom && data && data.roomId === currentRoom.id) {
      currentRoom.viewerCount = data.viewerCount;
      $("viewerCountPill").textContent = data.viewerCount;
    }
  });

  socket.on("liveChatMessage", data => {
    if (!currentRoom || !data || data.roomId !== currentRoom.id) return;
    const authorName = "User " + String(data.userId || "").slice(-4);
    addComment(authorName, data.message || "", false, "★1");
  });

  socket.on("liveLike", data => {
    if (currentRoom && data && data.roomId === currentRoom.id) {
      addComment("Viewer", "sent likes ♥", true);
    }
  });

  socket.on("liveEnded", data => {
    if (currentRoom && data && data.roomId === currentRoom.id) {
      alert("This live broadcast has ended.");
      hideRoom();
      socket.emit("getLiveRooms");
    }
  });

  // Real Multi-Guest Events
  socket.on("liveGuestRequestReceived", req => {
    if (!isHost) return;
    if (!guestRequests.some(r => r.userId === req.userId)) {
      guestRequests.push(req);
      addComment("System", `${req.username} requested to join the stage.`, true);
      renderGuestManagement();
    }
  });

  socket.on("liveGuestApproved", async () => {
    isApprovedGuest = true;
    addComment("System", "Your guest seat was approved! Publishing audio and camera…", true);
    // Restart local media with publishing grant
    stopLocalMedia();
    await startLocalMedia();
  });

  socket.on("liveGuestRejected", () => {
    alert("The host declined your guest seat request.");
  });

  socket.on("liveGuestJoined", data => {
    if (data && data.guest) {
      if (!connectedGuests.some(g => g.userId === data.guest.userId)) {
        connectedGuests.push(data.guest);
      }
      addComment("System", `${data.guest.username} joined the stage!`, true);
      determineEffectiveMode();
      renderStageTiles();
      renderGuestManagement();
    }
  });

  socket.on("liveGuestLeft", data => {
    if (data && data.userId) {
      const g = connectedGuests.find(x => x.userId === data.userId);
      connectedGuests = connectedGuests.filter(x => x.userId !== data.userId);
      if (g) addComment("System", `${g.username} left the stage.`, true);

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

  socket.on("liveGuestKicked", () => {
    isApprovedGuest = false;
    alert("You were removed from the guest stage.");
    stopLocalMedia();
    startLocalMedia();
  });

  socket.on("liveGuestMuteChanged", data => {
    if (data && data.userId) {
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

  socket.on("liveLayoutChanged", data => {
    if (data && data.layout) {
      setLayout(data.layout, false);
    }
  });

  // Real Verified Gift Broadcast Event
  socket.on("liveGiftSent", data => {
    if (!currentRoom || !data || data.roomId !== currentRoom.id) return;
    if (data.senderId !== currentUserId) {
      triggerGiftBanner(data.senderName, data.giftName, data.giftEmoji);
    }
    if (data.hostDiamonds !== undefined) {
      hostDiamonds = data.hostDiamonds;
      $("diamondCountLabel").textContent = formatNumber(hostDiamonds);
    }
    addComment(data.senderName, `sent ${data.giftEmoji} ${data.giftName}!`, false, "💎VIP");
  });
}

// -----------------------------------------------------------------------------
// EVENT LISTENERS & CONTROLS
// -----------------------------------------------------------------------------

$("goLiveBtn").addEventListener("click", () => {
  const title = $("liveTitleInput").value.trim() || "BENEDICT Live Broadcast";
  if (!socket || !socket.connected) return alert("Please wait for connection to live server.");

  $("goLiveBtn").disabled = true;
  socket.emit("createLiveRoom", { title }, res => {
    $("goLiveBtn").disabled = false;
    if (!res || !res.ok) return alert(res && res.message || "Could not start live.");
    isHost = true;
    showRoom(res.room);
    startLocalMedia();
  });
});

$("refreshRoomsBtn").addEventListener("click", () => {
  if (socket && socket.connected) socket.emit("getLiveRooms");
});

$("lobbyBackBtn").addEventListener("click", () => {
  window.location.href = "/";
});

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
$("dockGuestBtn").addEventListener("click", openLayoutSheet);
$("layoutPickerBtn").addEventListener("click", openLayoutSheet);
$("closeLayoutSheet").addEventListener("click", closeLayoutSheet);
$("layoutSheetBackdrop").addEventListener("click", (e) => {
  if (e.target === $("layoutSheetBackdrop")) closeLayoutSheet();
});

function openLayoutSheet() {
  $("layoutSheetBackdrop").classList.add("open");
  renderGuestManagement();
}
function closeLayoutSheet() {
  $("layoutSheetBackdrop").classList.remove("open");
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

  addComment(currentUsername || "You", message, false, "★1");
  input.value = "";
  input.blur();
});

window.addEventListener("pagehide", stopLocalMedia);
window.addEventListener("beforeunload", () => {
  if (socket && currentRoom && !isHost) socket.emit("leaveLiveRoom");
});


// =======================================================
// GUEST STAGE FIT
// Shrinks multi-guest grids (proportionally, centered) so every seat row
// stays visible between the top bar and the dock, e.g. when the keyboard is open
// or on short screens. Solo mode is left untouched.
// =======================================================
let guestStageFitFrame = 0;

function scheduleGuestStageFit() {
  if (guestStageFitFrame) cancelAnimationFrame(guestStageFitFrame);
  guestStageFitFrame = requestAnimationFrame(() => {
    guestStageFitFrame = 0;
    fitGuestStage();
  });
}

function fitGuestStage() {
  const root = document.documentElement;
  const wrapper = $("stageWrapper");
  const grid = $("stageGrid");
  const app = document.querySelector(".live-app");
  const dock = document.querySelector(".live-dock");
  if (!wrapper || !grid || !app) return;

  grid.style.width = "";
  grid.style.marginLeft = "";
  grid.style.marginRight = "";

  if (!wrapper.classList.contains("mode-guests")) {
    root.style.removeProperty("--stage-available-height");
    return;
  }

  const appRect = app.getBoundingClientRect();
  const fullWidth = grid.getBoundingClientRect().width;
  if (!appRect.height || !fullWidth) return;

  const keyboardOpen = document.body.classList.contains("keyboard-open");
  const wrapperStyle = getComputedStyle(wrapper);
  const padY = (parseFloat(wrapperStyle.paddingTop) || 0) + (parseFloat(wrapperStyle.paddingBottom) || 0);
  const stageTop = wrapper.getBoundingClientRect().top - appRect.top;
  const dockHeight = dock ? dock.getBoundingClientRect().height : 0;

  // Space between the stage top and the dock top.
  let available = Math.floor(appRect.height - stageTop - dockHeight - 4);
  root.style.setProperty("--stage-available-height", `${Math.max(0, available)}px`);

  // With the keyboard closed, respect the stage's own CSS max-height (leaves room for comments).
  if (!keyboardOpen) {
    const cssMax = parseFloat(wrapperStyle.maxHeight);
    if (Number.isFinite(cssMax)) available = Math.min(available, cssMax);
  }
  const target = available - padY;
  if (target <= 0) return;

  const naturalHeight = grid.getBoundingClientRect().height;
  if (naturalHeight <= target + 0.5) return;

  const minWidth = fullWidth * 0.35;
  const applyWidth = (w) => {
    const width = Math.max(minWidth, Math.min(fullWidth, w));
    grid.style.width = `${width}px`;
    grid.style.marginLeft = "auto";
    grid.style.marginRight = "auto";
    return grid.getBoundingClientRect().height;
  };

  // Tile heights follow width via aspect-ratio, so height is ~linear in width.
  let w1 = fullWidth * (target / naturalHeight);
  let h1 = applyWidth(w1);
  if (h1 > target + 0.5 && fullWidth - w1 > 1) {
    const slope = (naturalHeight - h1) / (fullWidth - w1);
    if (slope > 0) applyWidth(w1 - (h1 - target) / slope - 1);
  }
}

// =======================================================
// MOBILE KEYBOARD & VIEWPORT PINNING CONTROLLER
// Prevents virtual keyboard from scrolling stage / top bar off-screen
// =======================================================
function setupViewportHandler() {
  const root = document.documentElement;
  let baseHeight = window.innerHeight;

  const resetScroll = () => {
    if (window.scrollY !== 0 || document.documentElement.scrollTop !== 0 || document.body.scrollTop !== 0) {
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }
  };

  // Reads the keyboard rectangle from the VirtualKeyboard API (Chromium/Android) when supported.
  // Only reports a height when the browser overlays the keyboard on top of content.
  const readVirtualKeyboardHeight = () => {
    const vk = navigator.virtualKeyboard;
    if (!vk || !vk.boundingRect) return 0;
    return Math.max(0, Math.round(vk.boundingRect.height || 0));
  };

  const isEditableFocused = () => {
    const el = document.activeElement;
    if (!el || el === document.body) return false;
    return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
  };

  const updateViewport = () => {
    resetScroll();
    const chatInput = $("chatInput");
    const isInputFocused = chatInput && document.activeElement === chatInput;

    const vv = window.visualViewport;
    const layoutHeight = window.innerHeight;
    const visibleHeight = vv ? vv.height : layoutHeight;
    // Android Chrome / WebViews may pan the visual viewport instead of resizing it.
    // offsetTop is how far the visible area has been pushed down inside the layout viewport.
    const visibleTop = vv ? Math.max(0, vv.offsetTop) : 0;

    // Track the keyboard-closed height so a resized layout viewport can be measured.
    if (!isEditableFocused()) baseHeight = layoutHeight;
    else if (layoutHeight > baseHeight) baseHeight = layoutHeight;

    // Keyboard height = layout shrink (resizes-content / adjustResize)
    //                 + visual viewport shrink inside the layout viewport (resizes-visual / overlay)
    const resizedBy = Math.max(0, baseHeight - layoutHeight);
    const overlaidBy = Math.max(0, layoutHeight - visibleHeight);
    const vkHeight = readVirtualKeyboardHeight();
    const keyboardHeight = Math.round(Math.max(resizedBy + overlaidBy, vkHeight));
    const isKeyboardOpen = isInputFocused || keyboardHeight > 100;

    // Visible app height: the visual viewport, further reduced if the VirtualKeyboard API
    // reports an overlaying keyboard that the visual viewport does not account for.
    let appHeight = visibleHeight;
    if (vkHeight > resizedBy + overlaidBy + 1) {
      appHeight = Math.min(appHeight, layoutHeight - vkHeight);
    }
    appHeight = Math.max(0, Math.round(appHeight));

    root.style.setProperty("--app-height", `${appHeight}px`);
    // Pin the app to the visible area so the dock sits directly on top of the keyboard.
    root.style.setProperty("--app-offset-top", `${isKeyboardOpen ? Math.round(visibleTop) : 0}px`);
    root.style.setProperty("--keyboard-height", `${isKeyboardOpen ? keyboardHeight : 0}px`);
    document.body.classList.toggle("keyboard-open", isKeyboardOpen);

    scheduleGuestStageFit();
  };

  if (navigator.virtualKeyboard && typeof navigator.virtualKeyboard.addEventListener === "function") {
    navigator.virtualKeyboard.addEventListener("geometrychange", updateViewport);
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", updateViewport);
    window.visualViewport.addEventListener("scroll", updateViewport);
  }
  window.addEventListener("resize", updateViewport);
  window.addEventListener("scroll", resetScroll);
  window.addEventListener("orientationchange", () => {
    setTimeout(() => {
      // Don't treat a keyboard-shrunk height as the new keyboard-closed baseline
      if (!isEditableFocused()) baseHeight = window.innerHeight;
      updateViewport();
    }, 200);
  });

  const chatInput = $("chatInput");
  if (chatInput) {
    chatInput.addEventListener("focus", () => {
      document.body.classList.add("chat-focus");
      document.body.classList.add("keyboard-open");
      requestAnimationFrame(resetScroll);
      setTimeout(resetScroll, 50);
      setTimeout(resetScroll, 150);
      setTimeout(updateViewport, 200);
    });

    chatInput.addEventListener("blur", () => {
      document.body.classList.remove("chat-focus");
      document.body.classList.remove("keyboard-open");
      requestAnimationFrame(resetScroll);
      setTimeout(resetScroll, 50);
      setTimeout(updateViewport, 150);
    });
  }

  // Tapping the video stage or comments stream dismisses keyboard and blurs input
  const stageWrapper = $("stageWrapper");
  if (stageWrapper) {
    stageWrapper.addEventListener("touchstart", () => {
      if (document.activeElement === chatInput) {
        chatInput.blur();
      }
    }, { passive: true });
  }

  const commentsContainer = $("commentsContainer");
  if (commentsContainer) {
    commentsContainer.addEventListener("touchstart", () => {
      if (document.activeElement === chatInput) {
        chatInput.blur();
      }
    }, { passive: true });
  }

  updateViewport();
}

// Init
setupViewportHandler();
connect();

})();
