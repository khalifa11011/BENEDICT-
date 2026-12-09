(function () {
  "use strict";

  var CSS = [
    "#splashScreen.bn-splash{position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;background:radial-gradient(60% 40% at 50% 46%,rgba(212,175,55,.10),transparent 70%),#09090b;color:#e8c957;opacity:1;visibility:visible;transition:opacity .45s ease,visibility .45s ease;-webkit-tap-highlight-color:transparent}",
    "#splashScreen.bn-splash.hide{opacity:0;visibility:hidden}",
    "#splashScreen.bn-splash.hide .bn-mark{transform:scale(1.06)}",
    ".bn-splash .bn-mark{position:relative;width:96px;height:96px;border-radius:28px;display:grid;place-items:center;overflow:hidden;background:linear-gradient(160deg,#1b1a17,#0d0d0f);border:1px solid rgba(232,201,87,.45);box-shadow:0 0 0 1px rgba(0,0,0,.6) inset,0 18px 60px rgba(212,175,55,.18),0 0 90px rgba(212,175,55,.10);opacity:0;transform:scale(.86);animation:bnIn .7s cubic-bezier(.2,.8,.2,1) .05s forwards;transition:transform .45s ease}",
    ".bn-splash .bn-mark b{font:800 58px/1 Georgia,'Times New Roman',serif;letter-spacing:-1px;background:linear-gradient(170deg,#fff3c4 0%,#f1d47a 28%,#c99e2b 55%,#8a6a1c 78%,#e8c957 100%);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 2px 6px rgba(0,0,0,.5))}",
    ".bn-splash .bn-mark::after{content:'';position:absolute;inset:-40%;background:linear-gradient(105deg,transparent 42%,rgba(255,244,200,.55) 50%,transparent 58%);transform:translateX(-80%);animation:bnSheen 1.1s ease .55s forwards}",
    ".bn-splash .bn-word{margin-top:18px;font:600 13px/1 Inter,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;letter-spacing:6px;text-indent:6px;color:rgba(232,201,87,.85);opacity:0;animation:bnUp .6s ease .35s forwards}",
    ".bn-splash .bn-progress{position:absolute;left:50%;bottom:calc(64px + env(safe-area-inset-bottom));width:120px;height:2px;margin-left:-60px;border-radius:2px;background:rgba(232,201,87,.15);overflow:hidden;opacity:0;transition:opacity .3s ease}",
    ".bn-splash.is-slow .bn-progress{opacity:1}",
    ".bn-splash .bn-progress i{position:absolute;inset:0;width:40%;border-radius:2px;background:linear-gradient(90deg,transparent,#e8c957,transparent);animation:bnBar 1.1s ease-in-out infinite}",
    ".bn-splash.is-internal .bn-mark{width:64px;height:64px;border-radius:20px}",
    ".bn-splash.is-internal .bn-mark b{font-size:38px}",
    "@keyframes bnIn{to{opacity:1;transform:scale(1)}}",
    "@keyframes bnUp{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}",
    "@keyframes bnSheen{to{transform:translateX(80%)}}",
    "@keyframes bnBar{from{transform:translateX(-110%)}to{transform:translateX(260%)}}",
    "@media (prefers-reduced-motion:reduce){.bn-splash *,.bn-splash *::after{animation:none!important;opacity:1!important;transform:none!important}}",
    "#loginLoading{background:rgba(9,9,11,.94)!important;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}",
    "#loginLoading .login-loading-spinner{width:56px!important;height:56px!important;border:0!important;border-radius:18px!important;background:linear-gradient(160deg,#1b1a17,#0d0d0f)!important;box-shadow:inset 0 0 0 1px rgba(232,201,87,.45),0 0 40px rgba(212,175,55,.15);animation:bnPulse 1.2s ease-in-out infinite!important;display:grid;place-items:center}",
    "#loginLoading .login-loading-spinner::before{content:'B';font:800 32px/1 Georgia,serif;background:linear-gradient(170deg,#fff3c4,#e8c957 40%,#a07a22);-webkit-background-clip:text;background-clip:text;color:transparent}",
    "#loginLoading .login-loading-text{margin-top:16px!important;font:500 14px/1 Inter,system-ui,sans-serif!important;letter-spacing:1px!important;color:rgba(232,201,87,.8)!important}",
    "@keyframes bnPulse{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(.94);opacity:.75}}"
  ].join("");

  function injectStyle() {
    if (document.getElementById("bnSplashStyle")) return;
    var style = document.createElement("style");
    style.id = "bnSplashStyle";
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function start() {
    injectStyle();
    if (document.getElementById("splashScreen")) return;

    var isMainApp = location.pathname === "/" || location.pathname === "/index.html";
    var seen = false;

    try {
      seen = sessionStorage.getItem("bnSplashSeen") === "1";
    } catch (e) {}

    var splash = document.createElement("div");
    splash.id = "splashScreen";
    splash.className = "bn-splash" + (isMainApp ? "" : " is-internal");
    splash.setAttribute("role", "status");
    splash.setAttribute("aria-label", "Loading BENEDICT");

    splash.innerHTML =
      '<div class="bn-mark"><b>B</b></div>' +
      (isMainApp ? '<div class="bn-word">BENEDICT</div>' : "") +
      '<div class="bn-progress"><i></i></div>';

    document.body.prepend(splash);

    var minimum = isMainApp ? (seen ? 350 : 1100) : 250;
    var started = Date.now();
    var done = false;

    var slowTimer = setTimeout(function () {
      splash.classList.add("is-slow");
    }, 1200);

    function hide() {
      if (done) return;
      done = true;
      clearTimeout(slowTimer);

      var wait = Math.max(0, minimum - (Date.now() - started));

      setTimeout(function () {
        splash.classList.add("hide");
        setTimeout(function () {
          if (splash.parentNode) splash.remove();
        }, 480);
      }, wait);

      if (isMainApp) {
        try {
          sessionStorage.setItem("bnSplashSeen", "1");
        } catch (e) {}
      }
    }

    if (document.readyState === "complete") hide();
    else window.addEventListener("load", hide, { once: true });

    setTimeout(hide, 4000);
    window.BenedictSplash = { hide: hide, element: splash };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
