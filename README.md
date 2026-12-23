# Foley

Built by Amogh Sai Krishnan. [Play it](https://amogh-code.github.io/foley/), or see [all my cool projects](https://amogh-code.github.io/).

Tap the glasses for five seconds and your taps become a song. Or record about five seconds of anything (crush a bottle, tap a glass,
say a word) and Foley turns it into a 15-second piece of music. Every sound in the result comes
from your recording. No generative AI, no network, no API key, no dependencies. Hand tracking uses a small model that runs on your computer.

## Run

**Live: https://amogh-code.github.io/foley/** (Chrome on a computer works best)

Or run it locally: open `index.html` in Chrome (double-click it, or `open -a "Google Chrome" index.html`).
Tap the glasses (or press 1 to 5), press **Use your own noise** (or **R**) to record with the microphone, or **Crush a bottle** for a ready-made recording.

## How it works

| Stage | File | What it does |
|---|---|---|
| Analysis | `js/dsp.js` | Trim + normalise, spectral-flux onsets (band-weighted, refined to the transient), slicing, YIN pitch every 10 ms with stability and the stable region, centroid, flatness, attack, band energies, overlapping role scores (kick/snare/hat/bass/tonal/vocal), tempo by onset autocorrelation, key by Krumhansl profiles, "musical DNA", FNV-1a seed |
| Instruments | `js/instruments.js` | Kick = click + 19-semitone pitch-drop body + sub from a resonator tuned near 55 Hz. Snare = 4 filtered layers; clap = 4 stacked copies. Hats/shaker from the brightest slice. Bass and lead from seamless sustain loops found inside stable pitch, or PSOLA (keeps the vowel of a voice). Pads = granular clouds. Riser = reversed recording 0.5x→2x with a high-pass sweep. Noise-only recordings become pitched via a recording-excited resonator |
| Composition | `js/composer.js` | Exact 15 s grid (80/96/128/144 BPM = 5/6/8/9 bars). Style chord templates with modes, voice leading by dynamic programming, bass by root/fifth/octave/passing tables, a one-bar motif developed A, A′, B, A″, strong beats on chord tones, grooves with swing + humanisation, ghost notes, Euclidean bottle clicks, fills, vocal-chop hook, the original sound at 0 s / the drop / the end. 24 candidates scored symbolically (consonance, groove, repetition, arc, identity, mode fit); the best plays at once, the next 3 are rendered and scored as audio (spectral balance, loudness/crest, energy arc, technical) and a better one swaps in at the loop point |
| Production | `js/engine.js`, `js/master.js` | OfflineAudioContext render; buses with energy automation, ~60 ms gap before the drop, scheduled sidechain per style, algorithmic (Schroeder/Freeverb) reverb, dotted-eighth delay, glue compression; then JS mastering: adaptive corrective EQ + harmonic exciter, saturation, K-weighted loudness to the style target, 5 ms lookahead limiter at −1 dBFS, 100 ms fade |
| Air DJ | `js/tracker.js`, `js/gestures.js`, `js/music.js`, `js/live.js`, `js/cores.js`, `js/sculpture.js`, `js/visuals.js`, `js/airdj.js` | See below |
| UI | `index.html`, `style.css`, `js/app.js` | Record, solo Original / Kick / Drums / Bass / Melody / Atmosphere / Everything, Remix, style, WAV export |

## Air DJ

Press **Play it with your hands**. The camera picture is read on this computer and never leaves it.

On screen is one body, made from your recording, and your hands sculpt it. The groove wound around it is the
fifteen seconds with a lit playhead, its flutes stand at the notes of the chord, its size is the energy. Press it, pull it,
stretch it: marks stay, then heal, and the sound holds the shape you leave it in and settles over a few seconds.

| Hand | Sound |
|---|---|
| Open palm, up / down | Energy: brighter and fuller, or muffled |
| Open palm, left / right | Low-pass one way, high-pass the other |
| Pinch and move | A held note from your recording, always in the current chord, then an arpeggio |
| Fist | The last beat repeats, faster and faster, then freezes. Opening lands back in time |
| Point | Plucked notes along the fingertip |
| Fast swipe | Right: echo. Left: reverse. Up: riser. Down: impact |
| Two palms apart / together | Wider or narrower |
| Palms together, then thrown apart | Charge, silence, and the song's own drop |
| Both fists held | Tape-stop pause. Open a hand to resume |
| Play a phrase, then pause | It appears as a ring. Pinch the ring and it keeps looping (three slots). Pinch a slot to mute or unmute, hold it to overdub, drag up for louder, drag down and hold to remove |

Without a camera the mouse is a hand: move, press to pinch, **F** fist, **Shift** point, **D** drop, **Space** pause, **Esc** leave.

- `tracker.js`: MediaPipe HandLandmarker, embedded, in a worker. If the machine only emulates a GPU it uses the CPU build.
- `sculpture.js`: the body. A spring lattice that hands deform, drawn with WebGL, and the smoothing that carries hands between camera frames.
- `gestures.js`: landmarks to gestures. Pure functions, no audio.
- `music.js`: gestures to notes. Clock, harmony, phrase loops, at most 8 attacks a second.
- `live.js`, `cores.js`: the deck, stems, repeat/freeze, tape-stop and true-peak limiter (AudioWorklets loaded from data: URLs, which work on file://).

Differences from the spec: some gesture thresholds were loosened after testing on photos of real hands; texture (audio) loops are not built, only note loops.

## Tests

```
node test/dsp.test.js        # DSP + theory + mastering with synthetic signals
node test/robust.test.js     # voice-like, noise-only, single clap, hum, too-short inputs
node test/browser.test.js    # full pipeline in headless Chrome (needs playwright)
node test/gestures.test.js   # gestures on synthetic hands, slow cameras, garbage input
node test/sculpture.test.js  # the clay, and how smooth hands are
node test/cores.test.js      # repeat/freeze, tape-stop, limiter
node test/music.test.js      # every note legal over two simulated hours
node test/audio.test.js      # whole performances rendered and measured, four styles
node test/glasses.test.js    # taps become a song, and the orange dot rings the glasses
node test/camera.test.js video.y4m   # dist/foley.html with a video as the camera
node test/mouse.test.js mic.wav      # dist/foley.html with a WAV as the microphone, mouse only
node build.js                # bundle into dist/foley.html and docs/play.html (GitHub Pages)
```

## Deferred (from the spec)

Phase vocoder, cepstral formant preservation, texture loops.

## Third party

Hand tracking is MediaPipe (Apache-2.0), see `vendor/mediapipe/LICENSE`.

## The start page

`index.html` is the start page: what this is, how to use it, then Start. The project itself is `play.html` beside it. The start page is written by [`start/make.mjs`](https://github.com/amogh-code/amogh-code.github.io/tree/main/start) in the home page repo, so change it there. Links with a `?` or `#` skip straight to `play.html`.
