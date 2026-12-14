// Das Phabi web: the screens (home, sign-in, play with friends, waiting room, game) and how they fit
// together. A copy of the Android app's MainActivity and screens, for phones and computers.

import { Auth } from "./auth.js";
import { Rooms, Rematch, extractCode, cleanCode, ROOM_CODE_LENGTH } from "./rooms.js";
import { Game } from "./game.js";
import { TableView, esc } from "./ui-game.js";
import { Sounds } from "./sounds.js";
import { FIREBASE_READY } from "./config.js";
import * as E from "./engine.js";
import { SITE_SETTINGS } from "../site-settings.js";
import { Chat } from "./chat.js";
import { ChatPanelView, chatButtonsHtml, reactionPopupHtml } from "./chat-ui.js";
import { Voice, voiceButtonsHtml } from "./voice.js";
import { Wallet, describeEntry } from "./store.js";
import { DESIGNS, DESIGN_PRICE, designById, isPremium, isFree, canUse, currentDesign, useDesign, checkDesignAllowed, applyTableColours, fourColourSuits, setFourColourSuits, faceInnerHtml, faceBoxStyle, backInnerHtml, backClass } from "./designs.js";

const app = document.getElementById("app");
const sounds = new Sounds();

const ui = {
  screen: "home",        // home | auth | online | game | designs | store
  dialog: null,          // rules | account | delete | view-choice | buy | premium | null
  dialogDesign: null,    // the design a buy / premium dialog is about
  showReactions: false,
  createMode: false,
  showPassword: false,
  form: { name: "", email: "", password: "", code: "", deletePassword: "" },
  landscape: false,      // the game's horizontal view
  onlineLandscape: window.innerWidth > window.innerHeight,
  askExit: false,
  toast: null,
  countdown: { game: 0, secondsLeft: 10, timer: null }
};

let scheduled = false;
function changed() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    afterChange();
    render();
  });
}

const auth = new Auth(changed);
const rooms = new Rooms(changed);
const game = new Game(changed, sounds);
const chat = new Chat(changed);
const voice = new Voice(changed, refresh => auth.idToken(refresh));
const wallet = new Wallet(changed, refresh => auth.idToken(refresh));
game.computerReactionSender = (seat, emoji) => chat.sendAsComputer(seat, emoji);
const chatView = new ChatPanelView(document.getElementById("chat-root"), chat,
  () => ({ mySeat: rooms.mySeat, landscape: ui.screen === "game" && ui.landscape }), text => toast(text));
applyTableColours();
let table = null;

function toast(text) {
  ui.toast = text;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { ui.toast = null; render(); }, 3500);
  render();
}

// ------------------------------------------------------------------------------------------------
// Things that follow from changes (the app's LaunchedEffects)
// ------------------------------------------------------------------------------------------------

function afterChange() {
  // The Coin Store follows the signed-in account; a design you may not use goes back to Classic.
  wallet.setAccount(auth.ready && auth.user ? auth.user.uid : null);
  if (auth.ready && (!auth.user || wallet.wallet)) checkDesignAllowed(wallet.owned);
  if (wallet.notice) { const n = wallet.notice; wallet.notice = null; toast(n); }
  if (voice.message) { const n = voice.message; voice.message = null; toast(n); }

  // Chat follows the room you sit in (only seated players may read it). Voice ends when you leave.
  const seat = rooms.mySeat;
  if (rooms.room && seat !== null && auth.user) chat.start(rooms.room.code, auth.user.uid, auth.user.displayName);
  else if (chat.roomCode) chat.stop();
  if (!rooms.room && voice.state !== "OFF") voice.leave();
  if (voice.state === "ON") {
    const blocked = chat.blocked;
    voice.setBlockedSeats(rooms.seats.filter(s => !s.isBot && blocked.has(s.uid)).map(s => s.seat));
  }

  // One account, one device: signed in somewhere else, so leave any room and say why.
  if (auth.signedOutElsewhere) {
    const text = auth.signedOutElsewhere;
    auth.signedOutElsewhere = null;
    if (rooms.room) {
      game.endGame();
      rooms.leaveRoom();
      ui.screen = "home";
    }
    toast(text);
  }

  // When the host starts the game, every player in the room starts it too. The same happens for each
  // next game in the room (after everybody taps Continue): the room's game number goes up.
  const room = rooms.room;
  if (room && room.status === "playing" && rooms.mySeat !== null) {
    const firstGame = ui.screen !== "game";
    const nextGame = ui.screen === "game" && game.isOnline && game.onlineGame !== room.game;
    if (firstGame || nextGame) {
      const config = rooms.buildConfig();
      if (config) {
        if (firstGame) setLandscape(ui.onlineLandscape);
        game.startOnlineGame(config, () => auth.idToken());
        ui.screen = "game";
        ui.dialog = null;
      }
    }
  }

  // Host: as soon as a computer sits in a seat during a game, the computer plays that seat.
  if (game.isOnline && rooms.isHost) {
    rooms.seats.filter(s => s.isBot).forEach(s => game.letComputerPlaySeat(s.seat));
  }

  // Online result: "Next game starts in 10 s", then Continue by itself (unless End game is tapped).
  const r = rematchInfo();
  const cd = ui.countdown;
  const counting = r && game.st && game.st.phase === E.Phase.COMPLETED && game.celebrationStage === 0 && !r.iAmReady && !r.roomClosed;
  if (counting && cd.game !== game.onlineGame) {
    clearInterval(cd.timer);
    cd.game = game.onlineGame;
    cd.secondsLeft = 10;
    cd.timer = setInterval(() => {
      cd.secondsLeft--;
      if (cd.secondsLeft <= 0) {
        clearInterval(cd.timer);
        cd.timer = null;
        const now = rematchInfo();
        if (now && !now.iAmReady && !now.roomClosed && game.onlineGame === cd.game) onContinueOnline();
      }
      render();
    }, 1000);
  } else if (!counting && cd.timer && (!r || r.iAmReady || r.roomClosed || !game.isOnline)) {
    clearInterval(cd.timer);
    cd.timer = null;
  }
}

