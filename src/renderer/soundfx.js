/* The video player's sound, done the way dedicated players do it instead of leaving it to the browser:
   our own multichannel downmix (dialogue kept up front), a presence lift for voices, loudness levelling so quiet
   talk and loud action sit closer together, volume past 100 %, and a limiter so nothing ever clips.
   If anything here fails, the video simply keeps the browser's normal sound. */
const SoundFX = (() => {
  const MODES = {
    natural: { label: 'Natural', hint: 'as mixed', center: 1, surround: 0.7, lfe: 0.3, voice: 0, eq: 0, comp: null, makeup: 1.4 },
    clear: { label: 'Clear voice', hint: 'louder speech, levelled', center: 1.7, surround: 0.6, lfe: 0.25, voice: 0.35, eq: 3, comp: { threshold: -30, knee: 12, ratio: 3.5, attack: 0.006, release: 0.25 }, makeup: 2.4 },
    night: { label: 'Night', hint: 'quiet explosions, clear talk', center: 1.9, surround: 0.45, lfe: 0.08, voice: 0.5, eq: 4, comp: { threshold: -40, knee: 10, ratio: 8, attack: 0.003, release: 0.3 }, makeup: 3.6 },
  };
  let ctx = null, ready = null, nodes = null, el = null, src = null;
  let mode = (() => { try { return localStorage.getItem('st-soundmode') || 'clear'; } catch { return 'clear'; } })();
  let boost = 1;

  function setup() {
    if (ready) return ready;
    ready = (async () => {
      ctx = new AudioContext({ latencyHint: 'playback' });
      await ctx.audioWorklet.addModule('downmix-worklet.js');
      const dm = new AudioWorkletNode(ctx, 'st-downmix', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 8, channelCountMode: 'max', channelInterpretation: 'discrete' });
      const eq = ctx.createBiquadFilter(); eq.type = 'peaking'; eq.frequency.value = 2800; eq.Q.value = 0.9;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 20; // drop inaudible rumble that eats headroom
      const comp = ctx.createDynamicsCompressor();
      const makeup = ctx.createGain(), vol = ctx.createGain();
      const lim = new AudioWorkletNode(ctx, 'st-limiter', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
      dm.connect(hp).connect(eq).connect(comp).connect(makeup).connect(vol).connect(lim).connect(ctx.destination);
      nodes = { dm, eq, comp, makeup, vol, lim };
      apply();
      return true;
    })().catch(e => { console.warn('SoundFX off:', e); ready = Promise.resolve(false); return false; });
    return ready;
  }
  function apply() {
    if (!nodes) return;
    const m = MODES[mode] || MODES.clear, t = ctx.currentTime, P = nodes.dm.parameters;
    P.get('center').setTargetAtTime(m.center, t, 0.05); P.get('surround').setTargetAtTime(m.surround, t, 0.05);
    P.get('lfe').setTargetAtTime(m.lfe, t, 0.05); P.get('voice').setTargetAtTime(m.voice, t, 0.05);
    nodes.eq.gain.setTargetAtTime(m.eq, t, 0.05);
    const c = m.comp || { threshold: 0, knee: 0, ratio: 1, attack: 0.003, release: 0.25 };
    for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) nodes.comp[k].setTargetAtTime(c[k], t, 0.05);
    nodes.makeup.gain.setTargetAtTime(m.makeup, t, 0.05);
    nodes.vol.gain.setTargetAtTime(boost, t, 0.05);
  }
  // Take over a video element's sound (needs crossOrigin="anonymous" on it, set before its src)
  async function attach(video) {
    if (!await setup()) return false;
    if (el === video) return true;
    try { src?.disconnect(); } catch { /* old element gone */ }
    el = video;
    try { src = ctx.createMediaElementSource(video); src.connect(nodes.dm); } catch (e) { console.warn('SoundFX attach:', e); src = null; return false; }
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    return true;
  }
  function detach() { try { src?.disconnect(); } catch { /* ignore */ } src = null; el = null; }
  function setMode(k) { if (!MODES[k]) return; mode = k; try { localStorage.setItem('st-soundmode', k); } catch { /* ignore */ } apply(); }
  function setBoost(g) { boost = Math.max(1, Math.min(2.5, g)); apply(); }
  // an analyser on the final output (level meters, tests)
  function tap() { if (!nodes) return null; const a = ctx.createAnalyser(); a.fftSize = 2048; nodes.lim.connect(a); return a; }
  return { tap, attach, detach, setMode, setBoost, get mode() { return mode; }, MODES, get active() { return !!src; }, resume: () => ctx?.resume() };
})();
window.SoundFX = SoundFX;
