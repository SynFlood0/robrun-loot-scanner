// Multi-Station Warm Base Timer Hub for Rob Run (Build 4055)
// Grow Room · Chem Lab (Reactor & Freezer) · Cargo Boxes · Contraband · Custom/Raid
// 100% client-side Web Audio synthesis — gentle, warm, musical reminder tones.

const STORAGE_KEY = "rr_base_timers_v2";
const LEGACY_KEY = "rr_harvest_timer_v1";

const SOUND_LIST = [
  { id: "marimba",   en: "Warm Marimba",      de: "Warme Marimba", pt: "Marimba Suave" },
  { id: "rhodes",    en: "Soft E-Piano",      de: "E-Piano Akkord", pt: "Piano Elétrico Suave" },
  { id: "windchime", en: "Wind Chimes",       de: "Sanftes Windspiel", pt: "Sinos de Vento" },
  { id: "kalimba",   en: "Kalimba Pluck",     de: "Kalimba", pt: "Kalimba" },
  { id: "glow",      en: "Warm Singing Bowl", de: "Sanfter Gong", pt: "Tigela Tibetana" },
  { id: "mute",      en: "Silent (Visual)",   de: "Lautlos (nur visuell)", pt: "Silencioso (só visual)" },
];

// Station definitions — exact Rob Run Build 4055 game-code timings
const STATIONS = [
  {
    id: "grow",
    icon: "🌿",
    accent: "#2ed46a",
    nameKey: "htStGrow",
    readyKey: "htReadyGrow",
    doneKey: "htDoneGrow",
    baseMin: 60,
    upgrades: [
      { key: "fan",  pct: 12, labelKey: "htFan" },
      { key: "pump", pct: 14, labelKey: "htPump" },
      { key: "uv",   pct: 24, labelKey: "htUv" },
    ],
  },
  {
    id: "reactor",
    icon: "⚗️",
    accent: "#38bdf8",
    nameKey: "htStReactor",
    readyKey: "htReadyReactor",
    doneKey: "htDoneReactor",
    tiers: [
      { id: "unc",  min: 60,   labelKey: "htTierUnc" },
      { id: "epic", min: 53,   labelKey: "htTierEpic" },
      { id: "leg",  min: 44.9, labelKey: "htTierLeg" },
    ],
    defaultTier: "unc",
    upgrades: [
      { key: "distLab", pct: 20, labelKey: "htDistLab" },
    ],
  },
  {
    id: "freezer",
    icon: "❄️",
    accent: "#60a5fa",
    nameKey: "htStFreezer",
    readyKey: "htReadyFreezer",
    doneKey: "htDoneFreezer",
    baseMin: 60,
    upgrades: [
      { key: "evap",    pct: 11.7, labelKey: "htEvap" },
      { key: "refrig",  pct: 13,   labelKey: "htRefrig" },
      { key: "distLab", pct: 20,   labelKey: "htDistLab" },
    ],
  },
  {
    id: "boxes",
    icon: "📦",
    accent: "#e6b134",
    nameKey: "htStBoxes",
    readyKey: "htReadyBoxes",
    doneKey: "htDoneBoxes",
    tiers: [
      { id: "crate", min: 30, labelKey: "htBoxCrate" },
      { id: "col",   min: 15, labelKey: "htBoxCol" },
      { id: "safe",  min: 60, labelKey: "htBoxSafe" },
    ],
    defaultTier: "crate",
    upgrades: [
      { key: "locksmith", pct: 20, labelKey: "htLocksmith" },
      { key: "saw",       pct: 20, labelKey: "htSaw" },
    ],
  },
  {
    id: "contraband",
    icon: "🏷️",
    accent: "#c084fc",
    nameKey: "htStContraband",
    readyKey: "htReadyContraband",
    doneKey: "htDoneContraband",
    baseMin: 30,
    upgrades: [
      { key: "lblUnc", pct: 15, labelKey: "htLblUnc" },
      { key: "lblLeg", pct: 25, labelKey: "htLblLeg" },
    ],
  },
  {
    id: "custom",
    icon: "⏱️",
    accent: "#f59e0b",
    nameKey: "htStCustom",
    readyKey: "htReadyCustom",
    doneKey: "htDoneCustom",
    baseMin: 8,
    isCustom: true,
    presets: [
      { min: 4,  label: "4m" },
      { min: 8,  label: "8m" },
      { min: 15, label: "15m" },
      { min: 30, label: "30m" },
      { min: 60, label: "60m" },
    ],
  },
];