function rematchInfo() {
  if (!game.isOnline) return null;
  const finished = game.onlineGame;
  const seats = rooms.seats;
  const room = rooms.room;
  return {
    iAmReady: rooms.isReadyAfter(finished),
    waitingFor: Rematch.waitingFor(seats, rooms.readyGame, finished).filter(s => s.uid !== rooms.myUid).map(s => s.name),
    emptySeats: Rematch.emptySeats(seats).length,
    isHost: rooms.isHost,
    roomClosed: !room || room.status === "closed",
    readySeats: new Set(seats.filter(s => s.isBot || rooms.readyGame[s.seat] === finished).map(s => s.seat)),
    seatedPeople: new Set(seats.filter(s => !s.isBot).map(s => s.seat)),
    leftSeats: new Set(Rematch.emptySeats(seats))
  };
}

function onContinueOnline() {
  // The host's Continue also puts a computer in any seat a player left empty.
  if (rooms.isHost) rooms.fillEmptySeatsWithComputers();
  rooms.markReady(game.onlineGame);
}

function leaveGame() {
  ui.askExit = false;
  game.endGame();
  if (rooms.room) rooms.leaveRoom();
  ui.screen = "home";
  setLandscape(false);
  exitFullscreen();
  changed();
}

// ------------------------------------------------------------------------------------------------
// The horizontal view: a wide table; on phones that allow it, also full screen and turned sideways.
// ------------------------------------------------------------------------------------------------

function setLandscape(on) {
  ui.landscape = on;
  if (on) {
    const el = document.documentElement;
    if (el.requestFullscreen && !document.fullscreenElement) {
      el.requestFullscreen({ navigationUI: "hide" }).then(() => {
        if (screen.orientation && screen.orientation.lock) screen.orientation.lock("landscape").catch(() => {});
      }).catch(() => {});
    }
  } else {
    exitFullscreen();
  }
}

function exitFullscreen() {
  try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (e) { /* not supported */ }
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
}

// ------------------------------------------------------------------------------------------------
// Drawing the screens
// ------------------------------------------------------------------------------------------------

function render() {
  if (ui.screen === "game" && game.st) {
    if (!table) {
      app.innerHTML = '<div id="game"></div><div id="toast-root"></div>';
      app._html = null;
      table = new TableView(document.getElementById("game"));
    }
    table.render(game, {
      landscape: ui.landscape,
      rematch: rematchInfo(),
      secondsLeft: ui.countdown.secondsLeft,
      askExit: ui.askExit,
      soundOn: sounds.enabled,
      chat: game.isOnline && chat.roomCode ? chat : null,
      showReactions: ui.showReactions,
      voiceHtml: game.isOnline ? voiceButtonsHtml(voice) : ""
    });
    renderToast();
    chatView.render();
    return;
  }
  if (ui.screen === "game") ui.screen = "home";
  table = null;
  const html = screenHtml() + dialogHtml() + '<div id="toast-root"></div>';
  if (app._html !== html) {
    const active = document.activeElement;
    const focusId = active && active.id;
    const sel = active && "selectionStart" in active ? [active.selectionStart, active.selectionEnd] : null;
    app.innerHTML = html;
    app._html = html;
    if (focusId) {
      const again = document.getElementById(focusId);
      if (again) {
        again.focus();
        if (sel && again.setSelectionRange) try { again.setSelectionRange(sel[0], sel[1]); } catch (e) { /* not a text field */ }
      }
    }
  }
  renderToast();
  chatView.render();
}

function renderToast() {
  const root = document.getElementById("toast-root");
  if (!root) return;
  const html = ui.toast ? '<div class="toast">' + esc(ui.toast) + "</div>" : "";
  if (root.innerHTML !== html) root.innerHTML = html;
}

