// The app's four sounds (dealing, playing a card, party horn, bell). Browsers only allow sound after
// the player has tapped the page once, so the first sounds may be silent until then.

const FILES = { deal: "card_deal.wav", play: "card_play.wav", horn: "party_horn.wav", bell: "bell.wav" };

export class Sounds {
  constructor() {
    this.enabled = localStorage.getItem("das_phabi_sound") !== "off";
    this.ctx = null;
    this.buffers = {};
    this.loading = null;
    const unlock = () => {
      this.prepare();
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock);
  }

  prepare() {
    if (this.loading) return this.loading;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return Promise.resolve();
    this.ctx = new AC();
    this.loading = Promise.all(Object.entries(FILES).map(async ([name, file]) => {
      try {
        const data = await (await fetch("assets/sounds/" + file)).arrayBuffer();
        this.buffers[name] = await this.ctx.decodeAudioData(data);
      } catch (e) { /* that sound stays silent */ }
    }));
    return this.loading;
  }

  setEnabled(on) {
    this.enabled = on;
    localStorage.setItem("das_phabi_sound", on ? "on" : "off");
  }

  playBuffer(name, volume = 1) {
    if (!this.enabled || !this.ctx || this.ctx.state !== "running") return;
    const buffer = this.buffers[name];
    if (!buffer) return;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    source.connect(gain).connect(this.ctx.destination);
    source.start();
  }

  deal() { this.playBuffer("deal", 0.6); }
  play() { this.playBuffer("play", 0.9); }
  horn() { this.playBuffer("horn", 0.7); }
  bell() { this.playBuffer("bell", 0.7); }
}
