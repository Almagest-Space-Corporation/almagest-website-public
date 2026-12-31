/* ==========================================================================
   Home hero montage
   - Plays the clips in sequence with soft crossfades and a slow camera drift.
   - A clip is only shown once it can play right through. If the connection is
     slow, the clip on screen holds its last frame until the next one is ready,
     instead of cutting to footage that stutters.
   - Clips download one at a time, in playing order, so they never compete.
   - The large clip has three encodes of the same footage; the measured
     connection speed decides which one is used.
   - Pauses when scrolled away or the tab is hidden.
   - Reduced motion or Data Saver: shows the still poster frame only.
   ========================================================================== */
(function () {
  "use strict";
  var root = document.querySelector("[data-montage]");
  if (!root) return;
  var clips = Array.prototype.slice.call(root.querySelectorAll("video"));
  if (!clips.length) return;

  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var saveData = navigator.connection && navigator.connection.saveData;
  // 2K source whenever the screen can show it: wide windows, or high-density (Retina) laptop screens
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var wide = window.innerWidth >= 1400 || window.innerWidth * dpr >= 2000;
  var FADE = 2.0;          // crossfade length, seconds of real time
  var z = 1, cur = 0, visible = true, switching = false, started = false, firstIn = false, timer = 0;
  var state = clips.map(function () { return ""; }); // "" | "loading" | "ready" | "failed"
  var mbps = 0;            // measured download speed

  clips.forEach(function (v) { v.muted = true; v.playsInline = true; v.setAttribute("muted", ""); });
  clips[0].classList.add("is-active");
  if (reduce || saveData) return; // poster frame only

  /* ---------- loading ---------- */
  var srcOf = function (v) {
    var lg = v.getAttribute("data-src-lg"), sm = v.getAttribute("data-src-sm"), md = v.getAttribute("data-src");
    if (sm && mbps && mbps < 7) return sm;
    if (lg && wide && mbps >= 14) return lg;
    return md;
  };
  var whenPlayable = function (v, done) {
    if (v.readyState >= 4) { done(); return; }
    var ok = function () { v.removeEventListener("canplaythrough", ok); done(); };
    v.addEventListener("canplaythrough", ok);
  };
  var attach = function (i, url) {
    var v = clips[i];
    v.addEventListener("error", function () { if (state[i] !== "ready") { state[i] = "failed"; loadNext(); } }, { once: true });
    v.preload = "auto"; v.src = url; v.load();
    whenPlayable(v, function () { if (state[i] !== "failed") state[i] = "ready"; });
  };
  // Later clips are fetched whole and played from memory: no buffering mid-clip.
  var loadNext = function () {
    var i = state.indexOf("");
    if (i < 0 || !firstIn || !visible || state.indexOf("loading") > 0) return;
    state[i] = "loading";
    var url = srcOf(clips[i]), t0 = performance.now(), opts = {};
    if ("priority" in Request.prototype) opts.priority = "low"; // never ahead of text, fonts or images
    fetch(url, opts).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.blob();
    }).then(function (blob) {
      mbps = blob.size * 8 / 1000 / Math.max(1, performance.now() - t0);
      attach(i, URL.createObjectURL(blob));
      whenPlayable(clips[i], loadNext);
    }).catch(function () { // e.g. opened straight from disk: let the browser stream it
      attach(i, url);
      whenPlayable(clips[i], loadNext);
    });
  };
  // The first clip streams, so it can start early; the rest wait until it is in.
  var idleSince = 0;
  var firstIsIn = function () {
    var v = clips[0], b = v.buffered, now = performance.now();
    if (state[0] === "failed") return true;
    if (v.readyState >= 3 && b.length && v.duration && b.end(b.length - 1) >= v.duration - 0.2) return true;
    // some browsers stop early once they have enough: treat a second of quiet as done
    if (v.readyState < 3 || v.networkState !== 1) { idleSince = 0; return false; }
    if (!idleSince) idleSince = now;
    return now - idleSince > 1000;
  };
  var t0 = performance.now();
  state[0] = "loading";
  attach(0, srcOf(clips[0]));
  var waitFirst = setInterval(function () {
    if (!firstIsIn() && performance.now() - t0 < 12000) return;
    clearInterval(waitFirst); firstIn = true; loadNext();
  }, 120);

  /* ---------- playing ---------- */
  var play = function (v) {
    var r = parseFloat(v.getAttribute("data-rate") || "1");
    v.defaultPlaybackRate = r; v.playbackRate = r;
    var p = v.play(); if (p && p.catch) p.catch(function () {});
  };
  // run fn once the clip has actually put a frame on screen (no black flash, no frozen fade)
  var onFirstFrame = function (v, fn) {
    var ran = false, once = function () { if (!ran) { ran = true; fn(); } };
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(once);
    else v.addEventListener("playing", once, { once: true });
    setTimeout(once, 500);
  };
  var nextIndex = function () { // the clip that follows, skipping any that could not be loaded
    for (var k = 1; k < clips.length; k++) { var i = (cur + k) % clips.length; if (state[i] !== "failed") return i; }
    return -1;
  };
  var advance = function (ni) {
    switching = true;
    var a = clips[cur], b = clips[ni];
    play(b);
    onFirstFrame(b, function () {
      b.style.zIndex = String(++z);
      b.classList.add("is-active");
      a.classList.add("is-leaving");
      a.classList.remove("is-active");
      setTimeout(function () {
        a.classList.remove("is-leaving");
        a.pause();
        try { a.currentTime = 0; } catch (e) {}
        cur = ni; switching = false;
        check();
      }, FADE * 1000 + 100);
    });
  };
  var check = function () {
    clearTimeout(timer);
    if (!visible || document.hidden || switching) return;
    var v = clips[cur], wait = 250;
    if (v.paused && !v.ended) play(v);
    if (v.duration) {
      var left = (v.duration - v.currentTime) / (v.playbackRate || 1) - FADE; // real seconds until the crossfade
      if (left <= 0.05) {
        var ni = nextIndex();
        if (ni >= 0 && state[ni] === "ready") { advance(ni); return; }
        wait = 100; // not ready yet: hold, and look again shortly
      } else wait = Math.min(250, left * 1000);
    }
    timer = setTimeout(check, wait);
  };
  var start = function () { if (started && visible && !document.hidden) { loadNext(); check(); } };
  var stop = function () {
    clearTimeout(timer);
    clips.forEach(function (v, i) { if (i === cur || switching) v.pause(); });
  };
  var begin = function () { if (!started) { started = true; start(); } };
  whenPlayable(clips[0], begin);
  setTimeout(function () { if (clips[0].readyState >= 3) begin(); else clips[0].addEventListener("canplay", begin, { once: true }); }, 6000);
  // phones in low-power mode refuse to autoplay until the first touch
  window.addEventListener("touchend", function () { if (started && clips[cur].paused) start(); }, { once: true, passive: true });

  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (e) {
      visible = e[e.length - 1].isIntersecting; visible ? start() : stop();
    }, { threshold: 0.01 }).observe(root.closest("section") || root);
  }
  document.addEventListener("visibilitychange", function () { document.hidden ? stop() : start(); });
})();