function screenHtml() {
  if (ui.screen === "auth") return authHtml();
  if (ui.screen === "online") return rooms.room ? lobbyHtml() : onlineMenuHtml();
  if (ui.screen === "designs") return designsHtml();
  if (ui.screen === "store") return storeHtml();
  if (ui.screen === "download") return downloadHtml();
  return homeHtml();
}

function homeHtml() {
  const user = auth.user;
  return `<div class="screen home">
    <button class="corner-pill left" data-action="${user ? "open-account" : "open-auth"}">👤 <span>${esc(user ? user.displayName : "Sign in")}</span></button>
    <button class="corner-pill right" data-action="open-rules"><b>?</b> Rules</button>
    <div class="home-col">
      <img class="banner" src="assets/banner.webp" alt="Das Phabi">
      <button class="btn primary big" data-action="play-computer">Play vs Computer</button>
      <button class="btn menu" data-action="open-designs"><span>Card Designs</span><small>${esc(currentDesign().name)}</small></button>
      <button class="btn menu" data-action="open-online"><span>Play with Friends</span><small>Online rooms with a room code</small></button>
      <button class="btn menu" data-action="open-store"><span>Coin Store</span><small>${user && wallet.wallet ? "🪙 " + wallet.wallet.coins + " coins" : "Coins buy card designs"}</small></button>
      <button class="btn menu" data-action="open-download"><span>📲 Download Android app</span><small>Play the app on your Android phone</small></button>
      <div class="footnote">Classic cards: “English pattern playing cards deck” by Dmitry Fomin, Wikimedia Commons.</div>
    </div>
  </div>`;
}

function authHtml() {
  const f = ui.form;
  const c = ui.createMode;
  const busy = auth.busy;
  const notSetUp = !FIREBASE_READY
    ? '<div class="error">Sign-in is not set up yet on this website (the Firebase web settings are missing). You can still play against the computer.</div>' : "";
  return `<div class="screen form-screen">
    <div class="top-row"><button class="link" data-action="go-home">← Back</button></div>
    <h1>${c ? "Create account" : "Sign in"}</h1>
    <p class="sub">${c ? "Make an account to play with friends." : "Welcome back. Sign in to continue."}</p>
    ${notSetUp}
    <form data-form="auth" autocomplete="on">
      ${c ? `<label>Your name (other players see this)<input id="f-name" data-field="name" value="${esc(f.name)}" maxlength="30" autocomplete="nickname"></label>` : ""}
      <label>Email<input id="f-email" data-field="email" type="email" value="${esc(f.email)}" autocomplete="email" inputmode="email"></label>
      <label>Password (at least 6 characters)
        <span class="pw-row"><input id="f-password" data-field="password" type="${ui.showPassword ? "text" : "password"}" value="${esc(f.password)}" autocomplete="${c ? "new-password" : "current-password"}">
        <button type="button" class="link" data-action="toggle-password">${ui.showPassword ? "Hide" : "Show"}</button></span>
      </label>
      ${auth.error ? `<div class="error">${esc(auth.error)}</div>` : ""}
      ${auth.info ? `<div class="info">${esc(auth.info)}</div>` : ""}
      <button class="btn primary big" type="submit" ${busy ? "disabled" : ""}>${busy ? '<span class="spinner"></span>' : c ? "Create account" : "Sign in"}</button>
    </form>
    ${c ? "" : `<button class="link" data-action="forgot" ${busy ? "disabled" : ""}>Forgot password?</button>`}
    <button class="link white" data-action="toggle-create" ${busy ? "disabled" : ""}>${c ? "I already have an account. Sign in" : "New here? Create an account"}</button>
    <button class="btn outline wide" data-action="go-home" ${busy ? "disabled" : ""}>Continue as guest</button>
    <p class="small muted">Guests can play against the computer. Online rooms need an account.</p>
    <p class="small muted">This browser stays signed in until you sign out. On a shared computer, sign out when you finish.</p>
  </div>`;
}

function onlineMenuHtml() {
  const user = auth.user;
  const f = ui.form;
  let body;
  if (!user) {
    body = `<p>You need an account to play online. Guests can only play against the computer.</p>
      <button class="btn primary big" data-action="open-auth">Sign in or create an account</button>`;
  } else {
    body = `<p class="gold">Playing as ${esc(user.displayName)}</p>
      <button class="btn primary big" data-action="create-room" ${rooms.busy ? "disabled" : ""}>Create a room</button>
      <p class="mt">Have a room code from a friend?</p>
      <form data-form="join" class="code-row">
        <input id="f-code" data-field="code" value="${esc(f.code)}" placeholder="Room code" autocomplete="off" autocapitalize="characters" spellcheck="false">
        <button type="button" class="link" data-action="paste-code">Paste</button>
      </form>
      <button class="btn outline wide" data-action="join-room" ${rooms.busy || f.code.length !== ROOM_CODE_LENGTH ? "disabled" : ""}>Join room</button>`;
  }
  return `<div class="screen form-screen">
    <div class="top-row"><button class="link" data-action="online-back">← Back</button></div>
    <h1>Play with Friends</h1>
    <p class="sub">Make a room, share the code, and play together on your own phones or computers. Android app players can join the same rooms.</p>
    ${body}
    ${rooms.error ? `<div class="error">${esc(rooms.error)}</div>` : ""}
    ${rooms.busy ? '<div class="center-row"><span class="spinner big"></span></div>' : ""}
  </div>`;
}

