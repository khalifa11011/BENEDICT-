(() => {
"use strict";

const $ = (id) => document.getElementById(id);

// State
let socket = null;
let currentRoom = null;
let isHost = false;
let rooms = [];
let liveRoom = null;
let localTracks = [];
let remoteMedia = new Map();
let cameraEnabled = true;
let micEnabled = true;

// TikTok Live Multi-Guest & UI State
let currentLayout = "grid-9"; // Default to the 3x3 layout from screenshot
let userCoins = 1500;
let hostDiamonds = 1000;
let connectedGuests = [
  { id: "g1", name: "Jokers TROUBLE 😡", level: 34, avatar: "J", speaking: false, muted: false },
  { id: "g2", name: "Ab nice", level: 32, avatar: "A", speaking: false, muted: false },
  { id: "g3", name: "UNKNOWN 🥶", level: 3, avatar: "U", speaking: true, muted: false },
  { id: "g4", name: "dangerous sn...", level: 32, avatar: "D", speaking: false, muted: true }
];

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
  return String(num);
}

// -----------------------------------------------------------------------------
// STAGE & 9 MULTI-GUEST LAYOUT ENGINE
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

function setLayout(layoutName) {
  if (!LAYOUT_CAPACITIES[layoutName]) layoutName = "grid-9";
  currentLayout = layoutName;

  const stageWrapper = $("stageWrapper");
  const stageGrid = $("stageGrid");

  // Switch between Solo full-screen mode vs Multi-Guest mode
  if (currentLayout === "solo") {
    stageWrapper.classList.remove("mode-guests");
    stageWrapper.classList.add("mode-solo");
  } else {
    stageWrapper.classList.remove("mode-solo");
    stageWrapper.classList.add("mode-guests");
  }

  // Handle PK Battle banner bar
  if (currentLayout === "battle") {
    $("broadcastSection").classList.add("pk-active");
  } else {
    $("broadcastSection").classList.remove("pk-active");
  }

  // Update layout classes on grid
  stageGrid.className = "stage-grid layout-" + currentLayout;

  // Highlight selected layout card in sheet
  document.querySelectorAll(".layout-card").forEach(card => {
    if (card.dataset.layout === currentLayout) {
      card.classList.add("selected");
    } else {
      card.classList.remove("selected");
    }
  });

  renderStageTiles();
}

function renderStageTiles() {
  const stageGrid = $("stageGrid");
  stageGrid.innerHTML = "";

  const capacity = LAYOUT_CAPACITIES[currentLayout] || 9;

  // Slot 0: HOST
  const hostSlot = createHostTile();
  stageGrid.appendChild(hostSlot);

  // If Solo mode, only 1 slot
  if (capacity === 1) return;

  // Render guests or empty invite slots up to capacity
  for (let i = 1; i < capacity; i++) {
    const guestIndex = i - 1;
    if (guestIndex < connectedGuests.length) {
      const guest = connectedGuests[guestIndex];
      const guestTile = createGuestTile(guest, i);
      stageGrid.appendChild(guestTile);
    } else {
      const emptyTile = createEmptyTile(i);
      stageGrid.appendChild(emptyTile);
    }
  }
}

function createHostTile() {
  const tile = document.createElement("div");
  tile.className = "tile-slot";
  tile.dataset.slot = "0";
  tile.id = "hostTileSlot";

  // Video container or local video element
  const videoEl = document.createElement("video");
  videoEl.id = "localVideo";
  videoEl.autoplay = true;
  videoEl.playsInline = true;
  videoEl.muted = true;
  videoEl.style.display = "none";
  tile.appendChild(videoEl);

  // Fallback centered avatar
  const avatar = document.createElement("div");
  avatar.className = "tile-avatar-center";
  avatar.id = "hostTileAvatar";
  avatar.textContent = isHost ? "You" : "Host";
  tile.appendChild(avatar);

  // Top-left Host Badge
  const badgeWrap = document.createElement("div");
  badgeWrap.className = "tile-badge-top-left";
  badgeWrap.innerHTML = '<span class="tile-host-tag">Host</span>';
  tile.appendChild(badgeWrap);

  // Bottom-left Diamond Icon
  const diamond = document.createElement("span");
  diamond.className = "tile-diamond-icon";
  diamond.textContent = "💎";
  tile.appendChild(diamond);

  return tile;
}

function createGuestTile(guest, slotIndex) {
  const tile = document.createElement("div");
  tile.className = "tile-slot" + (guest.speaking ? " speaking" : "");
  tile.dataset.slot = String(slotIndex);
  tile.dataset.guestId = guest.id;

  // Remote video container if stream exists
  const remoteVideo = document.createElement("video");
  remoteVideo.id = "guestVideo_" + guest.id;
  remoteVideo.autoplay = true;
  remoteVideo.playsInline = true;
  remoteVideo.style.display = "none";
  tile.appendChild(remoteVideo);

  // Center Avatar
  const avatar = document.createElement("div");
  avatar.className = "tile-avatar-center";
  avatar.id = "guestAvatar_" + guest.id;
  avatar.textContent = guest.avatar || guest.name.charAt(0);
  tile.appendChild(avatar);

  // Top-left Level Star Badge
  const badgeWrap = document.createElement("div");
  badgeWrap.className = "tile-badge-top-left";
  badgeWrap.innerHTML = `<span class="tile-level-badge">★${guest.level || 1}</span>`;
  tile.appendChild(badgeWrap);

  // Bottom Name Pill & Mic Status
  const namePill = document.createElement("div");
  namePill.className = "tile-name-pill";
  namePill.innerHTML = `
    <span class="tile-name-text">${escapeText(guest.name)}</span>
    ${guest.muted ? '<span class="tile-mic-status">🔇</span>' : ''}
  `;
  tile.appendChild(namePill);

  return tile;
}

function createEmptyTile(slotIndex) {
  const tile = document.createElement("div");
  tile.className = "tile-slot tile-empty";
  tile.dataset.slot = String(slotIndex);
  tile.innerHTML = `
    <div class="tile-empty-plus">+</div>
    <div class="tile-empty-text">Invite</div>
  `;
  tile.addEventListener("click", () => {
    openLayoutSheet();
  });
  return tile;
}

// -----------------------------------------------------------------------------
// LIVE COMMENTS & SYSTEM EVENTS
// -----------------------------------------------------------------------------

function addComment(author, message, isSystem = false, badgeText = "★32") {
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
// GIFTS, COINS & ANIMATIONS
// -----------------------------------------------------------------------------

function sendGift(giftName, giftEmoji, cost) {
  if (userCoins < cost) {
    alert("Insufficient coins! Please recharge your coin balance.");
    return;
  }

  userCoins -= cost;
  $("userCoinBalance").textContent = userCoins.toLocaleString();

  hostDiamonds += Math.floor(cost * 0.7);
  $("diamondCountLabel").textContent = formatNumber(hostDiamonds);

  // Trigger floating banner animation
  triggerGiftBanner("You", giftName, giftEmoji);

  // Emit to room chat
  if (socket && currentRoom) {
    socket.emit("liveChatMessage", {
      message: `sent ${giftEmoji} ${giftName}!`
    });
  }

  addComment("You", `sent ${giftEmoji} ${giftName}!`, false, "💎VIP");
  closeGiftSheet();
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
// BOTTOM SHEETS
// -----------------------------------------------------------------------------

function openLayoutSheet() {
  $("layoutSheetBackdrop").classList.add("open");
  renderGuestManagement();
}
function closeLayoutSheet() {
  $("layoutSheetBackdrop").classList.remove("open");
}

function openGiftSheet() {
  $("giftSheetBackdrop").classList.add("open");
}
function closeGiftSheet() {
  $("giftSheetBackdrop").classList.remove("open");
}

function renderGuestManagement() {
  const list = $("guestManagementList");
  if (!list) return;
  list.innerHTML = "";

  connectedGuests.forEach((g, idx) => {
    const row = document.createElement("div");
    row.style.cssText = "display:flex; align-items:center; justify-content:space-between; background:#22242a; padding:8px 12px; border-radius:10px;";
    row.innerHTML = `
      <div style="display:flex; align-items:center; gap:8px;">
        <span class="tile-level-badge">★${g.level}</span>
        <span style="font-size:12px; font-weight:600; color:#eee;">${escapeText(g.name)}</span>
      </div>
      <div style="display:flex; gap:6px;">
        <button type="button" class="lobby-btn" style="padding:4px 8px; font-size:11px;" onclick="window.__toggleGuestMute(${idx})">
          ${g.muted ? "Unmute" : "Mute"}
        </button>
        <button type="button" class="lobby-btn" style="padding:4px 8px; font-size:11px; border-color:#ff3b30; color:#ff3b30;" onclick="window.__kickGuest(${idx})">
          Disconnect
        </button>
      </div>
    `;
    list.appendChild(row);
  });

  const inviteAction = document.createElement("button");
  inviteAction.className = "lobby-btn primary";
  inviteAction.style.cssText = "width:100%; margin-top:8px; padding:10px;";
  inviteAction.textContent = "+ Invite Another Guest";
  inviteAction.onclick = () => {
    const newGuest = {
      id: "g_" + Date.now(),
      name: "Guest " + (connectedGuests.length + 1),
      level: Math.floor(Math.random() * 40) + 1,
      avatar: "G",
      speaking: false,
      muted: false
    };
    connectedGuests.push(newGuest);
    renderStageTiles();
    renderGuestManagement();
    addComment("System", `${newGuest.name} joined the stage!`, true);
  };
  list.appendChild(inviteAction);
}

window.__toggleGuestMute = (idx) => {
  if (connectedGuests[idx]) {
    connectedGuests[idx].muted = !connectedGuests[idx].muted;
    renderStageTiles();
    renderGuestManagement();
  }
};

window.__kickGuest = (idx) => {
  if (connectedGuests[idx]) {
    const kicked = connectedGuests.splice(idx, 1)[0];
    renderStageTiles();
    renderGuestManagement();
    addComment("System", `${kicked.name} left the stage.`, true);
  }
};

// -----------------------------------------------------------------------------
// LIVEKIT WEBRTC STREAMING INTEGRATION (PRESERVED)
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

  remoteMedia.forEach(item => {
    try { item.track.detach(item.element); } catch (_) {}
    item.element.remove();
  });
  remoteMedia.clear();

  const localVideo = $("localVideo");
  if (localVideo) {
    localVideo.srcObject = null;
    localVideo.style.display = "none";
  }
  const hostAvatar = $("hostTileAvatar");
  if (hostAvatar) hostAvatar.style.display = "flex";

  cameraEnabled = true;
  micEnabled = true;
  $("dockMicBtn").classList.remove("active");
}

async function startLocalMedia() {
  if (!currentRoom || liveRoom) return;

  const sdk = window.LiveKit;
  if (!sdk || !sdk.Room || !sdk.createLocalTracks) {
    console.warn("LiveKit client script not loaded; running with native media simulation.");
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
      console.warn("LiveKit token not provided:", credentials.message);
      return;
    }

    const room = new sdk.Room({
      adaptiveStream: true,
      dynacast: true
    });
    liveRoom = room;

    room.on(sdk.RoomEvent.TrackSubscribed, (track, publication, participant) => {
      if (!currentRoom || liveRoom !== room) return;

      const element = document.createElement(
        track.kind === "video" ? "video" : "audio"
      );
      element.autoplay = true;
      element.playsInline = true;

      if (track.kind === "video") {
        element.style.width = "100%";
        element.style.height = "100%";
        element.style.objectFit = "cover";

        // Attach to host or guest slot
        const hostTile = $("hostTileSlot");
        if (hostTile && !isHost) {
          hostTile.appendChild(element);
          $("hostTileAvatar").style.display = "none";
        }
      }

      track.attach(element);
      remoteMedia.set(track.sid, { track, element });
      element.play().catch(() => {});
    });

    room.on(sdk.RoomEvent.TrackUnsubscribed, track => {
      const item = remoteMedia.get(track.sid);
      if (item) {
        try { track.detach(item.element); } catch (_) {}
        item.element.remove();
        remoteMedia.delete(track.sid);
      }
    });

    await room.connect(credentials.serverUrl, credentials.token);

    if (isHost) {
      localTracks = await sdk.createLocalTracks({
        audio: true,
        video: { facingMode: "user" }
      });

      for (const track of localTracks) {
        await room.localParticipant.publishTrack(track);
        if (track.kind === "video") {
          const localVideo = $("localVideo");
          if (localVideo) {
            track.attach(localVideo);
            localVideo.style.display = "block";
            const avatar = $("hostTileAvatar");
            if (avatar) avatar.style.display = "none";
          }
        }
      }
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

  setLayout("grid-9");

  // Initial welcome comments
  addComment("System", `Welcome to ${room.title || "BENEDICT Live"}!`, true);
  addComment("Jokers TROUBLE 😡", "followed the LIVE creator", true);
  addComment("dangerous snow ❄️", "Ok thanks for hosting", false, "★32");
  addComment("UNKNOWN 🥶", "Live looking great!", false, "★3");
}

function hideRoom() {
  stopLocalMedia();
  currentRoom = null;
  isHost = false;
  $("broadcastSection").hidden = true;
  $("lobbySection").hidden = false;
  $("commentsScroll").innerHTML = "";
  closeLayoutSheet();
  closeGiftSheet();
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
// SOCKET.IO CONNECTION & EVENTS (100% PRESERVED)
// -----------------------------------------------------------------------------

function connect() {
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
    addComment(authorName, data.message || "", false, "★12");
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
    // Request to join multi-guest
    const name = "You (" + (localStorage.getItem("username") || "Guest") + ")";
    connectedGuests.push({
      id: "guest_me",
      name,
      level: 25,
      avatar: "Y",
      speaking: false,
      muted: false
    });
    renderStageTiles();
    addComment("System", `${name} joined the multi-guest stage!`, true);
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

// Layout selector clicks
document.querySelectorAll(".layout-card").forEach(card => {
  card.addEventListener("click", () => {
    const layout = card.dataset.layout;
    if (layout) {
      setLayout(layout);
      closeLayoutSheet();
    }
  });
});

// Dock Gift & Rose buttons
$("dockRoseBtn").addEventListener("click", () => {
  sendGift("Rose", "🌹", 1);
});
$("dockGiftBtn").addEventListener("click", openGiftSheet);
$("closeGiftSheet").addEventListener("click", closeGiftSheet);
$("giftSheetBackdrop").addEventListener("click", (e) => {
  if (e.target === $("giftSheetBackdrop")) closeGiftSheet();
});

document.querySelectorAll(".gift-card").forEach(card => {
  card.addEventListener("click", () => {
    const cost = parseInt(card.dataset.cost, 10) || 1;
    const name = card.dataset.name || "Gift";
    const emoji = card.dataset.emoji || "🎁";
    sendGift(name, emoji, cost);
  });
});

$("rechargeCoinsBtn").addEventListener("click", () => {
  userCoins += 1000;
  $("userCoinBalance").textContent = userCoins.toLocaleString();
  alert("Recharged 1,000 coins successfully! Current balance: " + userCoins.toLocaleString());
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

  addComment("You", message, false, "★25");
  input.value = "";
});

window.addEventListener("pagehide", stopLocalMedia);
window.addEventListener("beforeunload", () => {
  if (socket && currentRoom && !isHost) socket.emit("leaveLiveRoom");
});

// Init
connect();

})();
