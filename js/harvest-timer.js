// Warm Harvest Reminder Timer for Rob Run (Grow Room + Custom Cycles)
// 100% client-side Web Audio synthesis — gentle, musical, non-intrusive tones.

const STORAGE_KEY = "rr_harvest_timer_v1";

const SOUND_LIST = [
  { id: "marimba",  en: "Warm Marimba",     de: "Warme Marimba" },
  { id: "rhodes",   en: "Soft E-Piano",     de: "E-Piano Akkord" },
  { id: "windchime",en: "Wind Chimes",      de: "Sanftes Windspiel" },
  { id: "kalimba",  en: "Kalimba Pluck",    de: "Kalimba" },
  { id: "glow",     en: "Warm Singing Bowl",de: "Sanfter Gong" },
  { id: "mute",     en: "Silent (Visual)",  de: "Lautlos (nur visuell)" },
];

export class HarvestTimer {
  constructor(mountEl, getLang, getDict) {
    this.mount = mountEl;
    this.getLang = getLang;
    this.getDict = getDict;
    this.audioCtx = null;
    this.open = false;
    this.tickHandle = null;
    this.lastRepeatAt = 0;
    this.baseTitle = document.title;

    this.state = this._loadState();
    this._renderShell();
    this._wireEvents();
    this._startLoop();
  }

  _defaultState() {
    return {
      fan: false,       // +12% speed
      pump: false,      // +14% speed
      uv: false,        // +24% speed
      customMin: null,  // optional manual minutes override
      sound: "marimba",
      volume: 0.55,
      repeat: false,    // gentle repeat every 2 min while ready
      notify: false,    // Browser Notification API
      endTime: null,    // epoch ms when harvest is ready
      durationMs: 60 * 60 * 1000,
      alerted: false,
    };
  }