const STATION_MAP = Object.fromEntries(STATIONS.map((s) => [s.id, s]));

export class HarvestTimer {
  constructor(mountEl, getLang, getDict) {
    this.mount = mountEl;
    this.getLang = getLang;
    this.getDict = getDict;
    this.audioCtx = null;
    this.open = false;
    this.expandedId = null;
    this.tickHandle = null;
    this.baseTitle = document.title;

    this.state = this._loadState();
    this._renderShell();
    this._wireEvents();
    this._startLoop();
  }

  _defaultStationState(st) {
    const upg = {};
    if (st.upgrades) st.upgrades.forEach((u) => { upg[u.key] = false; });
    return {
      tier: st.defaultTier || null,
      upgrades: upg,
      customMin: st.isCustom ? st.baseMin : null,
      customName: "",
      sound: "default", // "default" or any SOUND_LIST id
      endTime: null,
      durationMs: Math.round(st.baseMin || 30) * 60 * 1000,
      alerted: false,
      lastRepeatAt: 0,
    };
  }

  _defaultState() {
    const timers = {};
    STATIONS.forEach((st) => { timers[st.id] = this._defaultStationState(st); });
    return {
      sound: "marimba",
      volume: 0.55,
      repeat: false,
      notify: false,
      timers,
    };
  }

