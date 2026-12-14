// Voice chat (a copy of the app's VoiceViewModel), with Agora's web library. Same voice channel as
// the Android app ("phabi_" + room code, user id = seat + 1), so web and Android players talk together.
//
// The token comes from your voice token server (agora-voice-token): the player's own Firebase login
// proves who they are, and the server checks they sit in that seat. Nothing secret is in the website.

import { VOICE_TOKEN_URL } from "./config.js";

const AGORA_SDK_URL = "https://cdn.jsdelivr.net/npm/agora-rtc-sdk-ng@4.24.10/AgoraRTC_N-production.js";

let sdkPromise = null;
function loadSdk() {
  if (window.AgoraRTC) return Promise.resolve(window.AgoraRTC);
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = AGORA_SDK_URL;
      s.async = true;
      s.onload = () => window.AgoraRTC ? resolve(window.AgoraRTC) : reject(new Error("no AgoraRTC"));
      s.onerror = () => { sdkPromise = null; reject(new Error("load failed")); };
      document.head.appendChild(s);
    });
  }
  return sdkPromise;
}

export class Voice {
  constructor(onChange, getIdToken) {
    this.onChange = onChange;
    this.getIdToken = getIdToken; // (refresh) => Promise<string>
    this.state = "OFF";           // OFF | CONNECTING | ON
    this.muted = false;
    this.speakerOn = true;
    this.message = null;
    this.speakingSeats = new Set();
    this.voiceSeats = new Set();
    this.blockedSeats = new Set();
    this.client = null;
    this.mic = null;
    this.room = null;
    this.mySeat = null;
    this.attempt = 0;
  }

  changed() { this.onChange && this.onChange(); }
  show(text) { this.message = text; this.changed(); }

  get iAmSpeaking() { return this.state === "ON" && !this.muted && this.speakingSeats.has(this.mySeat); }

  /** Mic button: join and talk; when in voice, mute or unmute. */
  async tapMic(room, seat) {
    if (this.state === "OFF") return this.join(room, seat, false);
    if (this.state === "ON") return this.setMuted(!this.muted);
  }

  /** Speaker button: join and only listen; when in voice, hear the others or silence them. */
  async tapSpeaker(room, seat) {
    if (this.state === "OFF") return this.join(room, seat, true);
    if (this.state === "ON") {
      this.speakerOn = !this.speakerOn;
      this.applyVolumes();
      this.changed();
    }
  }

  async join(room, seat, startMuted) {
    if (this.state !== "OFF") return;
    if (!room || seat === null || seat === undefined) { this.show("Take a seat to join voice chat."); return; }
    if (!VOICE_TOKEN_URL) { this.show("Voice chat is not set up on this website."); return; }
    const attempt = ++this.attempt;
    this.room = room;
    this.mySeat = seat;
    this.muted = startMuted;
    this.speakerOn = true;
    this.message = null;
    this.state = "CONNECTING";
    this.changed();
    try {
      const [AgoraRTC, t] = await Promise.all([loadSdk(), this.fetchToken(room, seat)]);
      if (attempt !== this.attempt) return; // hung up while waiting
      AgoraRTC.setLogLevel(3);
      const client = AgoraRTC.createClient({ mode: "rtc", codec: "vp8" });
      this.client = client;
      client.on("user-published", async (user, mediaType) => {
        if (mediaType !== "audio") return;
        try {
          await client.subscribe(user, "audio");
          user.audioTrack.play();
          this.applyVolumes();
        } catch (e) { /* the player left again */ }
      });
      client.on("user-joined", () => this.updateSeats());
      client.on("user-left", () => this.updateSeats());
      client.enableAudioVolumeIndicator();
      client.on("volume-indicator", list => {
        const speaking = new Set();
        list.forEach(v => {
          const seat = v.uid === 0 || v.uid === t.uid ? this.mySeat : Number(v.uid) - 1;
          if (v.level > 5) speaking.add(seat);
        });
        const before = [...this.speakingSeats].sort().join();
        this.speakingSeats = speaking;
        if (before !== [...speaking].sort().join()) this.changed();
      });
      await client.join(t.appId, t.channel, t.token, t.uid);
      if (attempt !== this.attempt) { client.leave(); return; }
      this.state = "ON";
      this.updateSeats();
      if (!this.muted) await this.startMic();
      this.message = this.muted ? "Voice chat connected. Your mic is off: tap Mic to talk." : "Voice chat connected.";
      this.changed();
    } catch (e) {
      if (attempt !== this.attempt) return;
      console.warn("voice", e);
      const text = e && e.friendly ? e.message : "Could not start voice chat. Check the internet connection.";
      this.leave();
      this.show(text);
    }
  }

