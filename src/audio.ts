import { RubberBandInterface, RubberBandOption } from 'rubberband-wasm';
import rubberBandWasmUrl from 'rubberband-wasm/dist/rubberband.wasm?url';
import type { LoudnessInfo, ProcessedAudio, VoiceSettings } from './types';

const PEAK_CEILING = 0.98;
const MIN_RMS = 0.000001;
const DEFAULT_CHUNK_SIZE = 4096;
const WAV_HEADER_BYTES = 44;
const WAV_BYTES_PER_SAMPLE = 2;
const MAX_SERVER_RENDER_BODY_BYTES = 3_500_000;
const RUBBERBAND_BASE_OPTIONS =
  RubberBandOption.RubberBandOptionProcessOffline |
  RubberBandOption.RubberBandOptionStretchPrecise |
  RubberBandOption.RubberBandOptionPitchHighQuality |
  RubberBandOption.RubberBandOptionWindowShort |
  RubberBandOption.RubberBandOptionEngineFiner;

let rubberBandApiPromise: Promise<RubberBandInterface> | null = null;

export async function decodeFile(file: File): Promise<AudioBuffer> {
  const context = new AudioContext();
  const arrayBuffer = await file.arrayBuffer();

  try {
    return await context.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    await context.close().catch(() => undefined);
  }
}

export async function processVoice(
  buffer: AudioBuffer,
  settings: VoiceSettings,
  targetRms?: number,
): Promise<ProcessedAudio> {
  const source = mixToMono(buffer);
  return processVoiceSamples(source, buffer.sampleRate, settings, targetRms ?? measureRms(source));
}

export async function processVoiceSamples(
  inputSamples: Float32Array,
  sampleRate: number,
  settings: VoiceSettings,
  targetRms = measureRms(inputSamples),
): Promise<ProcessedAudio> {
  const warnings: string[] = [];
  const source: Float32Array<ArrayBufferLike> = new Float32Array(inputSamples);
  let transformed: Float32Array<ArrayBufferLike> = source;
  let usedBrowserRender = false;

  if (requiresServerRender(settings)) {
    if (shouldPreferBrowserRender(transformed.length)) {
      transformed = await renderRubberBand(transformed, sampleRate, settings);
      usedBrowserRender = true;
    } else {
      try {
        transformed = await renderServerRubberBand(transformed, sampleRate, settings);
      } catch (error) {
        if (!isPayloadTooLargeError(error)) {
          throw error;
        }

        transformed = await renderRubberBand(transformed, sampleRate, settings);
        usedBrowserRender = true;
      }
    }
  }

  if (!usedBrowserRender && requiresSeparateFormantScale(settings)) {
    transformed = await renderRubberBand(transformed, sampleRate, {
      pitchSemitones: 0,
      formantScale: settings.formantScale,
      tempoPercent: 100,
    });
    warnings.push(
      'Separate formant scaling is applied in-browser because ffmpeg Rubber Band exposes preserved formants but not an independent formant-scale control.',
    );
  }

  const normalized = matchRmsToTarget(transformed, targetRms);

  if (targetRms > MIN_RMS && Math.abs(normalized.loudness.outputRms / targetRms - 1) > 0.05) {
    warnings.push('Loudness match was reduced to avoid clipping.');
  }

  return {
    samples: normalized.samples,
    sampleRate,
    warnings,
    loudness: normalized.loudness,
  };
}

export function measureBufferRms(buffer: AudioBuffer): number {
  return measureRms(mixToMono(buffer));
}