function lobbyHtml() {
  const room = rooms.room;
  const seats = rooms.seats;
  const myUid = rooms.myUid;
  const isHost = rooms.isHost;
  const busy = rooms.busy;
  const iHaveASeat = seats.some(s => s.uid === myUid && !s.isBot);
  const allSeated = seats.length >= 4;
  const closed = room.status === "closed";
  const seatRow = seat => {
    const occupant = seats.find(s => s.seat === seat);
    const label = seat === 2 ? "Host" : seat === 0 ? "Host's partner" : "Opponent";
    const team = seat % 2 === 0 ? room.team1Name : room.team2Name;
    const isMe = occupant && occupant.uid === myUid && !occupant.isBot;
    const who = !occupant ? "Empty seat" : isMe ? occupant.name + " (you)" : occupant.isBot ? "Computer" : occupant.name;
    const canSit = !closed && !occupant && !iHaveASeat && !busy;
    const canAdd = !closed && !occupant && isHost && !busy;
    const canRemove = !closed && occupant && !busy && seat !== 2 && ((isHost && occupant.isBot) || (!isHost && isMe));
    return `<div class="seat-row${isMe ? " me" : ""}">
      <div class="grow"><div class="small muted">${esc(label)}  •  ${esc(team)}</div><div class="seat-who${occupant ? "" : " empty"}">${esc(who)}</div></div>
      ${canSit ? `<button class="btn primary small" data-action="sit" data-seat="${seat}">Sit here</button>` : ""}
      ${canAdd ? `<button class="btn outline small" data-action="add-computer" data-seat="${seat}">Add computer</button>` : ""}
      ${canRemove ? `<button class="link" data-action="remove-seat" data-seat="${seat}">${isMe ? "Stand up" : "Remove"}</button>` : ""}
    </div>`;
  };
  return `<div class="screen form-screen lobby">
    <div class="top-row"><button class="link" data-action="leave-room">← Leave room</button></div>
    <div class="small muted">Room code</div>
    <div class="code-big-row"><span class="code-big">${esc(room.code)}</span><button class="btn outline small" data-action="copy-code">Copy</button></div>
    <div class="row wrap">
      <button class="btn whatsapp" data-action="share-whatsapp">Share on WhatsApp</button>
      <button class="btn outline" data-action="share-other">Other apps</button>
    </div>
    <p class="small muted">Host's team: ${esc(room.team1Name)}   |   Other team: ${esc(room.team2Name)}</p>
    ${closed ? '<div class="error">The host closed this room.</div>' : ""}
    ${[2, 0, 1, 3].map(seatRow).join("")}
    ${iHaveASeat && !closed ? `<div class="lobby-talk">${voiceButtonsHtml(voice)}<span class="grow"></span>${chatButtonsHtml(chat, ui.showReactions)}</div>
      ${ui.showReactions ? reactionPopupHtml() : ""}
      <p class="small muted">Voice chat: tap Mic to talk, or Speaker to only listen. Tokens come automatically.</p>` : ""}
    <label class="switch-row"><span><b>Horizontal full-screen view</b><br><small class="muted">Only for your own screen.</small></span>
      <input type="checkbox" data-action="online-landscape" ${ui.onlineLandscape ? "checked" : ""}></label>
    ${rooms.error ? `<div class="error">${esc(rooms.error)}</div>` : ""}
    ${isHost
      ? `<button class="btn primary big" data-action="start-game" ${allSeated && !busy && !closed ? "" : "disabled"}>${allSeated ? "Start game" : "Fill all 4 seats to start"}</button>`
      : closed ? "" : `<p>${iHaveASeat ? "Waiting for the host to start the game…" : "Pick a seat to join the game."}</p>`}
    ${busy ? '<div class="center-row"><span class="spinner big"></span></div>' : ""}
  </div>`;
}

// ----- Card designs and the Coin Store -----

