import { BlobReader, BlobWriter, ZipWriter } from '@zip.js/zip.js';
import { encodeWav } from './audio';
import type { ExportArtifacts, ProcessingInfo, SourceInfo, VoiceSettings } from './types';

interface ExportInput {
  samples: Float32Array;
  sampleRate: number;
  source: SourceInfo;
  settings: VoiceSettings;
  processing: ProcessingInfo;
  warnings: string[];
}

export async function createExportArtifacts(input: ExportInput): Promise<ExportArtifacts> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const baseName = `${sanitizeBaseName(input.source.name)}-${stamp}`;
  const wavName = `${baseName}.wav`;
  const txtName = `${baseName}-settings.txt`;
  const jsonName = `${baseName}-settings.json`;
  const zipName = `${baseName}-voicelibri-world-lab.zip`;
  const wavBlob = encodeWav(input.samples, input.sampleRate);
  const text = makeTextLog(input);
  const manifest = makeJsonManifest(input, wavName, txtName);
  const txtBlob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const jsonBlob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json;charset=utf-8' });
  const zipBlob = await zipFiles([
    [wavName, wavBlob],
    [txtName, txtBlob],
    [jsonName, jsonBlob],
  ]);

  return {
    wavBlob,
    txtBlob,
    jsonBlob,
    zipBlob,
    zipName,
    wavName,
    txtName,
    jsonName,
  };
}

export async function shareZip(artifacts: ExportArtifacts): Promise<boolean> {
  if (!navigator.canShare || !navigator.share) {
    return false;
  }

  const files = [
    new File([artifacts.wavBlob], artifacts.wavName, { type: 'audio/wav' }),
    new File([artifacts.txtBlob], artifacts.txtName, { type: 'text/plain' }),
    new File([artifacts.jsonBlob], artifacts.jsonName, { type: 'application/json' }),
  ];

  if (navigator.canShare({ files })) {
    await navigator.share({
      files,
      title: 'VoiceLibri WORLD Voice Lab export',
    });
    return true;
  }

  const file = new File([artifacts.zipBlob], artifacts.zipName, { type: 'application/zip' });

  if (!navigator.canShare({ files: [file] })) {
    return false;
  }

  await navigator.share({
    files: [file],
    title: 'VoiceLibri WORLD Voice Lab export',
  });
  return true;
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function zipFiles(files: Array<[string, Blob]>): Promise<Blob> {
  const writer = new ZipWriter(new BlobWriter('application/zip'));

  for (const [fileName, blob] of files) {
    await writer.add(fileName, new BlobReader(blob));
  }

  return writer.close();
}

function makeTextLog(input: ExportInput): string {
  const rows = [
    'VoiceLibri WORLD Voice Lab',
    '',
    `Created: ${new Date().toISOString()}`,
    `Engine: browser-dsp-world-parameter-lab`,
    `Source file: ${input.source.name}`,
    `Source type: ${input.source.type || 'unknown'}`,
    `Source size: ${input.source.size} bytes`,
    `Source duration: ${input.source.durationSec.toFixed(3)} sec`,
    `Source sample rate: ${input.source.sampleRate} Hz`,
    `Source channels: ${input.source.channelCount}`,
    '',
    'Processing:',
    `Cumulative toggle: ${input.processing.cumulativeEnabled ? 'on' : 'off'}`,
    `Input for this pass: ${input.processing.input === 'processed' ? 'previous processed audio' : 'original audio'}`,
    `Processing pass count: ${input.processing.passCount}`,
    `Original target RMS: ${input.processing.loudness.targetRms.toFixed(6)}`,
    `Output RMS: ${input.processing.loudness.outputRms.toFixed(6)}`,
    `Output peak: ${input.processing.loudness.outputPeak.toFixed(6)}`,
    `Loudness gain applied: ${input.processing.loudness.gainApplied.toFixed(6)}`,
    '',
    'Slider values:',
    `Pitch: ${input.settings.pitchSemitones.toFixed(2)} semitones`,
    `Formant shift: ${input.settings.formantShift.toFixed(0)} percent`,
    `Tone tilt: ${input.settings.spectralTilt.toFixed(0)} percent`,
    `Aperiodic texture: ${input.settings.texture.toFixed(0)} percent`,
    `Micro roughness: ${input.settings.roughness.toFixed(0)} percent`,
    `F0 floor: ${input.settings.f0Floor.toFixed(0)} Hz`,
    `F0 ceiling: ${input.settings.f0Ceiling.toFixed(0)} Hz`,
    `Analysis window: ${2 ** Math.round(input.settings.analysisWindowPower)} samples`,
    `Transient lock: ${input.settings.transientThreshold.toFixed(2)}`,
    '',
    'Notes:',
    'PyWORLD is Python/Cython and cannot run directly on GitHub Pages. This export records the browser DSP lab settings so matching presets can be evaluated and later ported to a compiled WORLD/WASM or backend PyWORLD processor.',
  ];

  if (input.warnings.length > 0) {
    rows.push('', 'Warnings:', ...input.warnings);
  }

  return `${rows.join('\n')}\n`;
}

function makeJsonManifest(input: ExportInput, wavName: string, txtName: string): Record<string, unknown> {
  return {
    app: 'VoiceLibri WORLD Voice Lab',
    version: '0.1.0',
    createdAt: new Date().toISOString(),
    engine: {
      id: 'browser-dsp-world-parameter-lab',
      worldIntegration: 'planned compiled WORLD/WASM replacement point',
      output: 'mono 16-bit PCM WAV',
    },
    source: input.source,
    processing: input.processing,
    settings: {
      ...input.settings,
      analysisWindowSamples: 2 ** Math.round(input.settings.analysisWindowPower),
    },
    output: {
      wavName,
      txtLogName: txtName,
      sampleRate: input.sampleRate,
      durationSec: input.samples.length / input.sampleRate,
      sampleCount: input.samples.length,
    },
    warnings: input.warnings,
  };
}

function sanitizeBaseName(fileName: string): string {
  const withoutExtension = fileName.replace(/\.[^.]+$/, '');
  const sanitized = withoutExtension.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return sanitized || 'voice-sample';
}