  _loadState() {
    const def = this._defaultState();
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!raw || typeof raw !== "object") return def;
      return { ...def, ...raw };
    } catch {
      return def;
    }
  }

  _saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {}
  }

  getCycleSeconds() {
    if (this.state.customMin != null && this.state.customMin > 0) {
      return Math.round(this.state.customMin * 60);
    }
    const speedPct = (this.state.fan ? 12 : 0) + (this.state.pump ? 14 : 0) + (this.state.uv ? 24 : 0);
    // Build 4055: additive speed reductions off 60 min (50% total -> 30 min)
    return Math.round(60 * 60 * (1 - speedPct / 100));
  }

  _ensureAudio() {
    if (!this.audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) this.audioCtx = new Ctx();
    }
    if (this.audioCtx && this.audioCtx.state === "suspended") {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  playChime(soundId = this.state.sound) {
    if (!soundId || soundId === "mute") return;
    const ctx = this._ensureAudio();
    if (!ctx) return;

    const now = ctx.currentTime + 0.02;
    const vol = Math.max(0.02, Math.min(1, Number(this.state.volume) || 0.55)) * 0.42;

    // Master low-pass filter keeps every chime warm and free of harsh highs
    const master = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(soundId === "windchime" ? 2800 : 1500, now);
    lp.Q.setValueAtTime(0.7, now);
    master.gain.setValueAtTime(vol, now);
    master.connect(lp);
    lp.connect(ctx.destination);

    const tone = (freq, startOffset, dur, type = "sine", amp = 1, attack = 0.015) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      g.gain.setValueAtTime(0.0001, now + startOffset);
      g.gain.linearRampToValueAtTime(amp, now + startOffset + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + dur);
      osc.connect(g);
      g.connect(master);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + dur + 0.04);
    };

    if (soundId === "marimba") {
      // Warm wooden fifth: C5 -> G5 with subtle octave body
      tone(523.25, 0.00, 0.55, "triangle", 0.90, 0.008);
      tone(261.63, 0.00, 0.35, "sine",     0.35, 0.008);
      tone(783.99, 0.20, 0.85, "triangle", 0.85, 0.008);
      tone(392.00, 0.20, 0.45, "sine",     0.30, 0.008);
    } else if (soundId === "rhodes") {
      // Soft Rhodes Fmaj7 arpeggio: F4 -> A4 -> C5 -> E5
      const notes = [349.23, 440.00, 523.25, 659.25];
      notes.forEach((f, i) => {
        tone(f, i * 0.13, 1.35, "sine", 0.55, 0.025);
        tone(f * 2, i * 0.13, 0.45, "sine", 0.12, 0.015);
      });
    } else if (soundId === "windchime") {
      // Gentle pentatonic shimmer: G5 -> B5 -> D6 -> G6
      const notes = [783.99, 987.77, 1174.66, 1567.98];
      notes.forEach((f, i) => {
        tone(f, i * 0.16, 1.45, "sine", 0.38 - i * 0.05, 0.03);
      });
    } else if (soundId === "kalimba") {
      // Organic thumb-piano triad: D5 -> F#5 -> A5
      const notes = [587.33, 739.99, 880.00];
      notes.forEach((f, i) => {
        tone(f, i * 0.14, 0.72, "sine", 0.75, 0.007);
        tone(f * 1.5, i * 0.14, 0.18, "triangle", 0.15, 0.005);
      });
    } else if (soundId === "glow") {
      // Deep soothing singing bowl swell: C4 + G4 + C5
      tone(261.63, 0.00, 2.3, "sine", 0.65, 0.28);
      tone(392.00, 0.05, 2.1, "sine", 0.35, 0.32);
      tone(523.25, 0.12, 1.8, "sine", 0.18, 0.35);
    }
  }

  _sendDesktopNotification() {
    if (!this.state.notify || typeof Notification === "undefined") return;
    if (Notification.permission !== "granted") return;
    const dict = this.getDict();
    try {
      new Notification(dict.htNotifTitle, {
        body: dict.htNotifBody,
        icon: "./favicon.png",
        silent: true,
      });
    } catch {}
  }

  startOrRestart() {
    this._ensureAudio(); // unlock audio on user gesture
    const durMs = this.getCycleSeconds() * 1000;
    this.state.durationMs = durMs;
    this.state.endTime = Date.now() + durMs;
    this.state.alerted = false;
    this.lastRepeatAt = 0;
    this._saveState();
    this._syncUI();
  }

  stop() {
    this.state.endTime = null;
    this.state.alerted = false;
    this.lastRepeatAt = 0;
    this._saveState();
    this._syncUI();
  }

  _formatMMSS(totalSec) {
    const s = Math.max(0, Math.ceil(totalSec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }

  _formatClock(epochMs) {
    const d = new Date(epochMs);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  _renderShell() {
    if (!this.mount) return;
    this.mount.innerHTML = `
      <div class="ht-wrap">
        <button type="button" id="ht-pill" class="ht-pill" aria-expanded="false" aria-haspopup="dialog">
          <span class="ht-leaf" aria-hidden="true">🌿</span>
          <span id="ht-pill-label" class="ht-pill-label"></span>
          <span class="ht-pill-bar"><i id="ht-pill-fill"></i></span>
        </button>
        <button type="button" id="ht-quick-harvest" class="ht-quick-btn hidden"></button>

        <div id="ht-popover" class="ht-popover hidden" role="dialog" aria-label="Harvest Timer">
          <div class="ht-pop-head">
            <div class="ht-pop-title">
              <span>🌿</span>
              <strong id="ht-title"></strong>
            </div>
            <button type="button" id="ht-close" class="ht-close-btn" aria-label="Close">✕</button>
          </div>

          <div class="ht-display">
            <div id="ht-clock" class="ht-clock">60:00</div>
            <div id="ht-sub" class="ht-sub"></div>
            <div class="ht-bar-track"><div id="ht-bar-fill" class="ht-bar-fill"></div></div>
          </div>

          <div class="ht-actions">
            <button type="button" id="ht-main-btn" class="btn btn-primary ht-main-btn"></button>
            <button type="button" id="ht-stop-btn" class="btn btn-ghost btn-xs hidden"></button>
          </div>

          <div class="ht-section">
            <div class="ht-sec-head">
              <span id="ht-upgrades-lbl"></span>
              <span id="ht-cycle-badge" class="ht-cycle-badge"></span>
            </div>
            <div class="ht-upgrades">
              <button type="button" class="ht-upg-btn" data-upg="fan"></button>
              <button type="button" class="ht-upg-btn" data-upg="pump"></button>
              <button type="button" class="ht-upg-btn" data-upg="uv"></button>
            </div>
            <div class="ht-custom-row">
              <span id="ht-custom-lbl"></span>
              <div class="ht-custom-inputs">
                <input id="ht-custom-min" type="number" min="1" max="240" step="1" placeholder="—" />
                <span class="ht-min-unit">min</span>
                <button type="button" class="ht-preset-chip" data-preset-min="18">18m</button>
                <button type="button" class="ht-preset-chip" data-preset-min="30">30m</button>
                <button type="button" class="ht-preset-chip" data-preset-min="45">45m</button>
                <button type="button" class="ht-preset-chip" data-preset-min="">Auto</button>
              </div>
            </div>
          </div>

          <div class="ht-section">
            <div class="ht-sec-head">
              <span id="ht-sound-lbl"></span>
              <span id="ht-vol-pct" class="ht-vol-pct">55%</span>
            </div>
            <div class="ht-sound-row">
              <select id="ht-sound-select"></select>
              <button type="button" id="ht-test-btn" class="btn btn-secondary btn-xs">▶</button>
            </div>
            <input id="ht-vol-slider" class="ht-vol-slider" type="range" min="10" max="100" step="5" />
            <div class="ht-checks">
              <label class="ht-chk">
                <input id="ht-repeat" type="checkbox" />
                <span id="ht-repeat-lbl"></span>
              </label>
              <label class="ht-chk">
                <input id="ht-notify" type="checkbox" />
                <span id="ht-notify-lbl"></span>
              </label>
            </div>
          </div>
        </div>
      </div>
    `;

    this.els = {
      pill: this.mount.querySelector("#ht-pill"),
      pillLabel: this.mount.querySelector("#ht-pill-label"),
      pillFill: this.mount.querySelector("#ht-pill-fill"),
      quickBtn: this.mount.querySelector("#ht-quick-harvest"),
      pop: this.mount.querySelector("#ht-popover"),
      title: this.mount.querySelector("#ht-title"),
      closeBtn: this.mount.querySelector("#ht-close"),
      clock: this.mount.querySelector("#ht-clock"),
      sub: this.mount.querySelector("#ht-sub"),
      barFill: this.mount.querySelector("#ht-bar-fill"),
      mainBtn: this.mount.querySelector("#ht-main-btn"),
      stopBtn: this.mount.querySelector("#ht-stop-btn"),
      upgradesLbl: this.mount.querySelector("#ht-upgrades-lbl"),
      cycleBadge: this.mount.querySelector("#ht-cycle-badge"),
      customLbl: this.mount.querySelector("#ht-custom-lbl"),
      customInput: this.mount.querySelector("#ht-custom-min"),
      soundLbl: this.mount.querySelector("#ht-sound-lbl"),
      soundSelect: this.mount.querySelector("#ht-sound-select"),
      testBtn: this.mount.querySelector("#ht-test-btn"),
      volSlider: this.mount.querySelector("#ht-vol-slider"),
      volPct: this.mount.querySelector("#ht-vol-pct"),
      repeatChk: this.mount.querySelector("#ht-repeat"),
      repeatLbl: this.mount.querySelector("#ht-repeat-lbl"),
      notifyChk: this.mount.querySelector("#ht-notify"),
      notifyLbl: this.mount.querySelector("#ht-notify-lbl"),
    };

    this.applyLanguage();
  }

  applyLanguage() {
    if (!this.els) return;
    const lang = this.getLang();
    const dict = this.getDict();

    this.els.title.textContent = dict.htTitle;
    this.els.stopBtn.textContent = dict.htStop;
    this.els.upgradesLbl.textContent = dict.htUpgradesLbl;
    this.els.customLbl.textContent = dict.htCustomLbl;
    this.els.soundLbl.textContent = dict.htSoundLbl;
    this.els.testBtn.textContent = `▶ ${dict.htTest}`;
    this.els.repeatLbl.textContent = dict.htRepeat;
    this.els.notifyLbl.textContent = dict.htNotify;
    this.els.quickBtn.textContent = `${dict.htHarvestedBtn} ↻`;

    // Upgrade button labels
    const upgLabels = {
      fan: `${dict.htFan} (+12%)`,
      pump: `${dict.htPump} (+14%)`,
      uv: `${dict.htUv} (+24%)`,
    };
    this.mount.querySelectorAll(".ht-upg-btn").forEach((b) => {
      b.textContent = upgLabels[b.dataset.upg];
    });

    // Sound dropdown
    this.els.soundSelect.innerHTML = SOUND_LIST.map((s) =>
      `<option value="${s.id}"${s.id === this.state.sound ? " selected" : ""}>${s[lang] || s.en}</option>`
    ).join("");

    this.els.volSlider.value = String(Math.round((this.state.volume || 0.55) * 100));
    this.els.volPct.textContent = `${Math.round((this.state.volume || 0.55) * 100)}%`;
    this.els.repeatChk.checked = Boolean(this.state.repeat);
    this.els.notifyChk.checked = Boolean(this.state.notify);
    this.els.customInput.value = this.state.customMin != null ? String(this.state.customMin) : "";

    this._syncUI();
  }

  _syncUI() {
    if (!this.els) return;
    const dict = this.getDict();
    const now = Date.now();
    const cycleSec = this.getCycleSeconds();

    // Upgrade button active states
    this.mount.querySelectorAll(".ht-upg-btn").forEach((b) => {
      const active = this.state.customMin == null && Boolean(this.state[b.dataset.upg]);
      b.classList.toggle("active", active);
    });
    this.els.cycleBadge.textContent = `${dict.htCycle}: ${this._formatMMSS(cycleSec)}`;

    if (!this.state.endTime) {
      // IDLE
      this.els.pill.classList.remove("running", "ready");
      this.els.pillLabel.textContent = dict.htPillIdle;
      this.els.pillFill.style.width = "0%";
      this.els.quickBtn.classList.add("hidden");

      this.els.clock.textContent = this._formatMMSS(cycleSec);
      this.els.clock.classList.remove("ready");
      this.els.sub.textContent = dict.htIdleHint;
      this.els.barFill.style.width = "0%";
      this.els.barFill.classList.remove("ready");

      this.els.mainBtn.textContent = dict.htStart;
      this.els.mainBtn.classList.remove("ready-pulse");
      this.els.stopBtn.classList.add("hidden");
      if (document.title.startsWith("🌿")) document.title = dict.pageTitle || this.baseTitle;
      return;
    }

    const remMs = this.state.endTime - now;
    const durMs = Math.max(1000, this.state.durationMs || cycleSec * 1000);
    const pct = Math.min(100, Math.max(0, ((durMs - remMs) / durMs) * 100));

    if (remMs > 0) {
      // RUNNING
      const mmss = this._formatMMSS(remMs / 1000);
      this.els.pill.classList.add("running");
      this.els.pill.classList.remove("ready");
      this.els.pillLabel.textContent = mmss;
      this.els.pillFill.style.width = `${pct.toFixed(1)}%`;
      this.els.quickBtn.classList.add("hidden");

      this.els.clock.textContent = mmss;
      this.els.clock.classList.remove("ready");
      this.els.sub.textContent = `${dict.htReadyAt} ${this._formatClock(this.state.endTime)}`;
      this.els.barFill.style.width = `${pct.toFixed(1)}%`;
      this.els.barFill.classList.remove("ready");

      this.els.mainBtn.textContent = `${dict.htHarvestedRestart} ↻`;
      this.els.mainBtn.classList.remove("ready-pulse");
      this.els.stopBtn.classList.remove("hidden");
      if (document.title.startsWith("🌿")) document.title = dict.pageTitle || this.baseTitle;
    } else {
      // READY!
      this.els.pill.classList.remove("running");
      this.els.pill.classList.add("ready");
      this.els.pillLabel.textContent = dict.htPillReady;
      this.els.pillFill.style.width = "100%";
      this.els.quickBtn.classList.remove("hidden");

      this.els.clock.textContent = "00:00";
      this.els.clock.classList.add("ready");
      const overMin = Math.floor(Math.abs(remMs) / 60000);
      this.els.sub.textContent = overMin > 0
        ? `${dict.htReadyNow} (+${overMin} min)`
        : dict.htReadyNow;
      this.els.barFill.style.width = "100%";
      this.els.barFill.classList.add("ready");

      this.els.mainBtn.textContent = `${dict.htHarvestedRestart} ↻`;
      this.els.mainBtn.classList.add("ready-pulse");
      this.els.stopBtn.classList.remove("hidden");

      document.title = `🌿 ${dict.htPillReady} — ROB RUN`;

      if (!this.state.alerted) {
        this.state.alerted = true;
        this.lastRepeatAt = now;
        this._saveState();
        this.playChime();
        this._sendDesktopNotification();
      } else if (this.state.repeat && (now - this.lastRepeatAt) >= 120000) {
        this.lastRepeatAt = now;
        this.playChime();
      }
    }
  }

  _startLoop() {
    if (this.tickHandle) clearInterval(this.tickHandle);
    this.tickHandle = setInterval(() => this._syncUI(), 1000);
  }

  _setOpen(isOpen) {
    this.open = isOpen;
    this.els.pop.classList.toggle("hidden", !isOpen);
    this.els.pill.setAttribute("aria-expanded", String(isOpen));
  }

  _wireEvents() {
    this.els.pill.addEventListener("click", (e) => {
      e.stopPropagation();
      this._setOpen(!this.open);
    });
    this.els.closeBtn.addEventListener("click", () => this._setOpen(false));
    this.els.quickBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.startOrRestart();
    });
    this.els.mainBtn.addEventListener("click", () => this.startOrRestart());
    this.els.stopBtn.addEventListener("click", () => this.stop());

    // Close popover when clicking outside or pressing Esc
    document.addEventListener("click", (e) => {
      if (this.open && !this.mount.contains(e.target)) this._setOpen(false);
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.open) this._setOpen(false);
    });

    // Grow Room upgrades
    this.mount.querySelectorAll(".ht-upg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.upg;
        this.state.customMin = null;
        this.els.customInput.value = "";
        this.state[key] = !this.state[key];
        this._saveState();
        this._syncUI();
      });
    });

    // Custom minutes input + quick preset chips
    this.els.customInput.addEventListener("input", () => {
      const v = Number(this.els.customInput.value);
      this.state.customMin = (v >= 1 && v <= 240) ? v : null;
      this._saveState();
      this._syncUI();
    });

    this.mount.querySelectorAll(".ht-preset-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        const raw = chip.dataset.presetMin;
        if (!raw) {
          this.state.customMin = null;
          this.els.customInput.value = "";
        } else {
          this.state.customMin = Number(raw);
          this.els.customInput.value = raw;
        }
        this._saveState();
        this._syncUI();
      });
    });

    // Sound selector + immediate preview on change & Test button
    this.els.soundSelect.addEventListener("change", () => {
      this.state.sound = this.els.soundSelect.value;
      this._saveState();
      this.playChime();
    });
    this.els.testBtn.addEventListener("click", () => this.playChime());

    // Volume slider
    this.els.volSlider.addEventListener("input", () => {
      const pct = Number(this.els.volSlider.value);
      this.state.volume = pct / 100;
      this.els.volPct.textContent = `${pct}%`;
      this._saveState();
    });
    this.els.volSlider.addEventListener("change", () => this.playChime());

    // Repeat & Desktop Notifications
    this.els.repeatChk.addEventListener("change", () => {
      this.state.repeat = this.els.repeatChk.checked;
      this._saveState();
    });
    this.els.notifyChk.addEventListener("change", async () => {
      if (this.els.notifyChk.checked && typeof Notification !== "undefined") {
        if (Notification.permission === "default") {
          const perm = await Notification.requestPermission();
          if (perm !== "granted") this.els.notifyChk.checked = false;
        } else if (Notification.permission === "denied") {
          this.els.notifyChk.checked = false;
        }
      }
      this.state.notify = this.els.notifyChk.checked;
      this._saveState();
    });
  }
}
