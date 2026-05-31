# VoiceLibri WORLD Voice Lab

Mobile-first GitHub Pages PWA for experimenting with lightweight voice-filter presets for VoiceLibri character voices.

The app runs fully in the browser. It accepts audio files, renders an offline processed preview, plays original and processed audio, and exports:

- processed WAV
- readable TXT settings log
- JSON settings manifest
- ZIP bundle fallback

The Cumulative switch keeps the original audio in place while using the previous processed preview as the next processing input. Processed output is RMS-matched back to the original audio after each pass so repeated cumulative changes do not keep increasing loudness. TXT and JSON logs list only sliders changed away from defaults, and cumulative exports include a pass-by-pass history. Reset clears both players, generated exports, cumulative mode, and all slider values.

## Current Engine

This first browser build uses a local TypeScript processing layer with speech-oriented PSOLA pitch shifting from `time-stretch`, spectral color filters, and a deterministic aperiodicity/texture stage. PyWORLD itself is Python/Cython and cannot run directly on GitHub Pages. The code keeps the processing boundary isolated so a compiled WORLD/WASM engine can replace the browser DSP engine later.

## Local Commands

```bash
npm install
npm run dev
npm run build
```

## iPhone Export

Safari does not support `showDirectoryPicker()`, so a web app cannot permanently pin a user-visible Files folder. Use `Share Files` and choose a folder such as `VoiceLibri WORLD Lab` in the iOS Files sheet. The app shares WAV, TXT, and JSON as separate files first; ZIP remains available as a fallback.