  async startMic() {
    const AgoraRTC = window.AgoraRTC;
    try {
      if (!this.mic) {
        this.mic = await AgoraRTC.createMicrophoneAudioTrack({ AEC: true, ANS: true, AGC: true });
        await this.client.publish([this.mic]);
      } else {
        await this.mic.setMuted(false);
      }
      this.muted = false;
    } catch (e) {
      this.muted = true;
      const denied = e && (e.code === "PERMISSION_DENIED" || /permission|denied|NotAllowed/i.test(String(e.message || e.name)));
      this.message = denied
        ? "Voice chat needs permission to use the microphone. Allow it in the browser (the lock or mic icon next to the address)."
        : "Could not use the microphone.";
    }
    this.changed();
  }

  async setMuted(muted) {
    if (this.state !== "ON") return;
    if (!muted) return this.startMic();
    this.muted = true;
    if (this.mic) await this.mic.setMuted(true);
    this.changed();
  }

  /** Blocked players are silenced on this browser. */
  setBlockedSeats(seats) {
    this.blockedSeats = new Set(seats);
    this.applyVolumes();
  }

  applyVolumes() {
    if (!this.client) return;
    this.client.remoteUsers.forEach(u => {
      if (!u.audioTrack) return;
      const silenced = !this.speakerOn || this.blockedSeats.has(Number(u.uid) - 1);
      u.audioTrack.setVolume(silenced ? 0 : 100);
    });
  }

  updateSeats() {
    if (!this.client) return;
    const seats = new Set([this.mySeat]);
    this.client.remoteUsers.forEach(u => seats.add(Number(u.uid) - 1));
    this.voiceSeats = seats;
    this.changed();
  }

  /** Leaves voice chat (when you leave the room). */
  leave() {
    this.attempt++;
    const client = this.client, mic = this.mic;
    this.client = null;
    this.mic = null;
    if (mic) { try { mic.close(); } catch (e) { /* already closed */ } }
    if (client) client.leave().catch(() => {});
    this.state = "OFF";
    this.muted = false;
    this.speakerOn = true;
    this.room = null;
    this.voiceSeats = new Set();
    this.speakingSeats = new Set();
    this.changed();
  }

  async fetchToken(room, seat) {
    const friendly = text => { const e = new Error(text); e.friendly = true; return e; };
    const ask = async refresh => {
      let token;
      try { token = await this.getIdToken(refresh); } catch (e) { token = null; }
      if (!token) throw friendly("Please sign in to use voice chat.");
      let res;
      try {
        res = await fetch(VOICE_TOKEN_URL.replace(/\/+$/, "") + "/", {
          method: "POST",
          headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify({ room: String(room).toUpperCase().replace(/[^A-Z0-9]/g, ""), seat })
        });
      } catch (e) {
        throw friendly("Could not reach the voice server. Check the internet connection.");
      }
      let body = {};
      try { body = await res.json(); } catch (e) { /* not JSON */ }
      return { status: res.status, body };
    };
    let r = await ask(false);
    if (r.status === 401) r = await ask(true);
    if (r.status === 401) throw friendly("Voice chat could not confirm your login. Please sign out and sign in again.");
    if (r.status === 403) {
      throw friendly(/another device/.test(r.body.error || "") ? "Voice chat: this account is signed in on another device." : "Voice chat is only for players sitting at this table.");
    }
    if (r.status < 200 || r.status > 299 || !r.body.token) throw friendly(("The voice server had a problem (" + r.status + "). " + (r.body.error || "")).trim());
    return r.body;
  }
}

/** The Mic and Speaker buttons (green = on, red = off, grey = not in voice yet). */
export function voiceButtonsHtml(voice) {
  const on = voice.state === "ON";
  const wait = voice.state === "CONNECTING";
  const micCls = !on ? "" : voice.muted ? "off" : "on";
  const spkCls = !on ? "" : voice.speakerOn ? "on" : "off";
  const micLabel = !on ? "Mic" : voice.muted ? "Mic off" : "Mic on";
  const spkLabel = !on ? "Speaker" : voice.speakerOn ? "Speaker on" : "Speaker off";
  return `<div class="voice-btn"><button class="circle ${micCls}${voice.iAmSpeaking ? " glow" : ""}" data-action="voice-mic" aria-label="${micLabel}">${wait ? "⏳" : "🎤"}</button><small>${micLabel}</small></div>` +
    `<div class="voice-btn"><button class="circle ${spkCls}" data-action="voice-speaker" aria-label="${spkLabel}">${wait ? "⏳" : on && !voice.speakerOn ? "🔈" : "🔊"}</button><small>${spkLabel}</small></div>`;
}