export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const bytesPerSample = 2;
  const blockAlign = bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (const sample of samples) {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += bytesPerSample;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export function makeObjectUrl(blob: Blob): string {
  return URL.createObjectURL(blob);
}

async function renderRubberBand(
  samples: Float32Array,
  sampleRate: number,
  settings: VoiceSettings,
): Promise<Float32Array> {
  const api = await getRubberBandApi();
  const timeRatio = clamp(100 / settings.tempoPercent, 0.5, 2);
  const pitchScale = 2 ** (settings.pitchSemitones / 12);
  const formantScale = clamp(settings.formantScale / 100, 0.5, 2);
  const preserveFormants = Math.abs(settings.formantScale - 100) < 0.000001;
  const state = api.rubberband_new(
    sampleRate,
    1,
    RUBBERBAND_BASE_OPTIONS |
      (preserveFormants
        ? RubberBandOption.RubberBandOptionFormantPreserved
        : RubberBandOption.RubberBandOptionFormantShifted),
    timeRatio,
    pitchScale,
  );

  api.rubberband_set_expected_input_duration(state, samples.length);
  api.rubberband_set_pitch_scale(state, pitchScale);
  api.rubberband_set_time_ratio(state, timeRatio);
  api.rubberband_set_formant_scale(state, formantScale);
  api.rubberband_set_formant_option(
    state,
    preserveFormants
      ? RubberBandOption.RubberBandOptionFormantPreserved
      : RubberBandOption.RubberBandOptionFormantShifted,
  );
  const startDelay = Math.max(0, api.rubberband_get_start_delay(state));
  const chunkSize = Math.max(api.rubberband_get_samples_required(state), DEFAULT_CHUNK_SIZE);
  const channelArrayPtr = api.malloc(4);
  const channelDataPtr = api.malloc(chunkSize * Float32Array.BYTES_PER_ELEMENT);
  api.memWritePtr(channelArrayPtr, channelDataPtr);

  const outputParts: Float32Array[] = [];
  let totalLength = 0;

  try {
    for (const stage of ['study', 'process'] as const) {
      let read = 0;

      while (read < samples.length) {
        const remaining = Math.min(chunkSize, samples.length - read);
        api.memWrite(channelDataPtr, samples.subarray(read, read + remaining));
        read += remaining;
        const final = read >= samples.length ? 1 : 0;

        if (stage === 'study') {
          api.rubberband_study(state, channelArrayPtr, remaining, final);
          continue;
        }

        api.rubberband_process(state, channelArrayPtr, remaining, final);
        totalLength += drainAvailableSamples(api, state, channelArrayPtr, channelDataPtr, chunkSize, outputParts);
      }
    }

    totalLength += drainAvailableSamples(api, state, channelArrayPtr, channelDataPtr, chunkSize, outputParts);
  } finally {
    api.free(channelDataPtr);
    api.free(channelArrayPtr);
    api.rubberband_delete(state);
  }

  if (totalLength === 0) {
    return new Float32Array(samples);
  }

  const output = mergeParts(outputParts, totalLength);
  return startDelay > 0 && startDelay < output.length ? new Float32Array(output.subarray(startDelay)) : output;
}

async function renderServerRubberBand(
  samples: Float32Array,
  sampleRate: number,
  settings: VoiceSettings,
): Promise<Float32Array> {
  const query = new URLSearchParams({
    pitchSemitones: String(settings.pitchSemitones),
    tempoPercent: String(settings.tempoPercent),
  });
  const response = await fetch(`/api/process?${query.toString()}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'audio/wav',
    },
    body: encodeWav(samples, sampleRate),
  });

  if (!response.ok) {
    throw new Error(await readServerError(response));
  }

  const buffer = await decodeArrayBuffer(await response.arrayBuffer());
  return mixToMono(buffer);
}

function drainAvailableSamples(
  api: RubberBandInterface,
  state: number,
  channelArrayPtr: number,
  channelDataPtr: number,
  chunkSize: number,
  outputParts: Float32Array[],
): number {
  let total = 0;

  while (true) {
    const available = api.rubberband_available(state);
    if (available < 1) {
      break;
    }

    const frames = Math.min(available, chunkSize);
    const received = api.rubberband_retrieve(state, channelArrayPtr, frames);

    if (received < 1) {
      break;
    }

    const chunk = new Float32Array(api.memReadF32(channelDataPtr, received));
    outputParts.push(chunk);
    total += received;
  }

  return total;
}

async function getRubberBandApi(): Promise<RubberBandInterface> {
  if (!rubberBandApiPromise) {
    rubberBandApiPromise = initializeRubberBandApi();
  }

  return rubberBandApiPromise;
}

async function initializeRubberBandApi(): Promise<RubberBandInterface> {
  try {
    const module = await WebAssembly.compileStreaming(fetch(rubberBandWasmUrl));
    return RubberBandInterface.initialize(module);
  } catch {
    const response = await fetch(rubberBandWasmUrl);
    const module = await WebAssembly.compile(await response.arrayBuffer());
    return RubberBandInterface.initialize(module);
  }
}

function requiresServerRender(settings: VoiceSettings): boolean {
  return Math.abs(settings.pitchSemitones) >= 0.01 || Math.abs(settings.tempoPercent - 100) >= 0.01;
}

function requiresSeparateFormantScale(settings: VoiceSettings): boolean {
  return Math.abs(settings.formantScale - 100) >= 0.01;
}

function shouldPreferBrowserRender(sampleCount: number): boolean {
  return estimateWavBodySize(sampleCount) >= MAX_SERVER_RENDER_BODY_BYTES;
}

function estimateWavBodySize(sampleCount: number): number {
  return WAV_HEADER_BYTES + sampleCount * WAV_BYTES_PER_SAMPLE;
}

function isPayloadTooLargeError(error: unknown): boolean {
  return error instanceof Error && /(status 413|payload too large)/i.test(error.message);
}

async function decodeArrayBuffer(arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
  const context = new AudioContext();

  try {
    return await context.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    await context.close().catch(() => undefined);
  }
}

async function readServerError(response: Response): Promise<string> {
  try {
    const payload = await response.json() as { error?: string };
    return payload.error || `Server processing failed with status ${response.status}.`;
  } catch {
    return `Server processing failed with status ${response.status}.`;
  }
}

function mixToMono(buffer: AudioBuffer): Float32Array {
  const output = new Float32Array(buffer.length);

  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let index = 0; index < data.length; index += 1) {
      output[index] += data[index] / buffer.numberOfChannels;
    }
  }

  return output;
}

function matchRmsToTarget(samples: Float32Array, targetRms: number): { samples: Float32Array; loudness: LoudnessInfo } {
  const inputRms = measureRms(samples);
  const inputPeak = measurePeak(samples);

  if (targetRms <= MIN_RMS || inputRms <= MIN_RMS || inputPeak <= 0) {
    const output = new Float32Array(samples);
    return {
      samples: output,
      loudness: {
        targetRms,
        outputRms: measureRms(output),
        outputPeak: measurePeak(output),
        gainApplied: 1,
      },
    };
  }

  const targetGain = targetRms / inputRms;
  const peakSafeGain = PEAK_CEILING / inputPeak;
  const gain = Math.min(targetGain, peakSafeGain);
  const output = applyGain(samples, gain);

  return {
    samples: output,
    loudness: {
      targetRms,
      outputRms: measureRms(output),
      outputPeak: measurePeak(output),
      gainApplied: gain,
    },
  };
}

function applyGain(samples: Float32Array, gain: number): Float32Array {
  const output = new Float32Array(samples.length);

  for (let index = 0; index < samples.length; index += 1) {
    output[index] = samples[index] * gain;
  }

  return output;
}

function measureRms(samples: Float32Array): number {
  if (samples.length === 0) {
    return 0;
  }

  let sumSquares = 0;

  for (const sample of samples) {
    sumSquares += sample * sample;
  }

  return Math.sqrt(sumSquares / samples.length);
}

function measurePeak(samples: Float32Array): number {
  let peak = 0;

  for (const sample of samples) {
    peak = Math.max(peak, Math.abs(sample));
  }

  return peak;
}

function mergeParts(parts: Float32Array[], totalLength: number): Float32Array {
  const output = new Float32Array(totalLength);
  let offset = 0;

  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }

  return output;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function writeAscii(view: DataView, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index));
  }
}
