import { psola } from 'time-stretch';
import type { ProcessedAudio, VoiceSettings } from './types';

interface OfflineAudioContextWindow extends Window {
  webkitOfflineAudioContext?: typeof OfflineAudioContext;
}

export async function decodeFile(file: File): Promise<AudioBuffer> {
  const context = new AudioContext();
  const arrayBuffer = await file.arrayBuffer();

  try {
    return await context.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    await context.close().catch(() => undefined);
  }
}

export async function processVoice(buffer: AudioBuffer, settings: VoiceSettings): Promise<ProcessedAudio> {
  return processVoiceSamples(mixToMono(buffer), buffer.sampleRate, settings);
}

export async function processVoiceSamples(
  inputSamples: Float32Array,
  sampleRate: number,
  settings: VoiceSettings,
): Promise<ProcessedAudio> {
  const warnings: string[] = [];
  const source = new Float32Array(inputSamples);
  let samples: Float32Array<ArrayBufferLike> = source;

  if (Math.abs(settings.pitchSemitones) >= 0.01) {
    try {
      samples = shiftPitchWithPsola(samples, sampleRate, settings);
    } catch (error) {
      warnings.push(`Pitch stage skipped: ${error instanceof Error ? error.message : String(error)}`);
      samples = source;
    }
  }

  samples = await renderSpectralColor(samples, sampleRate, settings);
  samples = applyTexture(samples, sampleRate, settings);
  samples = softLimit(samples);

  return {
    samples: trimOrPad(samples, source.length),
    sampleRate,
    warnings,
  };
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

function shiftPitchWithPsola(samples: Float32Array, sampleRate: number, settings: VoiceSettings): Float32Array {
  const ratio = 2 ** (settings.pitchSemitones / 12);
  const stretched = psola(samples, {
    factor: ratio,
    sampleRate,
    minFreq: Math.min(settings.f0Floor, settings.f0Ceiling - 10),
    maxFreq: Math.max(settings.f0Ceiling, settings.f0Floor + 10),
  });

  return resampleToLength(stretched, samples.length);
}

async function renderSpectralColor(
  samples: Float32Array,
  sampleRate: number,
  settings: VoiceSettings,
): Promise<Float32Array> {
  const OfflineCtor = window.OfflineAudioContext ?? (window as OfflineAudioContextWindow).webkitOfflineAudioContext;

  if (!OfflineCtor) {
    return samples;
  }

  const context = new OfflineCtor(1, samples.length, sampleRate);
  const buffer = context.createBuffer(1, samples.length, sampleRate);
  buffer.getChannelData(0).set(samples);

  const source = context.createBufferSource();
  source.buffer = buffer;

  let current: AudioNode = source;
  const filters = buildFilters(context, settings, sampleRate);

  for (const filter of filters) {
    current.connect(filter);
    current = filter;
  }

  current.connect(context.destination);
  source.start();

  const rendered = await context.startRendering();
  return new Float32Array(rendered.getChannelData(0));
}

function buildFilters(context: OfflineAudioContext, settings: VoiceSettings, sampleRate: number): BiquadFilterNode[] {
  const filters: BiquadFilterNode[] = [];
  const nyquist = sampleRate / 2;
  const formantAmount = Math.abs(settings.formantShift);

  if (formantAmount > 0) {
    const shiftRatio = Math.max(0.65, Math.min(1.35, 1 + settings.formantShift / 100));
    const gain = Math.min(6, formantAmount * 0.14);
    const centers = [650, 1150, 2450, 3400];

    for (const center of centers) {
      const shifted = Math.max(120, Math.min(nyquist - 200, center * shiftRatio));
      filters.push(makePeak(context, center, 1.15, -gain * 0.65));
      filters.push(makePeak(context, shifted, 1.05, gain));
    }
  }

  if (Math.abs(settings.spectralTilt) > 0) {
    const amount = settings.spectralTilt;
    const lowShelf = context.createBiquadFilter();
    lowShelf.type = 'lowshelf';
    lowShelf.frequency.value = 420;
    lowShelf.gain.value = -amount * 0.08;

    const highShelf = context.createBiquadFilter();
    highShelf.type = 'highshelf';
    highShelf.frequency.value = 2600;
    highShelf.gain.value = amount * 0.12;

    filters.push(lowShelf, highShelf);
  }

  return filters;
}

function makePeak(context: OfflineAudioContext, frequency: number, q: number, gain: number): BiquadFilterNode {
  const filter = context.createBiquadFilter();
  filter.type = 'peaking';
  filter.frequency.value = frequency;
  filter.Q.value = q;
  filter.gain.value = gain;
  return filter;
}

function applyTexture(samples: Float32Array, sampleRate: number, settings: VoiceSettings): Float32Array {
  if (settings.texture <= 0 && settings.roughness <= 0) {
    return samples;
  }

  const output = new Float32Array(samples.length);
  const textureGain = settings.texture / 100 * 0.05;
  const roughDepth = settings.roughness / 100 * 0.18;
  let seed = 0x6d2b79f5;
  let lastNoise = 0;

  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index];
    const time = index / sampleRate;
    const modulator = 1 + roughDepth * (Math.sin(2 * Math.PI * 24 * time) * 0.65 + Math.sin(2 * Math.PI * 37 * time) * 0.35);
    seed = (seed + 0x6d2b79f5) | 0;
    let random = seed;
    random = Math.imul(random ^ (random >>> 15), random | 1);
    random ^= random + Math.imul(random ^ (random >>> 7), random | 61);
    const white = (((random ^ (random >>> 14)) >>> 0) / 4294967296) * 2 - 1;
    const colored = white - lastNoise * 0.82;
    lastNoise = white;
    const envelope = Math.min(1, Math.sqrt(Math.abs(sample)) * 1.7 + 0.08);
    output[index] = sample * modulator + colored * textureGain * envelope;
  }

  return output;
}

function softLimit(samples: Float32Array): Float32Array {
  const output = new Float32Array(samples.length);
  const drive = 1.35;
  const norm = Math.tanh(drive);

  for (let index = 0; index < samples.length; index += 1) {
    output[index] = Math.tanh(samples[index] * drive) / norm;
  }

  return output;
}

function resampleToLength(input: Float32Array, targetLength: number): Float32Array {
  if (input.length === targetLength) {
    return new Float32Array(input);
  }

  const output = new Float32Array(targetLength);
  const ratio = (input.length - 1) / Math.max(1, targetLength - 1);

  for (let index = 0; index < targetLength; index += 1) {
    const position = index * ratio;
    const left = Math.floor(position);
    const right = Math.min(input.length - 1, left + 1);
    const fraction = position - left;
    output[index] = input[left] * (1 - fraction) + input[right] * fraction;
  }

  return output;
}

function trimOrPad(samples: Float32Array, length: number): Float32Array {
  if (samples.length === length) {
    return samples;
  }

  const output = new Float32Array(length);
  output.set(samples.subarray(0, Math.min(samples.length, length)));
  return output;
}

function writeAscii(view: DataView, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index));
  }
}
