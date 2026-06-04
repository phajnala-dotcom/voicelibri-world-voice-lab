import './styles.css';
import { decodeFile, encodeWav, makeObjectUrl, measureBufferRms, processVoice, processVoiceSamples } from './audio';
import { createExportArtifacts, downloadBlob, shareZip } from './exportBundle';
import {
  DEFAULT_SETTINGS,
  SLIDERS,
  buildChangedSettings,
  type ExportArtifacts,
  type ProcessingPassInfo,
  type SourceInfo,
  type VoiceSettings,
} from './types';

interface AppState {
  file: File | null;
  sourceInfo: SourceInfo | null;
  originalBuffer: AudioBuffer | null;
  originalRms: number | null;
  processedSamples: Float32Array | null;
  processedSampleRate: number | null;
  processedWarnings: string[];
  artifacts: ExportArtifacts | null;
  originalUrl: string | null;
  processedUrl: string | null;
  settings: VoiceSettings;
  cumulativeProcessing: boolean;
  processingPasses: number;
  processingHistory: ProcessingPassInfo[];
  status: string;
  busy: boolean;
}

const state: AppState = {
  file: null,
  sourceInfo: null,
  originalBuffer: null,
  originalRms: null,
  processedSamples: null,
  processedSampleRate: null,
  processedWarnings: [],
  artifacts: null,
  originalUrl: null,
  processedUrl: null,
  settings: { ...DEFAULT_SETTINGS },
  cumulativeProcessing: false,
  processingPasses: 0,
  processingHistory: [],
  status: 'Ready',
  busy: false,
};

const appRoot = document.querySelector<HTMLDivElement>('#app');

if (!appRoot) {
  throw new Error('Missing app root');
}

const app = appRoot;

render();
registerServiceWorker();

function render(): void {
  app.innerHTML = `
    <main class="shell">
      <section class="masthead">
        <div>
          <p class="eyebrow">VoiceLibri server lab</p>
          <h1>Rubber Band Lab</h1>
        </div>
        <span class="status ${state.busy ? 'status-busy' : ''}">${state.status}</span>
      </section>

      <section class="workspace">
        <div class="upload-panel">
          <label class="file-drop" for="audio-file">
            <input id="audio-file" type="file" accept="audio/wav,audio/x-wav,audio/mpeg,audio/mp3,audio/mp4,audio/aac,audio/ogg,.wav,.mp3,.m4a,.aac,.ogg" />
            <span class="file-main">${state.sourceInfo ? escapeHtml(state.sourceInfo.name) : 'Choose audio'}</span>
            <span class="file-sub">${state.sourceInfo ? formatSource(state.sourceInfo) : 'WAV, MP3, AAC/M4A, OGG'}</span>
          </label>
        </div>

        <div class="players">
          ${playerMarkup('Original', state.originalUrl, 'original-wave')}
          ${playerMarkup('Processed', state.processedUrl, 'processed-wave')}
        </div>
      </section>

      <section class="mode-panel" aria-label="Processing mode">
        <label class="toggle-row" for="cumulative-processing">
          <span class="toggle-copy">
            <span>Cumulative</span>
            <span class="toggle-sub">${nextInputLabel()}</span>
          </span>
          <input id="cumulative-processing" type="checkbox" role="switch" ${state.cumulativeProcessing ? 'checked' : ''} ${state.busy ? 'disabled' : ''} />
          <span class="switch-visual" aria-hidden="true"></span>
        </label>
      </section>

      <section class="controls" aria-label="FFmpeg and Rubber Band controls">
        <p class="engine-note">Pitch and tempo run through server-side FFmpeg + Rubber Band with <code>formant=preserved</code> and <code>pitchq=quality</code>. Separate formant scaling stays available.</p>
        ${SLIDERS.map((slider) => sliderMarkup(slider.key)).join('')}
      </section>

      <section class="actions" aria-label="Process and export">
        <button id="process" class="primary" type="button" ${!state.originalBuffer || state.busy ? 'disabled' : ''}>Process Preview</button>
        <button id="share" type="button" ${!state.artifacts || state.busy ? 'disabled' : ''}>Share Files</button>
        <button id="download-zip" type="button" ${!state.artifacts || state.busy ? 'disabled' : ''}>Download ZIP</button>
        <button id="download-wav" type="button" ${!state.artifacts || state.busy ? 'disabled' : ''}>WAV</button>
        <button id="download-txt" type="button" ${!state.artifacts || state.busy ? 'disabled' : ''}>TXT</button>
        <button id="download-json" type="button" ${!state.artifacts || state.busy ? 'disabled' : ''}>JSON</button>
        <button id="reset" class="ghost" type="button" ${state.busy ? 'disabled' : ''}>Reset</button>
      </section>
    </main>
  `;

  bindEvents();
  drawWaveforms();
}