function previewHtml(d) {
  if (d.preview) return d.preview.map(src => `<div class="card mini-card"><img src="${src}" alt="" loading="lazy"></div>`).join("") +
    `<div class="card-back mini-back ${backClass(d)}" style="--back-top:${d.backTop};--back-bottom:${d.backBottom};--back-accent:${d.backAccent}">${backInnerHtml(d)}</div>`;
  return ["ACE:SPADES", "KING:HEARTS", "SEVEN:DIAMONDS"].map(c => {
    const [rank, suit] = c.split(":");
    return `<div class="card mini-card" style="${faceBoxStyle(d)}">${faceInnerHtml(suit + ":" + rank, d)}</div>`;
  }).join("") + `<div class="card-back mini-back ${backClass(d)}" style="--back-top:${d.backTop};--back-bottom:${d.backBottom};--back-accent:${d.backAccent}">${backInnerHtml(d)}</div>`;
}

function designStatus(d) {
  if (d.id === currentDesign().id) return "✓ In use";
  if (isFree(d.id)) return "Free";
  if (isPremium(d.id)) return "👑 Premium · Coming soon";
  if (wallet.owned.has(d.id)) return "Owned: tap to use";
  return "🔒 " + DESIGN_PRICE + " coins";
}

function designRow(d) {
  const inUse = d.id === currentDesign().id;
  return `<button class="design-row${inUse ? " in-use" : ""}" data-action="pick-design" data-design="${d.id}">
    <div class="design-preview" style="--felt-light:${d.feltLight};--felt-dark:${d.feltDark}">${previewHtml(d)}</div>
    <div class="design-text"><b>${esc(d.name)}</b><small>${esc(d.tagline)}</small><span class="design-status">${esc(designStatus(d))}</span></div>
  </button>`;
}

function designsHtml() {
  return `<div class="screen form-screen wide">
    <div class="top-row"><button class="link" data-action="go-home">← Back</button></div>
    <h1>Card Designs</h1>
    <p class="sub">Choose how your cards and table look. Rules and card values never change.</p>
    ${DESIGNS.map(designRow).join("")}
    <label class="switch-row"><span><b>Four-colour suits</b><br><small class="muted">Spades black, hearts red, diamonds blue, clubs green (for the drawn designs).</small></span>
      <input type="checkbox" data-action="four-colour" ${fourColourSuits() ? "checked" : ""}></label>
    <p class="small muted">Classic is free. Other designs cost ${DESIGN_PRICE} coins in the Coin Store. Glossy Black and Renaissance Royal are premium designs: coming soon. Everything you buy stays yours on any phone or computer you sign in on.</p>
  </div>`;
}

function storeHtml() {
  const user = auth.user;
  const w = wallet.wallet;
  let body = "";
  if (!user) {
    body = `<div class="panel"><p>Sign in to get coins and buy designs.</p><button class="btn primary" data-action="open-auth">Sign in</button></div>`;
  } else if (!w) {
    body = `<div class="panel"><p>${wallet.busy ? "Loading your coins…" : "Could not load your coins."}</p>
      ${wallet.busy ? '<span class="spinner big"></span>' : '<button class="link" data-action="wallet-refresh">Try again</button>'}</div>`;
  } else {
    if (w.testPerGrant !== null) {
      body += `<div class="panel"><b class="gold">Test coins</b><p class="small">Real coin packs are not on sale yet. Until then, take free test coins (${w.testLeft} left).</p>
        <button class="btn primary" data-action="test-coins" ${wallet.busy || w.testLeft < w.testPerGrant ? "disabled" : ""}>Get ${w.testPerGrant} test coins</button></div>`;
    }
    body += `<h3 class="gold">👑 Premium designs</h3>` + DESIGNS.filter(d => isPremium(d.id)).map(designRow).join("");
    body += `<h3 class="gold">Coin designs</h3>` + DESIGNS.filter(d => !isPremium(d.id) && !isFree(d.id)).map(designRow).join("");
    if (w.history.length) {
      body += `<h3 class="gold">Your coin history</h3><div class="panel">` + w.history.map(h =>
        `<div class="hist-row"><span>${esc(describeEntry(h, id => designById(id).name))}</span><b class="${h.amount > 0 ? "green" : ""}">${h.amount > 0 ? "+" : ""}${h.amount}</b></div>`).join("") + "</div>";
    }
  }
  return `<div class="screen form-screen wide">
    <div class="top-row"><button class="link" data-action="go-home">← Back</button><span class="grow"></span><b class="coins">${user ? (w ? "🪙 " + w.coins : "🪙 …") : ""}</b></div>
    <h1>Coin Store</h1>
    <p class="sub">Coins buy card designs. Each coin design costs ${DESIGN_PRICE} coins and stays yours on any phone or computer you sign in on. No real money is used.</p>
    ${body}
  </div>`;
}

// ----- Download the Android app (the link is in site-settings.js) -----

