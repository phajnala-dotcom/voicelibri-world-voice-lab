# VoiceLibri Rubber Band Lab

Mobile-first static PWA for experimenting with Rubber Band voice transformation presets for VoiceLibri character voices.

The app runs fully in the browser. It accepts audio files, renders an offline processed preview, plays original and processed audio, and exports:

- processed WAV
- readable TXT settings log
- JSON settings manifest
- ZIP bundle fallback

The Cumulative switch keeps the original audio in place while using the previous processed preview as the next processing input. Processed output is RMS-matched back to the original audio after each pass so repeated cumulative changes do not keep increasing loudness. TXT and JSON logs list only sliders changed away from defaults, and cumulative exports include a pass-by-pass history. Reset clears both players, generated exports, cumulative mode, and all slider values.

## Current Engine

This build uses the Rubber Band library compiled to WebAssembly so pitch, formant, and tempo processing run directly in the browser from any static host. The UI now keeps only the controls that map directly to the Rubber Band engine.

## Deployment

The simplest deployment target is Vercel:

1. Import the repository into Vercel.
2. Use `main` as the production branch.
3. Keep the root directory empty.
4. Use:
   - Install Command: `npm ci`
   - Build Command: `npm run build`
   - Output Directory: `dist`
5. Deploy with the default root path.

The app now defaults to `/` and is host-agnostic. No extra Vercel environment variables are required for the standard deployment. If you ever need a subpath deployment again, set `VITE_PUBLIC_BASE_PATH=/your-subpath/` for the build.

`vercel.json` also keeps `sw.js` and the web manifest revalidating cleanly while allowing the hashed WASM asset to stay cached aggressively.

## Local Commands

```bash
npm install
npm run dev
npm run build
```

## iPhone Export

Safari does not support `showDirectoryPicker()`, so a web app cannot permanently pin a user-visible Files folder. Use `Share Files` and choose a folder such as `VoiceLibri Rubber Band Lab` in the iOS Files sheet. The app shares WAV, TXT, and JSON as separate files first; ZIP remains available as a fallback.