  _loadState() {
    const def = this._defaultState();
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (raw && typeof raw === "object" && raw.timers) {
        const merged = {
          sound: raw.sound || def.sound,
          volume: typeof raw.volume === "number" ? raw.volume : def.volume,
          repeat: Boolean(raw.repeat),
          notify: Boolean(raw.notify),
          timers: {},
        };
        STATIONS.forEach((st) => {
          const base = this._defaultStationState(st);
          const saved = raw.timers[st.id] || {};
          merged.timers[st.id] = {
            ...base,
            ...saved,
            upgrades: { ...base.upgrades, ...(saved.upgrades || {}) },
          };
        });
        return merged;
      }

      // Seamless migration from v1 single Grow Room timer
      const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) || "null");
      if (legacy && typeof legacy === "object") {
        def.sound = legacy.sound || def.sound;
        def.volume = typeof legacy.volume === "number" ? legacy.volume : def.volume;
        def.repeat = Boolean(legacy.repeat);
        def.notify = Boolean(legacy.notify);
        def.timers.grow.upgrades.fan = Boolean(legacy.fan);
        def.timers.grow.upgrades.pump = Boolean(legacy.pump);
        def.timers.grow.upgrades.uv = Boolean(legacy.uv);
        def.timers.grow.customMin = legacy.customMin != null ? legacy.customMin : null;
        def.timers.grow.endTime = legacy.endTime || null;
        def.timers.grow.durationMs = legacy.durationMs || 3600000;
        def.timers.grow.alerted = Boolean(legacy.alerted);
      }
      return def;
    } catch {
      return def;
    }
  }

  _saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {}
  }

  getCycleSeconds(stationId) {
    const st = STATION_MAP[stationId];
    const ts = this.state.timers[stationId];
    if (!st || !ts) return 1800;

    if (ts.customMin != null && ts.customMin > 0) {
      return Math.round(ts.customMin * 60);
    }

    let baseMin = st.baseMin || 30;
    if (st.tiers) {
      const found = st.tiers.find((t) => t.id === ts.tier) || st.tiers[0];
      baseMin = found.min;
    }

    let speedPct = 0;
    if (st.upgrades) {
      st.upgrades.forEach((u) => {
        if (ts.upgrades && ts.upgrades[u.key]) speedPct += u.pct;
      });
    }
    const clampedPct = Math.min(85, Math.max(0, speedPct));
    return Math.max(5, Math.round(baseMin * 60 * (1 - clampedPct / 100)));
  }

  getEffectiveSound(stationId) {
    const ts = this.state.timers[stationId];
    if (ts && ts.sound && ts.sound !== "default") return ts.sound;
    return this.state.sound;
  }

  getStationDisplayName(stationId) {
    const st = STATION_MAP[stationId];
    const ts = this.state.timers[stationId];
    const dict = this.getDict();
    if (st.isCustom && ts.customName && ts.customName.trim()) {
      return ts.customName.trim();
    }
    return dict[st.nameKey] || st.id;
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

  _sendDesktopNotification(stationId) {
    if (!this.state.notify || typeof Notification === "undefined") return;
    if (Notification.permission !== "granted") return;
    const st = STATION_MAP[stationId];
    const dict = this.getDict();
    const label = this.getStationDisplayName(stationId);
    try {
      new Notification(`${st.icon} Rob Run — ${label}`, {
        body: dict.htNotifGenericBody,
        icon: "./favicon.png",
        silent: true,
      });
    } catch {}
  }

  startOrRestart(stationId) {
    const ts = this.state.timers[stationId];
    if (!ts) return;
    this._ensureAudio(); // unlock audio on user gesture
    const durMs = this.getCycleSeconds(stationId) * 1000;
    ts.durationMs = durMs;
    ts.endTime = Date.now() + durMs;
    ts.alerted = false;
    ts.lastRepeatAt = 0;
    this._saveState();
    this._syncUI();
  }

  stop(stationId) {
    const ts = this.state.timers[stationId];
    if (!ts) return;
    ts.endTime = null;
    ts.alerted = false;
    ts.lastRepeatAt = 0;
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

    const cardsHtml = STATIONS.map((st) => {
      const tierHtml = st.tiers
        ? `<div class="ht-cfg-group">
             <div class="ht-cfg-lbl" data-i18n-tier="${st.id}"></div>
             <div class="ht-tier-row">
               ${st.tiers.map((t) => `<button type="button" class="ht-tier-btn" data-st="${st.id}" data-tier="${t.id}"></button>`).join("")}
             </div>
           </div>`
        : "";

      const upgHtml = st.upgrades && st.upgrades.length
        ? `<div class="ht-cfg-group">
             <div class="ht-cfg-lbl" data-i18n-upg="${st.id}"></div>
             <div class="ht-upgrades cols-${Math.min(3, st.upgrades.length)}">
               ${st.upgrades.map((u) => `<button type="button" class="ht-upg-btn" data-st="${st.id}" data-upg="${u.key}"></button>`).join("")}
             </div>
           </div>`
        : "";

      const customNameHtml = st.isCustom
        ? `<div class="ht-cfg-inline">
             <span class="ht-cfg-lbl" data-i18n-cname="${st.id}"></span>
             <input type="text" class="ht-name-input" data-st="${st.id}" maxlength="22" />
           </div>`
        : "";

      const presetsHtml = st.isCustom
        ? st.presets.map((p) => `<button type="button" class="ht-preset-chip" data-st="${st.id}" data-preset-min="${p.min}">${p.label}</button>`).join("")
        : `<button type="button" class="ht-preset-chip" data-st="${st.id}" data-preset-min="">Auto</button>`;

      return `
        <div class="ht-card" data-card="${st.id}" style="--st-accent: ${st.accent}">
          <div class="ht-card-main">
            <div class="ht-card-info" data-toggle-cfg="${st.id}">
              <span class="ht-card-icon" aria-hidden="true">${st.icon}</span>
              <div class="ht-card-text">
                <div class="ht-card-name" data-st-name="${st.id}"></div>
                <div class="ht-card-sub" data-st-sub="${st.id}"></div>
              </div>
            </div>
            <div class="ht-card-right">
              <span class="ht-card-time" data-st-time="${st.id}">00:00</span>
              <button type="button" class="ht-card-act" data-act="${st.id}"></button>
              <button type="button" class="ht-card-stop hidden" data-stop="${st.id}" title="Stop">■</button>
              <button type="button" class="ht-card-cfg-btn" data-toggle-cfg="${st.id}" aria-label="Settings">⚙</button>
            </div>
          </div>
          <div class="ht-card-bar"><i data-st-bar="${st.id}"></i></div>
          <div class="ht-card-cfg hidden" data-cfg="${st.id}">
            ${customNameHtml}
            ${tierHtml}
            ${upgHtml}
            <div class="ht-cfg-inline">
              <span class="ht-cfg-lbl" data-i18n-manual="${st.id}"></span>
              <div class="ht-custom-inputs">
                <input class="ht-min-input" data-min-input="${st.id}" type="number" min="1" max="240" step="1" placeholder="—" />
                <span class="ht-min-unit">min</span>
                ${presetsHtml}
              </div>
            </div>
            <div class="ht-cfg-inline">
              <span class="ht-cfg-lbl" data-i18n-stsound="${st.id}"></span>
              <div class="ht-st-sound-wrap">
                <select class="ht-st-sound-sel" data-st-sound="${st.id}"></select>
                <button type="button" class="ht-mini-play" data-st-play="${st.id}" title="Test">▶</button>
              </div>
            </div>
          </div>
        </div>
      `;
    }).join("");

    this.mount.innerHTML = `
      <div class="ht-wrap">
        <button type="button" id="ht-pill" class="ht-pill" aria-expanded="false" aria-haspopup="dialog">
          <span id="ht-pill-icon" class="ht-leaf" aria-hidden="true">⏱️</span>
          <span id="ht-pill-label" class="ht-pill-label"></span>
          <span id="ht-pill-extra" class="ht-pill-extra hidden"></span>
          <span class="ht-pill-bar"><i id="ht-pill-fill"></i></span>
        </button>
        <button type="button" id="ht-quick-harvest" class="ht-quick-btn hidden"></button>

        <div id="ht-popover" class="ht-popover hidden" role="dialog" aria-label="Base Timers">
          <div class="ht-pop-head">
            <div class="ht-pop-title">
              <span>⏱️</span>
              <strong id="ht-title"></strong>
              <span id="ht-active-badge" class="ht-active-badge hidden"></span>
            </div>
            <button type="button" id="ht-close" class="ht-close-btn" aria-label="Close">✕</button>
          </div>

          <div class="ht-cards-list">
            ${cardsHtml}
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
      pillIcon: this.mount.querySelector("#ht-pill-icon"),
      pillLabel: this.mount.querySelector("#ht-pill-label"),
      pillExtra: this.mount.querySelector("#ht-pill-extra"),
      pillFill: this.mount.querySelector("#ht-pill-fill"),
      quickBtn: this.mount.querySelector("#ht-quick-harvest"),
      pop: this.mount.querySelector("#ht-popover"),
      title: this.mount.querySelector("#ht-title"),
      activeBadge: this.mount.querySelector("#ht-active-badge"),
      closeBtn: this.mount.querySelector("#ht-close"),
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

    this.cardEls = {};
    STATIONS.forEach((st) => {
      this.cardEls[st.id] = {
        card: this.mount.querySelector(`[data-card="${st.id}"]`),
        name: this.mount.querySelector(`[data-st-name="${st.id}"]`),
        sub: this.mount.querySelector(`[data-st-sub="${st.id}"]`),
        time: this.mount.querySelector(`[data-st-time="${st.id}"]`),
        act: this.mount.querySelector(`[data-act="${st.id}"]`),
        stop: this.mount.querySelector(`[data-stop="${st.id}"]`),
        bar: this.mount.querySelector(`[data-st-bar="${st.id}"]`),
        cfg: this.mount.querySelector(`[data-cfg="${st.id}"]`),
        cfgBtn: this.mount.querySelector(`.ht-card-cfg-btn[data-toggle-cfg="${st.id}"]`),
        minInput: this.mount.querySelector(`[data-min-input="${st.id}"]`),
        nameInput: this.mount.querySelector(`.ht-name-input[data-st="${st.id}"]`),
        soundSel: this.mount.querySelector(`[data-st-sound="${st.id}"]`),
      };
    });

    this.applyLanguage();
  }

  applyLanguage() {
    if (!this.els) return;
    const lang = this.getLang();
    const dict = this.getDict();

    this.els.title.textContent = dict.htHubTitle;
    this.els.soundLbl.textContent = dict.htSoundLbl;
    this.els.testBtn.textContent = `▶ ${dict.htTest}`;
    this.els.repeatLbl.textContent = dict.htRepeat;
    this.els.notifyLbl.textContent = dict.htNotify;

    // Global sound dropdown
    this.els.soundSelect.innerHTML = SOUND_LIST.map((s) =>
      `<option value="${s.id}"${s.id === this.state.sound ? " selected" : ""}>${s[lang] || s.en}</option>`
    ).join("");

    // Per-station labels, upgrades, tiers, sound dropdowns
    STATIONS.forEach((st) => {
      const ts = this.state.timers[st.id];
      const ce = this.cardEls[st.id];

      const tierLbl = this.mount.querySelector(`[data-i18n-tier="${st.id}"]`);
      if (tierLbl) tierLbl.textContent = st.id === "boxes" ? dict.htBoxTypeLbl : dict.htTierLbl;

      const upgLbl = this.mount.querySelector(`[data-i18n-upg="${st.id}"]`);
      if (upgLbl) upgLbl.textContent = dict.htUpgradesShort;

      const manLbl = this.mount.querySelector(`[data-i18n-manual="${st.id}"]`);
      if (manLbl) manLbl.textContent = st.isCustom ? dict.htDurationLbl : dict.htCustomLbl;

      const cnameLbl = this.mount.querySelector(`[data-i18n-cname="${st.id}"]`);
      if (cnameLbl) cnameLbl.textContent = dict.htNameLbl;

      const sndLbl = this.mount.querySelector(`[data-i18n-stsound="${st.id}"]`);
      if (sndLbl) sndLbl.textContent = dict.htStationSoundLbl;

      if (ce.nameInput) {
        ce.nameInput.placeholder = dict.htCustomNamePh;
        ce.nameInput.value = ts.customName || "";
      }

      if (st.tiers) {
        st.tiers.forEach((t) => {
          const b = this.mount.querySelector(`.ht-tier-btn[data-st="${st.id}"][data-tier="${t.id}"]`);
          if (b) b.textContent = `${dict[t.labelKey]} (${t.min}m)`;
        });
      }

      if (st.upgrades) {
        st.upgrades.forEach((u) => {
          const b = this.mount.querySelector(`.ht-upg-btn[data-st="${st.id}"][data-upg="${u.key}"]`);
          if (b) b.textContent = `${dict[u.labelKey]} (+${u.pct}%)`;
        });
      }

      if (ce.soundSel) {
        ce.soundSel.innerHTML = `<option value="default"${ts.sound === "default" ? " selected" : ""}>${dict.htSoundDefault}</option>` +
          SOUND_LIST.map((s) =>
            `<option value="${s.id}"${ts.sound === s.id ? " selected" : ""}>${s[lang] || s.en}</option>`
          ).join("");
      }

      if (ce.minInput) {
        ce.minInput.value = ts.customMin != null ? String(ts.customMin) : "";
      }
    });

    this.els.volSlider.value = String(Math.round((this.state.volume || 0.55) * 100));
    this.els.volPct.textContent = `${Math.round((this.state.volume || 0.55) * 100)}%`;
    this.els.repeatChk.checked = Boolean(this.state.repeat);
    this.els.notifyChk.checked = Boolean(this.state.notify);

    this._syncUI();
  }

  _getConfigSummary(stationId) {
    const st = STATION_MAP[stationId];
    const ts = this.state.timers[stationId];
    const dict = this.getDict();

    if (st.isCustom) {
      return `${dict.htCycle}: ${this._formatMMSS(this.getCycleSeconds(stationId))}`;
    }
    if (ts.customMin != null && ts.customMin > 0) {
      return `${dict.htManualShort} · ${ts.customMin}m`;
    }
    const parts = [];
    if (st.tiers) {
      const t = st.tiers.find((x) => x.id === ts.tier) || st.tiers[0];
      parts.push(dict[t.labelKey]);
    }
    if (st.upgrades) {
      const activePct = st.upgrades.reduce((acc, u) => acc + (ts.upgrades[u.key] ? u.pct : 0), 0);
      if (activePct > 0) parts.push(`+${Math.round(activePct * 10) / 10}%`);
    }
    return parts.length ? parts.join(" · ") : dict.htBaseSpeed;
  }

  _syncUI() {
    if (!this.els) return;
    const dict = this.getDict();
    const now = Date.now();

    const runningList = [];
    const readyList = [];
    let stateDirty = false;
    let soundPlayedThisTick = false;

    STATIONS.forEach((st) => {
      const ts = this.state.timers[st.id];
      const ce = this.cardEls[st.id];
      const cycleSec = this.getCycleSeconds(st.id);

      ce.name.textContent = this.getStationDisplayName(st.id);

      // Config drawer active states
      const isExpanded = this.expandedId === st.id;
      ce.cfg.classList.toggle("hidden", !isExpanded);
      ce.cfgBtn.classList.toggle("active", isExpanded);

      if (st.tiers) {
        st.tiers.forEach((t) => {
          const b = this.mount.querySelector(`.ht-tier-btn[data-st="${st.id}"][data-tier="${t.id}"]`);
          if (b) b.classList.toggle("active", ts.customMin == null && ts.tier === t.id);
        });
      }
      if (st.upgrades) {
        st.upgrades.forEach((u) => {
          const b = this.mount.querySelector(`.ht-upg-btn[data-st="${st.id}"][data-upg="${u.key}"]`);
          if (b) b.classList.toggle("active", ts.customMin == null && Boolean(ts.upgrades[u.key]));
        });
      }

      if (!ts.endTime) {
        // IDLE
        ce.card.classList.remove("running", "ready");
        ce.time.textContent = this._formatMMSS(cycleSec);
        ce.sub.textContent = this._getConfigSummary(st.id);
        ce.bar.style.width = "0%";
        ce.act.textContent = dict.htStartShort;
        ce.act.classList.remove("is-ready", "is-running");
        ce.stop.classList.add("hidden");
        return;
      }

      const remMs = ts.endTime - now;
      const durMs = Math.max(1000, ts.durationMs || cycleSec * 1000);
      const pct = Math.min(100, Math.max(0, ((durMs - remMs) / durMs) * 100));

      if (remMs > 0) {
        // RUNNING
        const mmss = this._formatMMSS(remMs / 1000);
        ce.card.classList.add("running");
        ce.card.classList.remove("ready");
        ce.time.textContent = mmss;
        ce.sub.textContent = `${dict.htReadyAt} ${this._formatClock(ts.endTime)}`;
        ce.bar.style.width = `${pct.toFixed(1)}%`;
        ce.act.textContent = "↻";
        ce.act.title = dict.htRestartTitle;
        ce.act.classList.remove("is-ready");
        ce.act.classList.add("is-running");
        ce.stop.classList.remove("hidden");
        runningList.push({ st, ts, remMs, pct, mmss });
      } else {
        // READY!
        ce.card.classList.remove("running");
        ce.card.classList.add("ready");
        ce.time.textContent = "00:00";
        const overMin = Math.floor(Math.abs(remMs) / 60000);
        ce.sub.textContent = overMin > 0
          ? `${dict[st.readyKey]} (+${overMin}m)`
          : dict[st.readyKey];
        ce.bar.style.width = "100%";
        ce.act.textContent = `${dict[st.doneKey]} ↻`;
        ce.act.title = dict[st.doneKey];
        ce.act.classList.add("is-ready");
        ce.act.classList.remove("is-running");
        ce.stop.classList.remove("hidden");
        readyList.push({ st, ts, remMs });

        if (!ts.alerted) {
          ts.alerted = true;
          ts.lastRepeatAt = now;
          stateDirty = true;
          if (!soundPlayedThisTick) {
            this.playChime(this.getEffectiveSound(st.id));
            soundPlayedThisTick = true;
          }
          this._sendDesktopNotification(st.id);
        } else if (this.state.repeat && (now - (ts.lastRepeatAt || 0)) >= 120000) {
          ts.lastRepeatAt = now;
          stateDirty = true;
          if (!soundPlayedThisTick) {
            this.playChime(this.getEffectiveSound(st.id));
            soundPlayedThisTick = true;
          }
        }
      }
    });

    if (stateDirty) this._saveState();

    // Active counter badge in popover header
    const totalActive = runningList.length + readyList.length;
    if (totalActive > 0) {
      this.els.activeBadge.textContent = `${totalActive} ${dict.htActive}`;
      this.els.activeBadge.classList.remove("hidden");
    } else {
      this.els.activeBadge.classList.add("hidden");
    }

    // Topbar Pill + 1-Click Quick Action Button + Document Title
    if (readyList.length > 0) {
      // Show oldest-ready station first
      readyList.sort((a, b) => a.remMs - b.remMs);
      const top = readyList[0];
      const moreCount = readyList.length - 1;

      this.els.pill.classList.remove("running");
      this.els.pill.classList.add("ready");
      this.els.pillIcon.textContent = top.st.icon;
      this.els.pillLabel.textContent = dict[top.st.readyKey];
      this.els.pillFill.style.width = "100%";

      if (moreCount > 0) {
        this.els.pillExtra.textContent = `+${moreCount}`;
        this.els.pillExtra.classList.remove("hidden");
      } else {
        this.els.pillExtra.classList.add("hidden");
      }

      this.els.quickBtn.textContent = `${top.st.icon} ${dict[top.st.doneKey]} ↻`;
      this.els.quickBtn.dataset.quickSt = top.st.id;
      this.els.quickBtn.classList.remove("hidden");

      const extraTxt = moreCount > 0 ? ` (+${moreCount})` : "";
      document.title = `${top.st.icon} ${dict[top.st.readyKey]}${extraTxt} — ROB RUN`;
    } else if (runningList.length > 0) {
      // Show soonest-finishing station
      runningList.sort((a, b) => a.remMs - b.remMs);
      const next = runningList[0];
      const moreCount = runningList.length - 1;

      this.els.pill.classList.add("running");
      this.els.pill.classList.remove("ready");
      this.els.pillIcon.textContent = next.st.icon;
      this.els.pillLabel.textContent = next.mmss;
      this.els.pillFill.style.width = `${next.pct.toFixed(1)}%`;

      if (moreCount > 0) {
        this.els.pillExtra.textContent = `+${moreCount}`;
        this.els.pillExtra.classList.remove("hidden");
      } else {
        this.els.pillExtra.classList.add("hidden");
      }

      this.els.quickBtn.classList.add("hidden");
      if (this._isAlertTitle()) document.title = dict.pageTitle || this.baseTitle;
    } else {
      // ALL IDLE
      this.els.pill.classList.remove("running", "ready");
      this.els.pillIcon.textContent = "⏱️";
      this.els.pillLabel.textContent = dict.htHubPillIdle;
      this.els.pillExtra.classList.add("hidden");
      this.els.pillFill.style.width = "0%";
      this.els.quickBtn.classList.add("hidden");
      if (this._isAlertTitle()) document.title = dict.pageTitle || this.baseTitle;
    }
  }

  _isAlertTitle() {
    return STATIONS.some((s) => document.title.startsWith(s.icon));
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

    // Topbar 1-click quick restart button for ready station
    this.els.quickBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = this.els.quickBtn.dataset.quickSt;
      if (id) this.startOrRestart(id);
    });

    // Close popover when clicking outside or pressing Esc
    document.addEventListener("click", (e) => {
      if (this.open && !this.mount.contains(e.target)) this._setOpen(false);
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.open) this._setOpen(false);
    });

    // Per-station start/restart, stop, config toggle
    this.mount.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.startOrRestart(btn.dataset.act);
      });
    });

    this.mount.querySelectorAll("[data-stop]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.stop(btn.dataset.stop);
      });
    });

    this.mount.querySelectorAll("[data-toggle-cfg]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = el.dataset.toggleCfg;
        this.expandedId = this.expandedId === id ? null : id;
        this._syncUI();
      });
    });

    // Tier selectors (Reactor & Cargo Boxes)
    this.mount.querySelectorAll(".ht-tier-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.st;
        const ts = this.state.timers[id];
        ts.tier = btn.dataset.tier;
        ts.customMin = null;
        if (this.cardEls[id].minInput) this.cardEls[id].minInput.value = "";
        this._saveState();
        this._syncUI();
      });
    });

    // Upgrade toggles
    this.mount.querySelectorAll(".ht-upg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.st;
        const key = btn.dataset.upg;
        const ts = this.state.timers[id];
        ts.customMin = null;
        if (this.cardEls[id].minInput) this.cardEls[id].minInput.value = "";
        ts.upgrades[key] = !ts.upgrades[key];
        this._saveState();
        this._syncUI();
      });
    });

    // Custom minutes inputs
    this.mount.querySelectorAll(".ht-min-input").forEach((inp) => {
      inp.addEventListener("input", () => {
        const id = inp.dataset.minInput;
        const ts = this.state.timers[id];
        const v = Number(inp.value);
        ts.customMin = (v >= 1 && v <= 240) ? v : null;
        this._saveState();
        this._syncUI();
      });
    });

    // Custom preset chips
    this.mount.querySelectorAll(".ht-preset-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        const id = chip.dataset.st;
        const raw = chip.dataset.presetMin;
        const ts = this.state.timers[id];
        const inp = this.cardEls[id].minInput;
        if (!raw) {
          ts.customMin = null;
          if (inp) inp.value = "";
        } else {
          ts.customMin = Number(raw);
          if (inp) inp.value = raw;
        }
        this._saveState();
        this._syncUI();
      });
    });

    // Custom timer name input
    this.mount.querySelectorAll(".ht-name-input").forEach((inp) => {
      inp.addEventListener("input", () => {
        const id = inp.dataset.st;
        this.state.timers[id].customName = inp.value;
        this._saveState();
        this._syncUI();
      });
    });

    // Per-station sound selector + mini preview
    this.mount.querySelectorAll(".ht-st-sound-sel").forEach((sel) => {
      sel.addEventListener("change", () => {
        const id = sel.dataset.stSound;
        this.state.timers[id].sound = sel.value;
        this._saveState();
        this.playChime(this.getEffectiveSound(id));
      });
    });
    this.mount.querySelectorAll(".ht-mini-play").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.stPlay;
        this.playChime(this.getEffectiveSound(id));
      });
    });

    // Global sound selector + preview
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