function downloadHtml() {
  const link = String(SITE_SETTINGS.androidDownloadLink || "").trim();
  const usable = /^https:\/\//i.test(link);
  const ua = navigator.userAgent;
  const iPhone = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const info = [SITE_SETTINGS.androidVersion, SITE_SETTINGS.androidSize].filter(Boolean).map(esc).join(" · ");
  return `<div class="screen form-screen">
    <div class="top-row"><button class="link" data-action="go-home">← Back</button></div>
    <h1>Android app</h1>
    <p class="sub">The same game as this website: offline play, rooms with friends, chat, voice and card designs. Web and app players play together in the same rooms.</p>
    ${iPhone ? '<div class="panel"><b class="gold">On iPhone or iPad</b><p class="small">The app is only for Android. On iPhone, play right here in Safari. Tip: tap Share, then <b>Add to Home Screen</b>, to open Das Phabi like an app.</p></div>' : ""}
    ${usable
      ? `<a class="btn primary big" href="${esc(link)}" target="_blank" rel="noopener">Download for Android</a>${info ? `<p class="small muted">${info}</p>` : ""}`
      : '<div class="panel"><p>The Android app download is coming soon.</p></div>'}
    <div class="panel left">
      <b class="gold">How to install</b>
      <ol class="small">
        <li>Open this page on your Android phone and tap <b>Download for Android</b>.</li>
        <li>When the download finishes, tap the file (or find it in <b>Files › Downloads</b>).</li>
        <li>If the phone asks, allow <b>Install unknown apps</b> for your browser. This is normal for apps that do not come from Google Play.</li>
        <li>Tap <b>Install</b>, then <b>Open</b>.</li>
      </ol>
      <p class="small muted">Sign in with the same account to keep your coins and card designs. One account plays on one device at a time.</p>
    </div>
  </div>`;
}

function dialogHtml() {
  const d = ui.dialog;
  if (!d) return "";
  const user = auth.user;
  let inner = "";
  if (d === "rules") {
    const section = (title, lines) => `<h4>${title}</h4><ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul>`;
    inner = `<h3>How to play</h3><div class="scroll">
      ${section("The basics", ["4 players in 2 teams of 2. Your partner sits opposite you.", "A standard 52-card deck. Ace is the highest card.", "Goal: your team captures more TENS (10s) than the other team. There are four 10s in the deck."])}
      ${section("The deal", ["The deck is shuffled and everyone gets 5 cards, one at a time.", "The player to the right of the host leads first. Everyone must follow the suit that was led, if they can."])}
      ${section("The power suit", ["The first player who can't follow suit throws any card. That card's suit becomes the POWER suit.", "A power card beats every other suit. That trick counts like any other trick.", "The rest of the cards are then dealt, and the player who set the power suit leads.", "If nobody ever fails to follow suit in the first 5 tricks, the cards are reshuffled and dealt again."])}
      ${section("Playing tricks", ["Follow the suit that was led if you can. If you can't, play any card.", "The highest power card wins the trick. With no power card, the highest card of the led suit wins.", "The winner collects the 4 cards and leads the next trick."])}
      ${section("Winning", ["The team with the most tens wins. If tens are tied, the team with the most cards wins.", "When a team captures 3 of the 4 tens, the host decides: play on, or end the game."])}
      ${section("Tips", ["Your cards are sorted by suit. On your turn, tap one of the highlighted cards to play it."])}
      </div><div class="row end"><button class="btn primary" data-action="close-dialog">Got it</button></div>`;
  } else if (d === "account" && user) {
    inner = `<h3>Your account</h3><p><b class="big-name">${esc(user.displayName)}</b><br><small>${esc(user.email)}</small></p>
      <p class="small muted">This browser stays signed in until you sign out.</p>
      <button class="link red" data-action="open-delete">Delete my account</button>
      <div class="row end"><button class="btn" data-action="sign-out">Sign out</button><button class="btn primary" data-action="close-dialog">Close</button></div>`;
  } else if (d === "delete" && user) {
    inner = `<h3>Delete your account?</h3>
      <p>This deletes the account ${esc(user.email)} for good. You will be signed out and cannot sign in with it again.</p>
      <p class="small">Chat messages you already sent in rooms stay as they are.</p>
      <form data-form="delete"><input id="f-delete" data-field="deletePassword" type="password" placeholder="Your password" value="${esc(ui.form.deletePassword)}" autocomplete="current-password" ${auth.deleteBusy ? "disabled" : ""}></form>
      ${auth.deleteError ? `<div class="error">${esc(auth.deleteError)}</div>` : ""}
      ${auth.deleteBusy ? '<p class="small">Deleting…</p>' : ""}
      <div class="row end"><button class="btn" data-action="close-dialog" ${auth.deleteBusy ? "disabled" : ""}>Cancel</button>
      <button class="btn danger" data-action="delete-account" ${auth.deleteBusy ? "disabled" : ""}>Delete for good</button></div>`;
  } else if (d === "view-choice") {
    inner = `<h3>Choose your view</h3>
      <button class="view-option" data-action="play-view" data-landscape="0"><span class="shape tall"></span><span><b>Vertical</b><br><small>Upright, normal screen</small></span></button>
      <button class="view-option" data-action="play-view" data-landscape="1"><span class="shape wide"></span><span><b>Horizontal</b><br><small>Wide table, full screen where the phone allows it</small></span></button>
      <div class="row end"><button class="btn" data-action="close-dialog">Cancel</button></div>`;
  } else if (d === "premium" && ui.dialogDesign) {
    const des = designById(ui.dialogDesign);
    inner = `<h3>👑 ${esc(des.name)}</h3><p>This is a premium design. Premium designs are not on sale yet: coming soon.</p>
      <div class="row end"><button class="btn primary" data-action="close-dialog">OK</button></div>`;
  } else if (d === "buy" && ui.dialogDesign) {
    const des = designById(ui.dialogDesign);
    const coins = wallet.wallet ? wallet.wallet.coins : null;
    const enough = coins !== null && coins >= DESIGN_PRICE;
    const line = coins === null ? "Open the Coin Store to see your coins." : enough ? "You have " + coins + " coins." : "You have " + coins + " coins, so you need " + (DESIGN_PRICE - coins) + " more.";
    inner = `<h3>${esc(des.name)}</h3><p>This design costs ${DESIGN_PRICE} coins. ${line}</p>
      <div class="row end"><button class="btn" data-action="close-dialog">Cancel</button>
      ${!auth.user ? '<button class="btn primary" data-action="open-auth">Sign in</button>'
        : enough ? `<button class="btn primary" data-action="buy-design" ${wallet.busy ? "disabled" : ""}>Buy for ${DESIGN_PRICE} coins</button>`
        : '<button class="btn primary" data-action="open-store">Coin Store</button>'}</div>`;
  } else {
    return "";
  }
  return `<div class="overlay"><div class="dialog">${inner}</div></div>`;
}

