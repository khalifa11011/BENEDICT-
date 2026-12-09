(function () {
  "use strict";
  if (!document.body.matches('[data-page="notifications"]')) return;

  const token = typeof window.getToken === "function"
    ? window.getToken()
    : localStorage.getItem("token") || "";

  const list = document.getElementById("ntList");
  const readAllBtn = document.getElementById("ntReadAll");
  let items = [];
  let filter = "all";
  const openGroups = {};

  // Friend requests: senderId -> pending request id (GET /api/friends/requests)
  let pendingBySender = {};
  const resolved = {};   // senderId -> "accepted" | "rejected", answered on this page
  let reqShown = {};     // reset every render so only the newest request gets buttons

  function loadRequests() {
    return api("/api/friends/requests").then(data => {
      pendingBySender = {};
      (Array.isArray(data) ? data : []).forEach(request => {
        if (request && request.sender) {
          pendingBySender[String(request.sender._id || request.sender)] = String(request._id);
        }
      });
    }).catch(() => { pendingBySender = {}; });   // page still works without buttons
  }

  function senderId(note) {
    return note && note.fromUser ? String(note.fromUser._id || note.fromUser.username || "") : "";
  }

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, c => ({
      "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#039;"
    })[c]);
  }

  function api(path, method) {
    return fetch(path, {
      method: method || "GET",
      headers: { Authorization: "Bearer " + token }
    }).then(async response => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Request failed");
      return data;
    });
  }

  function kind(note) {
    const type = String(note.type || "").toLowerCase();
    const message = String(note.message || "").toLowerCase();

    if (/login|sign_?in|security/.test(type) ||
        /sign-in|signed in|new login/.test(message)) return "security";
    if (/live/.test(type)) return "live";
    if (/gift/.test(type)) return "gifts";
    if (/friend|follow/.test(type)) return "friends";
    if (type === "message") return "message";
    return "social";
  }

  function typeIcon(note) {
    const type = String(note.type || "").toLowerCase();
    let paths = "";

    if (type === "comment" || type === "message") {
      paths = '<path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l-1-4.5A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8 11h8M8 14h5"/>';
    } else if (type === "follow" || type === "friend_request" || type === "friend_accept") {
      paths = '<circle cx="9" cy="8" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0M17 8v6M14 11h6"/>';
    } else if (kind(note) === "live") {
      paths = '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>';
    } else if (kind(note) === "gifts") {
      paths = '<path d="M3 10h18v11H3zM2 6h20v4H2zM12 6v15M12 6H7.5a2.5 2.5 0 1 1 2.5-2.5V6ZM12 6h4.5A2.5 2.5 0 1 0 14 3.5V6Z"/>';
    } else {
      paths = '<path d="M20.8 8.8c0 5.2-8.8 10-8.8 10s-8.8-4.8-8.8-10A4.8 4.8 0 0 1 12 6.1a4.8 4.8 0 0 1 8.8 2.7Z"/>';
    }

    return '<span class="nt-badge" aria-hidden="true"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg></span>';
  }

  function relativeTime(value) {
    const timestamp = new Date(value).getTime();
    if (!Number.isFinite(timestamp)) return "";
    const seconds = Math.max(1, (Date.now() - timestamp) / 1000);
    if (seconds < 60) return "Just now";
    if (seconds < 3600) return Math.floor(seconds / 60) + "m";
    if (seconds < 86400) return Math.floor(seconds / 3600) + "h";
    if (seconds < 604800) return Math.floor(seconds / 86400) + "d";
    return new Date(value).toLocaleDateString(undefined, { month:"short", day:"numeric" });
  }

  function bucket(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "Earlier";
    date.setHours(0, 0, 0, 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = Math.round((today - date) / 86400000);
    return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? "This week" : "Earlier";
  }

  function avatar(note) {
    if (kind(note) === "security") {
      return '<div class="nt-av"><div class="nt-sys"><svg viewBox="0 0 24 24" width="20" height="20"><path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 12l2 2 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></div></div>';
    }

    const user = note.fromUser || {};
    const username = user.username || "?";
    const picture = user.profilePicture
      ? '<img src="' + esc(user.profilePicture) + '" alt="" loading="lazy">'
      : '<div class="nt-init">' + esc(username.charAt(0).toUpperCase()) + '</div>';

    return '<div class="nt-av">' + picture + typeIcon(note) + '</div>';
  }

  function defaultText(note) {
    const type = String(note.type || "").toLowerCase();

    switch (type) {
      case "reaction": return "liked your post";
      case "comment": return "commented on your post";
      case "follow": return "started following you";
      case "friend_request": return "sent you a friend request";
      case "friend_accept": return "accepted your friend request";
      case "message": return "sent you a message";
      default:
        if (kind(note) === "live") return "is live now";
        if (kind(note) === "security") return "Sign-in activity was detected on your account";
        return note.message || "sent you a notification";
    }
  }

  function requestRow(note) {
    const uid = esc(senderId(note));
    return '<div class="nt-row nt-req' + (note.read ? "" : " is-unread") +
      '" data-id="' + esc(note._id) + '" role="button" tabindex="0">' +
      avatar(note) +
      '<div class="nt-body"><p class="nt-text"><b>' + esc(note.fromUser.username || "Someone") +
      '</b> sent you a friend request</p>' +
      '<div class="nt-time">' + relativeTime(note.createdAt) + '</div>' +
      '<div class="nt-actions">' +
        '<button type="button" class="nt-btn nt-btn--gold" data-fr="accept" data-uid="' + uid + '">Confirm</button>' +
        '<button type="button" class="nt-btn" data-fr="reject" data-uid="' + uid + '">Delete</button>' +
      '</div></div></div>';
  }

  function messageStack(group) {
    const first = group[0];
    const unread = group.some(note => !note.read);
    return '<button type="button" class="nt-row' + (unread ? " is-unread" : "") +
      '" data-msg-group="' + group.map(note => esc(note._id)).join(",") + '">' +
      avatar(first) +
      '<div class="nt-body"><p class="nt-text"><b>' + esc(first.fromUser.username || "Someone") +
      '</b> sent you ' + group.length + ' messages</p>' +
      '<div class="nt-time">' + relativeTime(first.createdAt) + '</div></div>' +
      (unread ? '<span class="nt-dot" aria-label="Unread"></span>' : "") +
      '</button>';
  }

  function row(note) {
    const uid = senderId(note);
    const type = String(note.type || "").toLowerCase();
    if (type === "friend_request" && uid && pendingBySender[uid] && !reqShown[uid]) {
      reqShown[uid] = true;
      return requestRow(note);
    }
    const security = kind(note) === "security";
    const username = note.fromUser && note.fromUser.username;
    let message = defaultText(note);

    // For unknown notification types, avoid repeating the sender's name.
    if (!security && username && message === note.message) {
      const prefix = new RegExp("^" + username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s+", "i");
      message = message.replace(prefix, "");
    }

    const who = security ? "" : "<b>" + esc(username || "Someone") + "</b> ";
    if (type === "friend_request" && resolved[uid]) {
      message = resolved[uid] === "accepted" ? "is now your friend" : "friend request deleted";
    }
    return '<button type="button" class="nt-row' +
      (note.read ? "" : " is-unread") + '" data-id="' + esc(note._id) + '">' +
      avatar(note) +
      '<div class="nt-body"><p class="nt-text">' + who + esc(message) +
      '</p><div class="nt-time">' + relativeTime(note.createdAt) + '</div></div>' +
      (note.read ? "" : '<span class="nt-dot" aria-label="Unread"></span>') +
      '</button>';
  }

  function securityStack(group, key) {
    const unread = group.some(note => !note.read);
    const open = !!openGroups[key];
    const count = group.length;
    const label = count + (count === 1
      ? " sign-in to your account was detected"
      : " sign-ins to your account were detected");

    return '<button type="button" class="nt-row' +
      (unread ? " is-unread" : "") + '" data-stack="' + esc(key) + '">' +
      avatar(group[0]) +
      '<div class="nt-body"><p class="nt-text"><b>' + esc(label) +
      '</b></p><div class="nt-time">Latest ' +
      relativeTime(group[0].createdAt) + '</div></div>' +
      '<span class="nt-chev">' + (open ? "▲" : "▼") + '</span></button>' +
      '<div class="nt-sub' + (open ? " is-open" : "") + '">' +
      group.map(row).join("") + '</div>';
  }

  function updateCounts() {
    const counts = { all:items.length, live:0, friends:0, gifts:0 };
    items.forEach(note => {
      const category = kind(note);
      if (Object.prototype.hasOwnProperty.call(counts, category)) counts[category]++;
    });
    Object.keys(counts).forEach(key => {
      const element = document.querySelector('[data-count="' + key + '"]');
      if (element) element.textContent = counts[key] || "";
    });
    readAllBtn.disabled = !items.some(note => !note.read);
  }

  function render() {
    reqShown = {};
    updateCounts();
    const visible = items.filter(note => filter === "all" || kind(note) === filter);

    if (!visible.length) {
      const labels = {
        all:"notifications", live:"LIVE alerts",
        friends:"friend activity", gifts:"gifts"
      };
      list.innerHTML = '<div class="nt-empty"><div class="nt-sys">♧</div>' +
        '<h3>No ' + labels[filter] + ' yet</h3>' +
        '<p>When something happens, you’ll see it here.</p></div>';
      return;
    }

    const groups = ["Today", "Yesterday", "This week", "Earlier"];
    let html = "";

    groups.forEach(groupName => {
      const dated = visible.filter(note => bucket(note.createdAt) === groupName);
      if (!dated.length) return;

      html += '<div class="nt-group">' + groupName + '</div>';

      // Collapse consecutive sign-in alerts into one expandable row.
      for (let i = 0; i < dated.length;) {
        // Collapse back-to-back messages from the same person into one row.
        if (kind(dated[i]) === "message" && senderId(dated[i])) {
          const sender = senderId(dated[i]);
          let k = i + 1;
          while (k < dated.length && kind(dated[k]) === "message" && senderId(dated[k]) === sender) k++;
          const messages = dated.slice(i, k);
          html += messages.length > 1 ? messageStack(messages) : row(dated[i]);
          i = k;
          continue;
        }
        if (kind(dated[i]) !== "security") {
          html += row(dated[i++]);
          continue;
        }
        const run = [dated[i]];
        let j = i + 1;
        while (j < dated.length && kind(dated[j]) === "security") {
          run.push(dated[j++]);
        }
        html += run.length > 1
          ? securityStack(run, groupName + ":" + dated[i]._id)
          : row(dated[i]);
        i = j;
      }
    });

    list.innerHTML = html;
  }

  function toast(message) {
    let element = document.querySelector(".nt-toast");
    if (!element) {
      element = document.createElement("div");
      element.className = "nt-toast";
      document.body.appendChild(element);
    }
    element.textContent = message;
    element.classList.add("show");
    clearTimeout(element._timer);
    element._timer = setTimeout(() => element.classList.remove("show"), 2200);
  }

  function markRead(note) {
    if (note.read) return Promise.resolve();
    note.read = true;
    render();
    return api("/api/notifications/" + encodeURIComponent(note._id) + "/read", "PUT")
      .catch(error => {
        note.read = false;
        render();
        toast(error.message || "Couldn't update notification");
        throw error;
      });
  }

  function openChat(note) {
    if (typeof window.openNotificationTarget === "function") {
      window.openNotificationTarget(note);
    } else if (note.fromUser && note.fromUser._id) {
      location.href = "/chat.html?user=" + encodeURIComponent(note.fromUser._id);
    }
  }

  list.addEventListener("click", event => {
    // Confirm / Delete on a friend request
    const action = event.target.closest("[data-fr]");
    if (action) {
      const uid = action.dataset.uid;
      const requestId = pendingBySender[uid];
      const choice = action.dataset.fr;   // "accept" or "reject"
      if (!requestId) return;
      const buttons = action.parentNode.querySelectorAll("button");
      buttons.forEach(button => { button.disabled = true; });

      api("/api/friends/" + choice + "/" + encodeURIComponent(requestId), "PUT")
        .then(() => {
          delete pendingBySender[uid];
          resolved[uid] = choice === "accept" ? "accepted" : "rejected";
          items.forEach(note => {
            if (String(note.type).toLowerCase() === "friend_request" && senderId(note) === uid) {
              markRead(note).catch(() => {});
            }
          });
          render();
          toast(choice === "accept" ? "Friend request accepted" : "Request deleted");
        })
        .catch(error => {
          buttons.forEach(button => { button.disabled = false; });
          toast(error.message || "Couldn't update. Try again.");
        });
      return;
    }

    // Grouped messages: mark all read, open the chat
    const messageGroup = event.target.closest("[data-msg-group]");
    if (messageGroup) {
      const ids = messageGroup.dataset.msgGroup.split(",");
      const group = items.filter(note => ids.includes(String(note._id)));
      if (!group.length) return;
      Promise.all(group.map(note => markRead(note).catch(() => {})))
        .then(() => openChat(group[0]));
      return;
    }

    const stack = event.target.closest("[data-stack]");
    if (stack) {
      const key = stack.getAttribute("data-stack");
      openGroups[key] = !openGroups[key];
      render();
      return;
    }

    const element = event.target.closest(".nt-row[data-id]");
    if (!element) return;

    const note = items.find(item => String(item._id) === element.dataset.id);
    if (!note) return;

    markRead(note).then(() => {
      if (typeof window.openNotificationTarget === "function") {
        window.openNotificationTarget(note);
      }
    }).catch(() => {});
  });

  readAllBtn.addEventListener("click", () => {
    const previous = items.map(note => note.read);
    items.forEach(note => { note.read = true; });
    render();

    api("/api/notifications/read-all", "PUT")
      .then(() => toast("All caught up"))
      .catch(error => {
        items.forEach((note, index) => { note.read = previous[index]; });
        render();
        toast(error.message || "Couldn't update notifications");
      });
  });

  document.querySelectorAll(".nt-chip").forEach(chip => {
    chip.addEventListener("click", () => {
      filter = chip.dataset.filter || "all";
      document.querySelectorAll(".nt-chip").forEach(button => {
        const active = button === chip;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-selected", active ? "true" : "false");
      });
      render();
    });
  });

  // Replaces the old page renderer. app.js's existing newNotification
  // socket listener calls loadNotifications(), so no second socket is needed.
  window.loadNotifications = async function () {
    if (!token) {
      list.innerHTML = '<div class="nt-empty"><h3>Please sign in</h3></div>';
      return;
    }
    list.innerHTML = '<div class="nt-skel"></div><div class="nt-skel"></div>';
    try {
      const [data] = await Promise.all([api("/api/notifications"), loadRequests()]);
      items = Array.isArray(data.notifications) ? data.notifications : [];
      render();
    } catch (error) {
      list.innerHTML = '<div class="nt-empty"><h3>Couldn’t load notifications</h3>' +
        '<p>' + esc(error.message) + '</p>' +
        '<button type="button" id="ntRetry">Try again</button></div>';
      const retry = document.getElementById("ntRetry");
      if (retry) retry.addEventListener("click", window.loadNotifications);
    }
  };

  window.loadNotifications();
})();
