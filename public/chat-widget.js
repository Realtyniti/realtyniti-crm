/* Website assistant for Tathya Homes and RealtyNiti. Talks to the RealtyNiti CRM (/api/chat).
   Load with <script src="https://realtyniti-crm.vercel.app/chat-widget.js" data-brand="realtyniti" defer></script>
   (data-brand: "tathya" by default). The conversation lives in this browser only; the CRM stores it
   once the visitor shares a number. */
(function () {
  "use strict";
  var script = document.currentScript;
  var BRANDS = {
    tathya: {
      name: "TATHYA HOMES", short: "Tathya Homes", phone: "+918595937880", shown: "+91 85959 37880",
      privacy: "/privacy-policy", dark: "#0e1628", accent: "#c9a24b", accent2: "#e3c57d", soft: "#f7f5f0", line: "#e8e2d4",
      welcome: "Hi! I'm the Tathya Homes assistant. Ask me about our projects, locations, floor plans or site visits in Greater Noida West and Noida."
    },
    realtyniti: {
      name: "RealtyNiti", short: "RealtyNiti", phone: "+919250417750", shown: "+91 92504 17750",
      privacy: "https://tathyahomes.com/privacy-policy", dark: "#1b1b19", accent: "#b8945a", accent2: "#d9bc86", soft: "#f6f4ef", line: "#e6e0d3",
      welcome: "Namaste! I'm the RealtyNiti assistant. Ask me about Nirala Grand, The Grand Estate, ACE Arte, locations, floor plans or site visits."
    }
  };
  var BRAND_KEY = (script && script.getAttribute("data-brand")) === "realtyniti" ? "realtyniti" : "tathya";
  var B = BRANDS[BRAND_KEY];
  var API = (script && script.getAttribute("data-api")) || "https://realtyniti-crm.vercel.app/api/chat";
  var PHONE = B.phone;
  var PHONE_SHOWN = B.shown;
  var KEY = "th_chat_v1_" + BRAND_KEY;
  var WELCOME = B.welcome;
  var START_CHIPS = ["Show me your projects", "Plan a site visit", "Talk to a person"];

  function load() { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { return null; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }
  function newSid() {
    var a = new Uint8Array(16);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }
  var state = load();
  if (!state || !state.sid || !state.messages || Date.now() - (state.at || 0) > 7 * 864e5) {
    state = { sid: newSid(), messages: [], chips: START_CHIPS, actions: [], at: Date.now() };
  }

  var css = "\
.thc-btn{position:fixed;right:18px;bottom:18px;z-index:40;height:56px;padding:0 20px 0 16px;border-radius:28px;border:0;cursor:pointer;display:flex;align-items:center;gap:8px;background:linear-gradient(135deg,"+B.accent2+","+B.accent+");color:"+B.dark+";font:600 15px Inter,system-ui,sans-serif;box-shadow:0 10px 24px rgba(0,0,0,.25)}\
.thc-btn svg{width:24px;height:24px;fill:none;stroke:"+B.dark+";stroke-width:2;stroke-linecap:round;stroke-linejoin:round}\
.thc-panel{position:fixed;right:18px;bottom:86px;z-index:41;width:370px;max-width:calc(100vw - 24px);height:560px;max-height:calc(100vh - 110px);background:#fff;border-radius:18px;box-shadow:0 24px 60px rgba(14,22,40,.35);display:none;flex-direction:column;overflow:hidden;font:15px/1.5 Inter,system-ui,sans-serif;color:#1b2232}\
.thc-panel.open{display:flex}\
.thc-head{background:"+B.dark+";color:#fff;padding:14px 16px;display:flex;align-items:center;gap:10px}\
.thc-head b{font-family:'Playfair Display',Georgia,serif;letter-spacing:.06em;font-size:16px;display:block}\
.thc-head small{opacity:.75;font-size:12px}\
.thc-head button{margin-left:auto;background:none;border:0;color:#fff;font-size:24px;line-height:1;cursor:pointer;padding:4px 8px}\
.thc-dot{width:9px;height:9px;border-radius:50%;background:#3ccf7a;flex:0 0 9px}\
.thc-log{flex:1;overflow-y:auto;padding:14px;background:"+B.soft+";display:flex;flex-direction:column;gap:8px}\
.thc-m{max-width:85%;padding:9px 13px;border-radius:14px;white-space:pre-wrap;word-wrap:break-word}\
.thc-m.bot{background:#fff;border:1px solid "+B.line+";align-self:flex-start;border-bottom-left-radius:4px}\
.thc-m.me{background:"+B.dark+";color:#fff;align-self:flex-end;border-bottom-right-radius:4px}\
.thc-typing{align-self:flex-start;color:#5d6676;font-size:13px;padding:2px 4px}\
.thc-row{display:flex;flex-wrap:wrap;gap:6px}\
.thc-chip{border:1px solid "+B.accent+";background:#fff;color:"+B.dark+";border-radius:16px;padding:6px 12px;font:500 13px Inter,system-ui,sans-serif;cursor:pointer}\
.thc-chip:hover{background:#fbf5e6}\
.thc-act{display:inline-flex;align-items:center;gap:6px;border-radius:16px;padding:7px 13px;font:600 13px Inter,system-ui,sans-serif;text-decoration:none}\
.thc-act.wa{background:#1f9d55;color:#fff}.thc-act.call{background:"+B.dark+";color:#fff}.thc-act.book{background:"+B.accent+";color:"+B.dark+"}\
.thc-form{display:flex;gap:8px;padding:10px;border-top:1px solid "+B.line+";background:#fff}\
.thc-form input[type=text]{flex:1;border:1px solid #d9d2c1;border-radius:10px;padding:10px 12px;font:15px Inter,system-ui,sans-serif;min-width:0}\
.thc-form button{border:0;border-radius:10px;background:"+B.dark+";color:#fff;padding:0 14px;font:600 14px Inter,system-ui,sans-serif;cursor:pointer}\
.thc-form button:disabled{opacity:.5}\
.thc-hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0}\
.thc-note{font-size:11px;color:#5d6676;padding:0 12px 8px;background:#fff}\
.thc-note a{color:#5d6676}\
.thc-tease{position:fixed;right:18px;bottom:86px;z-index:40;max-width:260px;background:#fff;color:#1b2232;border:1px solid "+B.line+";border-radius:16px 16px 4px 16px;box-shadow:0 12px 30px rgba(0,0,0,.18);padding:12px 34px 12px 14px;font:14px/1.45 Inter,system-ui,sans-serif;cursor:pointer;opacity:0;transform:translateY(8px);transition:opacity .3s,transform .3s}\
.thc-tease.show{opacity:1;transform:none}\
.thc-tease b{display:block;color:"+B.dark+";margin-bottom:2px}\
.thc-tease button{position:absolute;top:4px;right:4px;background:none;border:0;color:#5d6676;font-size:18px;line-height:1;cursor:pointer;padding:4px 8px}\
@media (max-width:480px){.thc-tease{right:12px;bottom:82px;max-width:220px;font-size:13px}.thc-panel{right:8px;left:8px;width:auto;max-width:none;bottom:80px;height:calc(100vh - 100px)}.thc-btn span{display:none}.thc-btn{padding:0 16px}}";
  var style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  var btn = document.createElement("button");
  btn.className = "thc-btn";
  btn.setAttribute("aria-label", "Chat with us");
  btn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg><span>Chat with us</span>';

  var panel = document.createElement("div");
  panel.className = "thc-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", B.short + " assistant");
  panel.innerHTML =
    '<div class="thc-head"><span class="thc-dot"></span><div><b>' + B.name + '</b><small>Assistant · usually replies instantly</small></div><button type="button" aria-label="Close chat">×</button></div>' +
    '<div class="thc-log" aria-live="polite"></div>' +
    '<div class="thc-note">Your details are saved only after you share your number, so our team can contact you. <a href="' + B.privacy + '" target="_blank" rel="noopener">Privacy policy</a></div>' +
    '<form class="thc-form"><input type="text" maxlength="500" placeholder="Type your message…" aria-label="Your message"><input class="thc-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true"><button type="submit">Send</button></form>';
  document.body.appendChild(btn);
  document.body.appendChild(panel);

  var log = panel.querySelector(".thc-log");
  var form = panel.querySelector("form");
  var input = form.querySelector('input[type=text]');
  var hp = form.querySelector(".thc-hp");
  var sendBtn = form.querySelector("button");
  var busy = false;

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function actionLink(kind, url) {
    var a = el("a", "thc-act " + kind);
    if (kind === "whatsapp") { a.className = "thc-act wa"; a.href = "https://wa.me/" + PHONE.slice(1) + "?text=" + encodeURIComponent("Hi " + B.short + ", I was chatting on your website and would like to talk to someone."); a.textContent = "WhatsApp us"; a.target = "_blank"; a.rel = "noopener"; }
    else if (kind === "call") { a.href = "tel:" + PHONE; a.textContent = "Call " + PHONE_SHOWN; }
    else if (kind === "book" && url) { a.href = url; a.textContent = "Pick a site-visit time"; a.target = "_blank"; a.rel = "noopener"; }
    else return null;
    return a;
  }

  function render() {
    log.innerHTML = "";
    log.appendChild(el("div", "thc-m bot", WELCOME));
    state.messages.forEach(function (m) { log.appendChild(el("div", "thc-m " + (m.role === "visitor" ? "me" : "bot"), m.text)); });
    if (busy) log.appendChild(el("div", "thc-typing", "Typing…"));
    if (!busy && state.actions && state.actions.length) {
      var row = el("div", "thc-row");
      state.actions.forEach(function (k) { var a = actionLink(k, state.bookingUrl); if (a) row.appendChild(a); });
      log.appendChild(row);
    }
    if (!busy && state.chips && state.chips.length) {
      var chips = el("div", "thc-row");
      state.chips.forEach(function (c) {
        var b = el("button", "thc-chip", c);
        b.type = "button";
        b.onclick = function () { send(c); };
        chips.appendChild(b);
      });
      log.appendChild(chips);
    }
    sendBtn.disabled = busy;
    log.scrollTop = log.scrollHeight;
  }

  function offline(text) {
    state.messages.push({ role: "bot", text: text, local: true });
    state.actions = ["whatsapp", "call"];
    state.chips = [];
  }

  function send(text) {
    text = (text || "").trim().slice(0, 500);
    if (!text || busy) return;
    state.messages.push({ role: "visitor", text: text });
    state.chips = []; state.actions = []; state.at = Date.now();
    busy = true; render(); save();
    var body = {
      sid: state.sid,
      brand: BRAND_KEY,
      website: hp.value || undefined,
      messages: state.messages.filter(function (m) { return !m.local; }).slice(-60).map(function (m) {
        return m.role === "visitor" ? { role: "visitor", text: m.text } : { role: "bot", text: m.text, ask: m.ask, facts: m.facts, sig: m.sig };
      })
    };
    fetch(API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) {
        if (r.status === 429) throw new Error("slow");
        if (!r.ok) throw new Error("http " + r.status);
        return r.json();
      })
      .then(function (d) {
        state.messages.push(d.message);
        state.chips = d.quick || [];
        state.actions = d.actions || [];
        if (d.bookingUrl) state.bookingUrl = d.bookingUrl;
      })
      .catch(function (e) {
        offline(e && e.message === "slow"
          ? "You're sending messages quickly. Please wait a minute, or reach our team directly:"
          : "Sorry, I can't reply right now. Please reach our team directly on WhatsApp or call " + PHONE_SHOWN + ".");
      })
      .then(function () { busy = false; render(); save(); input.focus(); });
  }

  /* Greeting bubble: once per visit, a few seconds after the page loads, only for visitors who
     have not chatted yet. Turn off with data-greet="off" on the script tag. */
  var tease = null;
  function hideTease(forGood) {
    if (!tease) return;
    tease.parentNode && tease.parentNode.removeChild(tease);
    tease = null;
    if (forGood) { try { sessionStorage.setItem(KEY + "_greeted", "1"); } catch (e) {} }
  }
  function showTease() {
    if (panel.classList.contains("open") || state.messages.length) return;
    try { if (sessionStorage.getItem(KEY + "_greeted")) return; sessionStorage.setItem(KEY + "_greeted", "1"); } catch (e) {}
    tease = el("div", "thc-tease");
    tease.setAttribute("role", "status");
    tease.appendChild(el("b", null, "Namaste! \uD83D\uDC4B"));
    tease.appendChild(document.createTextNode("How may I help you? Ask me about our projects, floor plans or a site visit."));
    var x = el("button", null, "\u00D7");
    x.type = "button";
    x.setAttribute("aria-label", "Close");
    x.onclick = function (e) { e.stopPropagation(); hideTease(true); };
    tease.appendChild(x);
    tease.onclick = function () { hideTease(true); if (!panel.classList.contains("open")) btn.onclick(); };
    document.body.appendChild(tease);
    setTimeout(function () { if (tease) tease.className = "thc-tease show"; }, 30);
  }
  if ((script && script.getAttribute("data-greet")) !== "off") setTimeout(showTease, 4000);

  btn.onclick = function () {
    hideTease(true);
    var open = panel.classList.toggle("open");
    if (open) { render(); setTimeout(function () { input.focus(); }, 50); }
  };
  panel.querySelector(".thc-head button").onclick = function () { panel.classList.remove("open"); };
  form.onsubmit = function (e) { e.preventDefault(); var t = input.value; input.value = ""; send(t); };
})();