// ------------------------------------------------------------------------------------------------
// What the buttons do
// ------------------------------------------------------------------------------------------------

function shareMessage() {
  const link = location.origin + location.pathname;
  return "Join my Das Phabi game! Open Play with Friends, tap Join room and enter the code: " + rooms.room.code + "\nPlay in your browser: " + link;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    return false;
  }
}

const actions = {
  "open-auth": () => { ui.screen = "auth"; ui.dialog = null; auth.clearMessages(); },
  "go-home": () => { ui.screen = "home"; auth.clearMessages(); },
  "open-rules": () => { ui.dialog = "rules"; },
  "open-account": () => { ui.dialog = "account"; },
  "open-delete": () => { ui.dialog = "delete"; auth.deleteError = null; ui.form.deletePassword = ""; },
  "close-dialog": () => { ui.dialog = null; auth.deleteError = null; },
  "sign-out": () => { ui.dialog = null; auth.signOut(); },
  "delete-account": () => {
    const password = ui.form.deletePassword;
    if (rooms.room) { game.endGame(); rooms.leaveRoom(); }
    auth.deleteAccount(password, () => {
      ui.dialog = null;
      ui.form.deletePassword = "";
      toast("Your account was deleted.");
    });
  },
  "toggle-password": () => { ui.showPassword = !ui.showPassword; },
  "toggle-create": () => { ui.createMode = !ui.createMode; auth.clearMessages(); },
  "forgot": () => auth.resetPassword(ui.form.email),
  "play-computer": () => { ui.dialog = "view-choice"; },
  "play-view": el => {
    ui.dialog = null;
    setLandscape(el.dataset.landscape === "1");
    game.setPlayerName(auth.user && auth.user.displayName);
    game.startNewGame();
    ui.screen = "game";
  },
  "open-download": () => { ui.screen = "download"; ui.dialog = null; },
  "open-designs": () => { ui.screen = "designs"; ui.dialog = null; },
  "open-store": () => { ui.screen = "store"; ui.dialog = null; if (auth.user && !wallet.busy) wallet.refresh(); },
  "wallet-refresh": () => wallet.refresh(),
  "test-coins": () => wallet.getTestCoins(),
  "four-colour": el => { setFourColourSuits(el.checked); },
  "pick-design": el => {
    const id = el.dataset.design;
    if (isPremium(id)) { ui.dialog = "premium"; ui.dialogDesign = id; return; }
    if (canUse(id, wallet.owned)) { useDesign(id); toast(designById(id).name + " is now in use."); return; }
    ui.dialog = "buy";
    ui.dialogDesign = id;
  },
  "buy-design": async () => {
    const d = designById(ui.dialogDesign);
    await wallet.buy(d.id, d.name);
    if (wallet.owned.has(d.id)) { useDesign(d.id); ui.dialog = null; }
  },

  // ----- Chat, reactions and voice (waiting room and game) -----
  "open-chat": () => { ui.showReactions = false; chat.openPanel(); },
  "toggle-reactions": () => { ui.showReactions = !ui.showReactions; },
  "send-reaction": el => { chat.react(el.dataset.emoji, rooms.mySeat); ui.showReactions = false; },
  "voice-mic": () => voice.tapMic(rooms.room && rooms.room.code, rooms.mySeat),
  "voice-speaker": () => voice.tapSpeaker(rooms.room && rooms.room.code, rooms.mySeat),
  "open-online": () => { ui.screen = "online"; rooms.error = null; },
  "online-back": () => { rooms.clearError(); ui.screen = "home"; },
  "create-room": () => { if (auth.user) rooms.createRoom(auth.user); },
  "join-room": () => { if (auth.user) rooms.joinRoom(ui.form.code, auth.user); },
  "paste-code": async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) { ui.form.code = extractCode(text); changed(); return; }
    } catch (e) { /* the browser did not allow reading the clipboard */ }
    toast("Nothing to paste. Type the room code instead.");
  },
  "leave-room": () => { rooms.leaveRoom(); },
  "copy-code": async () => toast(await copyText(rooms.room.code) ? "Room code " + rooms.room.code + " copied" : "Could not copy. Use Share on WhatsApp instead."),
  "share-whatsapp": () => { window.open("https://wa.me/?text=" + encodeURIComponent(shareMessage()), "_blank", "noopener"); },
  "share-other": async () => {
    if (navigator.share) {
      try { await navigator.share({ title: "Das Phabi", text: shareMessage() }); } catch (e) { /* closed */ }
    } else {
      toast(await copyText(shareMessage()) ? "Invitation copied. Paste it in any app." : "Could not copy. Use Share on WhatsApp instead.");
    }
  },
  "sit": el => rooms.claimSeat(Number(el.dataset.seat)),
  "add-computer": el => rooms.addComputer(Number(el.dataset.seat)),
  "remove-seat": el => rooms.removeSeat(Number(el.dataset.seat)),
  "start-game": () => rooms.startGame(),
  "online-landscape": el => { ui.onlineLandscape = el.checked; },

  // ----- In the game -----
  "card": el => game.onCardTapped(el.dataset.card),
  "power-continue": () => game.onPowerAnnouncementContinue(),
  "decision": el => game.submitHostDecision(el.dataset.value),
  "play-again": () => game.startNewGame(),
  "continue-online": () => onContinueOnline(),
  "replace-seat": el => rooms.replaceWithComputer(Number(el.dataset.seat)),
  "ask-exit": () => { ui.askExit = true; },
  "keep-playing": () => { ui.askExit = false; },
  "end-game": () => leaveGame(),
  "toggle-view": () => setLandscape(!ui.landscape),
  "toggle-sound": () => sounds.setEnabled(!sounds.enabled)
};