function bindEvents(): void {
  document.querySelector<HTMLInputElement>('#audio-file')?.addEventListener('change', handleFileChange);
  document.querySelector<HTMLInputElement>('#cumulative-processing')?.addEventListener('change', handleCumulativeToggle);
  document.querySelector<HTMLButtonElement>('#process')?.addEventListener('click', processCurrentFile);
  document.querySelector<HTMLButtonElement>('#share')?.addEventListener('click', shareCurrentBundle);
  document.querySelector<HTMLButtonElement>('#download-zip')?.addEventListener('click', () => {
    if (state.artifacts) downloadBlob(state.artifacts.zipBlob, state.artifacts.zipName);
  });
  document.querySelector<HTMLButtonElement>('#download-wav')?.addEventListener('click', () => {
    if (state.artifacts) downloadBlob(state.artifacts.wavBlob, state.artifacts.wavName);
  });
  document.querySelector<HTMLButtonElement>('#download-txt')?.addEventListener('click', () => {
    if (state.artifacts) downloadBlob(state.artifacts.txtBlob, state.artifacts.txtName);
  });
  document.querySelector<HTMLButtonElement>('#download-json')?.addEventListener('click', () => {
    if (state.artifacts) downloadBlob(state.artifacts.jsonBlob, state.artifacts.jsonName);
  });
  document.querySelector<HTMLButtonElement>('#reset')?.addEventListener('click', resetSettings);

  for (const slider of SLIDERS) {
    const input = document.querySelector<HTMLInputElement>(`#${slider.key}`);
    input?.addEventListener('input', () => {
      const value = Number(input.value);
      state.settings = { ...state.settings, [slider.key]: value };
      state.artifacts = null;
      updateSliderValue(slider.key, value);
    });
  }
}

function handleCumulativeToggle(event: Event): void {
  const input = event.target as HTMLInputElement;
  state.cumulativeProcessing = input.checked;
  state.artifacts = null;
  render();
}

