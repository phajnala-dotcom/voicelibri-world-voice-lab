export interface VoiceSettings {
  pitchSemitones: number;
  formantShift: number;
  spectralTilt: number;
  texture: number;
  roughness: number;
  f0Floor: number;
  f0Ceiling: number;
  analysisWindowPower: number;
  transientThreshold: number;
}

export interface SourceInfo {
  name: string;
  type: string;
  size: number;
  durationSec: number;
  sampleRate: number;
  channelCount: number;
}

export interface ProcessedAudio {
  samples: Float32Array;
  sampleRate: number;
  warnings: string[];
  loudness: LoudnessInfo;
}

export interface LoudnessInfo {
  targetRms: number;
  outputRms: number;
  outputPeak: number;
  gainApplied: number;
}

export interface ChangedSetting {
  key: keyof VoiceSettings;
  label: string;
  value: number;
  formattedValue: string;
  defaultValue: number;
  formattedDefault: string;
}

export interface ProcessingPassInfo {
  passCount: number;
  cumulativeEnabled: boolean;
  input: 'original' | 'processed';
  changedSettings: ChangedSetting[];
  loudness: LoudnessInfo;
}

export interface ProcessingInfo {
  cumulativeEnabled: boolean;
  input: 'original' | 'processed';
  passCount: number;
  changedSettings: ChangedSetting[];
  history: ProcessingPassInfo[];
  loudness: LoudnessInfo;
}

export interface ExportArtifacts {
  wavBlob: Blob;
  txtBlob: Blob;
  jsonBlob: Blob;
  zipBlob: Blob;
  zipName: string;
  wavName: string;
  txtName: string;
  jsonName: string;
}

export interface SliderDefinition {
  key: keyof VoiceSettings;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  format: (value: number) => string;
}

export const DEFAULT_SETTINGS: VoiceSettings = {
  pitchSemitones: 0,
  formantShift: 0,
  spectralTilt: 0,
  texture: 0,
  roughness: 0,
  f0Floor: 75,
  f0Ceiling: 420,
  analysisWindowPower: 11,
  transientThreshold: 1.5,
};

export const SLIDERS: SliderDefinition[] = [
  {
    key: 'pitchSemitones',
    label: 'Pitch',
    min: -3,
    max: 3,
    step: 0.25,
    unit: 'st',
    format: (value) => `${value > 0 ? '+' : ''}${value.toFixed(2)} st`,
  },
  {
    key: 'formantShift',
    label: 'Formant Shift',
    min: -35,
    max: 35,
    step: 1,
    unit: '%',
    format: (value) => `${value > 0 ? '+' : ''}${value.toFixed(0)}%`,
  },
  {
    key: 'spectralTilt',
    label: 'Tone Tilt',
    min: -5,
    max: 5,
    step: 1,
    unit: '%',
    format: (value) => `${value > 0 ? '+' : ''}${value.toFixed(0)}%`,
  },
  {
    key: 'texture',
    label: 'Aperiodic Texture',
    min: 0,
    max: 15,
    step: 1,
    unit: '%',
    format: (value) => `${value.toFixed(0)}%`,
  },
  {
    key: 'roughness',
    label: 'Micro Roughness',
    min: 0,
    max: 5,
    step: 1,
    unit: '%',
    format: (value) => `${value.toFixed(0)}%`,
  },
  {
    key: 'f0Floor',
    label: 'F0 Floor',
    min: 50,
    max: 180,
    step: 1,
    unit: 'Hz',
    format: (value) => `${value.toFixed(0)} Hz`,
  },
  {
    key: 'f0Ceiling',
    label: 'F0 Ceiling',
    min: 200,
    max: 650,
    step: 5,
    unit: 'Hz',
    format: (value) => `${value.toFixed(0)} Hz`,
  },
  {
    key: 'analysisWindowPower',
    label: 'Analysis Window',
    min: 10,
    max: 12,
    step: 1,
    unit: 'samples',
    format: (value) => `${2 ** Math.round(value)} samples`,
  },
  {
    key: 'transientThreshold',
    label: 'Transient Lock',
    min: 1,
    max: 3,
    step: 0.05,
    unit: '',
    format: (value) => value.toFixed(2),
  },
];

export function buildChangedSettings(settings: VoiceSettings): ChangedSetting[] {
  return SLIDERS.flatMap((slider) => {
    const value = settings[slider.key];
    const defaultValue = DEFAULT_SETTINGS[slider.key];

    if (Math.abs(value - defaultValue) < 0.000001) {
      return [];
    }

    return [{
      key: slider.key,
      label: slider.label,
      value,
      formattedValue: slider.format(value),
      defaultValue,
      formattedDefault: slider.format(defaultValue),
    }];
  });
}