app.addEventListener("click", event => {
  const el = event.target.closest("[data-action]");
  if (!el || el.disabled || el.tagName === "INPUT") return;
  const action = actions[el.dataset.action];
  if (!action) return;
  event.preventDefault();
  Promise.resolve(action(el)).finally(changed);
  changed();
});

app.addEventListener("change", event => {
  const el = event.target;
  if (el.tagName === "INPUT" && el.type === "checkbox" && el.dataset.action && actions[el.dataset.action]) {
    actions[el.dataset.action](el);
    changed();
  }
});

app.addEventListener("keydown", event => {
  // Enter or Space on a focused card plays it (keyboard players).
  const el = event.target;
  if ((event.key === "Enter" || event.key === " ") && el.dataset && el.dataset.action === "card") {
    event.preventDefault();
    game.onCardTapped(el.dataset.card);
  }
});

app.addEventListener("input", event => {
  const el = event.target;
  const field = el.dataset && el.dataset.field;
  if (!field) return;
  if (field === "code") {
    const v = el.value;
    const clean = v.length > ROOM_CODE_LENGTH ? extractCode(v) : cleanCode(v);
    if (clean !== v) el.value = clean;
    ui.form.code = clean;
    // Only the Join button depends on the code: update it without redrawing the field.
    const join = app.querySelector('[data-action="join-room"]');
    if (join) join.disabled = rooms.busy || clean.length !== ROOM_CODE_LENGTH;
    return;
  }
  ui.form[field] = el.value;
});

app.addEventListener("submit", event => {
  event.preventDefault();
  const form = event.target.dataset.form;
  if (form === "auth") {
    const f = ui.form;
    const done = ui.createMode ? auth.signUp(f.name, f.email, f.password) : auth.signIn(f.email, f.password);
    Promise.resolve(done).then(() => {
      if (auth.user) {
        ui.form.password = "";
        ui.screen = "home";
        changed();
      }
    });
  } else if (form === "join") {
    actions["join-room"]();
  } else if (form === "delete") {
    actions["delete-account"]();
  }
  changed();
});

window.addEventListener("resize", () => changed());
document.addEventListener("fullscreenchange", () => changed());

// Closing or reloading the page does NOT leave the room (like closing the app): the seat stays yours,
// and "Join room" with the same code brings you back into the game.
window.addEventListener("beforeunload", event => {
  if (ui.screen === "game" && game.isOnline) {
    event.preventDefault();
    event.returnValue = "";
  }
});

render();