async function handleFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];

  if (!file) {
    return;
  }

  setBusy(true, 'Decoding');

  try {
    revokeUrls();
    const buffer = await decodeFile(file);
    const originalBlob = encodeWav(buffer.getChannelData(0), buffer.sampleRate);
    state.file = file;
    state.originalBuffer = buffer;
    state.originalRms = measureBufferRms(buffer);
    state.sourceInfo = {
      name: file.name,
      type: file.type,
      size: file.size,
      durationSec: buffer.duration,
      sampleRate: buffer.sampleRate,
      channelCount: buffer.numberOfChannels,
    };
    state.originalUrl = makeObjectUrl(originalBlob);
    state.processedUrl = null;
    state.processedSamples = null;
    state.processedSampleRate = null;
    state.processedWarnings = [];
    state.processingPasses = 0;
    state.processingHistory = [];
    state.artifacts = null;
    setBusy(false, 'Loaded');
  } catch (error) {
    resetAudioState();
    setBusy(false, `Decode failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function processCurrentFile(): Promise<void> {
  if (!state.originalBuffer || !state.sourceInfo) {
    return;
  }

  setBusy(true, 'Processing');

  try {
    const processedInput = state.processedSamples;
    const processedInputSampleRate = state.processedSampleRate;
    const useProcessedInput =
      state.cumulativeProcessing && processedInput !== null && processedInputSampleRate !== null;
    const processed = useProcessedInput
      ? await processVoiceSamples(processedInput, processedInputSampleRate, state.settings, state.originalRms ?? undefined)
      : await processVoice(state.originalBuffer, state.settings, state.originalRms ?? undefined);
    const passCount = useProcessedInput ? state.processingPasses + 1 : 1;
    const wavBlob = encodeWav(processed.samples, processed.sampleRate);
    if (state.processedUrl) URL.revokeObjectURL(state.processedUrl);
    state.processedSamples = processed.samples;
    state.processedSampleRate = processed.sampleRate;
    state.processedWarnings = processed.warnings;
    state.processedUrl = makeObjectUrl(wavBlob);
    state.processingPasses = passCount;
    const passInfo: ProcessingPassInfo = {
      cumulativeEnabled: state.cumulativeProcessing,
      input: useProcessedInput ? 'processed' : 'original',
      passCount,
      changedSettings: buildChangedSettings(state.settings),
      loudness: processed.loudness,
    };
    state.processingHistory = useProcessedInput ? [...state.processingHistory, passInfo] : [passInfo];
    state.artifacts = await createExportArtifacts({
      samples: processed.samples,
      sampleRate: processed.sampleRate,
      source: state.sourceInfo,
      processing: {
        cumulativeEnabled: state.cumulativeProcessing,
        input: useProcessedInput ? 'processed' : 'original',
        passCount,
        changedSettings: passInfo.changedSettings,
        history: state.processingHistory,
        loudness: processed.loudness,
      },
      warnings: processed.warnings,
    });
    setBusy(false, processed.warnings.length > 0 ? 'Processed with warning' : 'Processed');
  } catch (error) {
    setBusy(false, `Process failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function shareCurrentBundle(): Promise<void> {
  if (!state.artifacts) {
    return;
  }

  setBusy(true, 'Opening share');

  try {
    const shared = await shareZip(state.artifacts);
    setBusy(false, shared ? 'Share opened' : 'Share unavailable');
    if (!shared) {
      downloadBlob(state.artifacts.zipBlob, state.artifacts.zipName);
    }
  } catch (error) {
    setBusy(false, `Share canceled`);
    console.info(error);
  }
}

function resetSettings(): void {
  resetAudioState();
  state.settings = { ...DEFAULT_SETTINGS };
  state.cumulativeProcessing = false;
  state.status = 'Ready';
  state.busy = false;
  render();
}

function setBusy(busy: boolean, status: string): void {
  state.busy = busy;
  state.status = status;
  render();
}

function resetAudioState(): void {
  revokeUrls();
  state.file = null;
  state.sourceInfo = null;
  state.originalBuffer = null;
  state.originalRms = null;
  state.processedSamples = null;
  state.processedSampleRate = null;
  state.processedWarnings = [];
  state.processingPasses = 0;
  state.processingHistory = [];
  state.artifacts = null;
}

function nextInputLabel(): string {
  if (!state.originalBuffer) {
    return 'Next input: none';
  }

  if (state.cumulativeProcessing && state.processedSamples) {
    return `Next input: processed pass ${state.processingPasses}`;
  }

  return 'Next input: original';
}

function revokeUrls(): void {
  if (state.originalUrl) URL.revokeObjectURL(state.originalUrl);
  if (state.processedUrl) URL.revokeObjectURL(state.processedUrl);
  state.originalUrl = null;
  state.processedUrl = null;
}

function sliderMarkup(key: keyof VoiceSettings): string {
  const slider = SLIDERS.find((item) => item.key === key);

  if (!slider) {
    return '';
  }

  const value = state.settings[key];

  return `
    <label class="slider-row" for="${slider.key}">
      <span class="slider-meta">
        <span>${slider.label}</span>
        <output id="${slider.key}-value">${slider.format(value)}</output>
      </span>
      <input id="${slider.key}" type="range" min="${slider.min}" max="${slider.max}" step="${slider.step}" value="${value}" />
    </label>
  `;
}

function updateSliderValue(key: keyof VoiceSettings, value: number): void {
  const slider = SLIDERS.find((item) => item.key === key);
  const output = document.querySelector<HTMLOutputElement>(`#${key}-value`);

  if (slider && output) {
    output.value = slider.format(value);
    output.textContent = slider.format(value);
  }
}

function playerMarkup(label: string, url: string | null, canvasId: string): string {
  return `
    <article class="player-panel">
      <div class="panel-title">
        <span>${label}</span>
      </div>
      <canvas id="${canvasId}" width="640" height="120" aria-hidden="true"></canvas>
      <audio controls ${url ? `src="${url}"` : ''}></audio>
    </article>
  `;
}

function drawWaveforms(): void {
  drawWaveform('original-wave', state.originalBuffer ? state.originalBuffer.getChannelData(0) : null, '#49c6a7');
  drawWaveform('processed-wave', state.processedSamples, '#f2b84b');
}

function drawWaveform(canvasId: string, samples: Float32Array | null, color: string): void {
  const canvas = document.querySelector<HTMLCanvasElement>(`#${canvasId}`);
  const context = canvas?.getContext('2d');

  if (!canvas || !context) {
    return;
  }

  const { width, height } = canvas;
  context.clearRect(0, 0, width, height);
  context.fillStyle = '#15232c';
  context.fillRect(0, 0, width, height);
  context.strokeStyle = 'rgba(244, 241, 222, 0.12)';
  context.beginPath();
  context.moveTo(0, height / 2);
  context.lineTo(width, height / 2);
  context.stroke();

  if (!samples) {
    context.fillStyle = 'rgba(244, 241, 222, 0.42)';
    context.font = '16px system-ui';
    context.fillText('No audio', 22, height / 2 + 6);
    return;
  }

  context.strokeStyle = color;
  context.lineWidth = 2;
  context.beginPath();

  for (let x = 0; x < width; x += 1) {
    const start = Math.floor((x / width) * samples.length);
    const end = Math.max(start + 1, Math.floor(((x + 1) / width) * samples.length));
    let peak = 0;

    for (let index = start; index < end; index += 1) {
      peak = Math.max(peak, Math.abs(samples[index] ?? 0));
    }

    const yTop = height / 2 - peak * height * 0.44;
    const yBottom = height / 2 + peak * height * 0.44;
    context.moveTo(x, yTop);
    context.lineTo(x, yBottom);
  }

  context.stroke();
}

function formatSource(source: SourceInfo): string {
  return `${source.durationSec.toFixed(1)}s · ${source.sampleRate} Hz · ${source.channelCount} ch`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '\'':
        return '&#39;';
      case '"':
        return '&quot;';
      default:
        return character;
    }
  });
}

function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) {
    return;
  }

  window.addEventListener('load', () => {
    const serviceWorkerUrl = new URL(`${import.meta.env.BASE_URL}sw.js`, window.location.origin);
    navigator.serviceWorker
      .register(serviceWorkerUrl.pathname, { scope: import.meta.env.BASE_URL })
      .catch((error: unknown) => {
        console.info('Service worker registration failed', error);
      });
  });
}
