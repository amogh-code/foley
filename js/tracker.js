// Hand tracking: MediaPipe HandLandmarker, embedded and offline. Runs in a worker so inference never holds up the
// drawing or the music; falls back to the page if a worker cannot start. Frames are read, turned into 21 points
// and dropped. One job in flight at a time: a late frame is skipped, never queued.
(function (root) {
  'use strict';
  const FS = (root.FS = root.FS || {});
  const OPTS = { runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 };
  const pack = (r) => r.landmarks.map((l, i) => ({ landmarks: l, world: r.worldLandmarks && r.worldLandmarks[i], handed: r.handedness && r.handedness[i] && r.handedness[i][0] ? r.handedness[i][0].categoryName : '' }));

  const workerMain = function (OPTS, pack) {
    let lm = null;
    self.onmessage = async (e) => {
      const d = e.data;
      if (d.init) {
        try {
          importScripts(URL.createObjectURL(new Blob([d.vision], { type: 'text/javascript' })));
          const V = self.Vision, set = { wasmLoaderPath: URL.createObjectURL(new Blob([d.js], { type: 'text/javascript' })), wasmBinaryPath: URL.createObjectURL(new Blob([d.wasm], { type: 'application/wasm' })) };
          let delegate = 'GPU'; const blank = new OffscreenCanvas(64, 64); blank.getContext('2d').fillRect(0, 0, 64, 64);
          const make = async (g) => { const m = await V.HandLandmarker.createFromOptions(set, Object.assign({ baseOptions: { modelAssetBuffer: d.model.slice(0), delegate: g } }, OPTS)); m.detectForVideo(blank, 1); return m; };
          let n = 1; const time = (m) => { let best = 1e9; for (let i = 0; i < 4; i++) { const a = performance.now(); m.detectForVideo(blank, ++n); best = Math.min(best, performance.now() - a); } return best; };
          try { lm = await make('GPU'); } catch (_) { delegate = 'CPU'; lm = await make('CPU'); }
          // A machine without a real GPU emulates one, slowly. Then the CPU build is the better tracker.
          if (delegate === 'GPU') { const g = time(lm); if (g > 40) try { n = 1; const c = await make('CPU'); if (time(c) < g) { lm.close(); lm = c; delegate = 'CPU'; } else c.close(); } catch (_) { /* keep the GPU one */ } }
          self.postMessage({ ready: true, delegate });
        } catch (err) { self.postMessage({ fail: String((err && err.message) || err) }); }
        return;
      }
      let hands = null, error; const t0 = performance.now();
      try { hands = pack(lm.detectForVideo(d.bmp, d.t)); } catch (err) { error = String((err && err.message) || err); }
      d.bmp.close(); self.postMessage({ hands, t: d.t, ms: performance.now() - t0, error });
    };
  };

  function loadScript(path) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = path; s.onload = res; s.onerror = () => rej(new Error('could not load ' + path)); document.head.appendChild(s); }); }
  async function gunzip(b64) { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); }

  class Tracker {
    constructor() { this.busy = false; this.mode = null; this.ms = 0; this.lastT = 0; this.onHands = null; this.sentAt = 0; }
    load() { return this.loading || (this.loading = this._load().catch((e) => { this.loading = null; throw e; })); }
    async _load() {
      const inline = document.getElementById('mp-vision'), assets = document.getElementById('mp-assets');
      if (!root.FOLEY_MP) { if (assets) { const u = URL.createObjectURL(new Blob([assets.textContent], { type: 'text/javascript' })); await loadScript(u); URL.revokeObjectURL(u); assets.remove(); } else await loadScript('vendor/mediapipe/mp-assets.js'); }
      const M = root.FOLEY_MP, [js, wasm, model] = await Promise.all([gunzip(M.wasmJs), gunzip(M.wasm), gunzip(M.model)]); root.FOLEY_MP = null;
      if (inline && typeof OffscreenCanvas !== 'undefined') try { await this.startWorker({ init: true, vision: inline.textContent, js, wasm, model }); this.mode = 'worker'; return; } catch (e) { this.workerError = String((e && e.message) || e); if (this.w) this.w.terminate(); this.w = null; }
      if (!root.Vision) await loadScript(inline ? URL.createObjectURL(new Blob([inline.textContent], { type: 'text/javascript' })) : 'vendor/mediapipe/vision_bundle.js');
      const set = { wasmLoaderPath: URL.createObjectURL(new Blob([js], { type: 'text/javascript' })), wasmBinaryPath: URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })) };
      const make = (delegate) => root.Vision.HandLandmarker.createFromOptions(set, Object.assign({ baseOptions: { modelAssetBuffer: model.slice(0), delegate } }, OPTS));
      try { this.lm = await make('GPU'); this.delegate = 'GPU'; } catch (_) { this.lm = await make('CPU'); this.delegate = 'CPU'; }
      this.mode = 'page';
    }
    startWorker(msg) {
      return new Promise((res, rej) => {
        const w = (this.w = new Worker(URL.createObjectURL(new Blob([`(${workerMain})(${JSON.stringify(OPTS)},${pack})`], { type: 'text/javascript' })))), to = setTimeout(() => rej(new Error('worker timed out')), 20000);
        w.onerror = (e) => { clearTimeout(to); rej(new Error(e.message || 'worker failed')); };
        w.onmessage = (e) => { const d = e.data; if (d.ready) { clearTimeout(to); this.delegate = d.delegate; res(); } else if (d.fail) { clearTimeout(to); rej(new Error(d.fail)); } else { this.busy = false; this.ms += 0.1 * (d.ms - this.ms); if (d.error) this.error = d.error; else if (this.onHands) this.onHands(d.hands, d.t); } };
        w.postMessage(msg); // copied, not moved: the page fallback may still need it
      });
    }
    // Offer the newest camera frame.
    async offer(video) {
      if (!this.mode || (this.busy && performance.now() - this.sentAt < 2000) || video.readyState < 2) return;
      this.busy = true; this.sentAt = performance.now(); const t = (this.lastT = Math.max(this.lastT + 1, Math.round(this.sentAt)));
      if (this.mode === 'worker') { try { const bmp = await createImageBitmap(video, { resizeWidth: Math.min(640, video.videoWidth), resizeHeight: Math.round((Math.min(640, video.videoWidth) * video.videoHeight) / video.videoWidth) }); this.w.postMessage({ bmp, t }, [bmp]); } catch (e) { this.busy = false; this.error = String(e.message || e); } }
      else { try { const r = pack(this.lm.detectForVideo(video, t)); this.ms += 0.1 * (performance.now() - this.sentAt - this.ms); if (this.onHands) this.onHands(r, t); } catch (e) { this.error = String(e.message || e); } this.busy = false; }
    }
  }
  FS.airdj = Object.assign(FS.airdj || {}, { Tracker });
})(typeof globalThis !== 'undefined' ? globalThis : this);
