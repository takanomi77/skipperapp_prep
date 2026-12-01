/* SKIPPER app sounds.
 *
 * The main app loads this file on the first tap (see sndLoad() in
 * SKIPPER_Academic_Fixed_Admin.html) and expects four functions:
 *   setSoundEnabled(on) · setSoundVolume(0..1) · playSound(name) · stopSound(name)
 *
 * It is written with the Web Audio API only — no audio files, no network
 * requests — so it works offline, on Android browsers, and cannot 404 for
 * individual sounds. Everything is guarded: if the browser blocks audio the
 * app keeps working silently.
 */
(function () {
  "use strict";

  var ctx = null;
  var enabled = true;
  var volume = 0.8;
  var voices = {};

  function audio() {
    if (ctx) return ctx;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    } catch (e) {
      ctx = null;
    }
    return ctx;
  }

  function resume() {
    try {
      if (ctx && ctx.state === "suspended" && ctx.resume) ctx.resume();
    } catch (e) {}
  }

  /* name -> [frequency, duration, waveform, glide-to] */
  var SOUNDS = {
    tick: [880, 0.045, "sine", 1180],
    tap: [660, 0.06, "sine", 880],
    page: [520, 0.13, "triangle", 700],
    whoosh: [300, 0.2, "sawtooth", 900],
    pop: [720, 0.09, "sine", 1080],
    success: [660, 0.26, "sine", 1320],
    error: [300, 0.22, "square", 180],
    notify: [980, 0.18, "sine", 1240]
  };

  function tone(spec) {
    var c = audio();
    if (!c) return;
    resume();
    var freq = spec[0], dur = spec[1], wave = spec[2], to = spec[3];
    try {
      var now = c.currentTime;
      var osc = c.createOscillator();
      var gain = c.createGain();
      osc.type = wave || "sine";
      osc.frequency.setValueAtTime(freq, now);
      if (to) osc.frequency.exponentialRampToValueAtTime(to, now + dur);
      var peak = Math.max(0.0001, 0.16 * volume);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peak, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + dur + 0.03);
      voices[spec.name] = osc;
      osc.onended = function () {
        try {
          gain.disconnect();
        } catch (e) {}
        if (voices[spec.name] === osc) delete voices[spec.name];
      };
    } catch (e) {}
  }

  function playSound(name) {
    if (!enabled || volume <= 0) return;
    var spec = SOUNDS[name] || SOUNDS.tick;
    var copy = spec.slice();
    copy.name = name;
    tone(copy);
  }

  function stopSound(name) {
    try {
      var v = voices[name];
      if (v && v.stop) v.stop();
      delete voices[name];
    } catch (e) {}
  }

  function setSoundEnabled(on) {
    enabled = !!on;
    if (!enabled) stopAll();
  }

  function setSoundVolume(v) {
    var n = Number(v);
    volume = isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.8;
  }

  function stopAll() {
    Object.keys(voices).forEach(function (k) {
      try {
        voices[k].stop();
      } catch (e) {}
      delete voices[k];
    });
  }

  window.SKIPPER_SOUNDS = {
    setSoundEnabled: setSoundEnabled,
    setSoundVolume: setSoundVolume,
    playSound: playSound,
    stopSound: stopSound
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = window.SKIPPER_SOUNDS;
  }
})();
