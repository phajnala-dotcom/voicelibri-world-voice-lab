export interface VoiceSettings {
  pitchSemitones: number;
  formantScale: number;
  tempoPercent: number;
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
  formantScale: 100,
  tempoPercent: 100,
};

export const SLIDERS: SliderDefinition[] = [
  {
    key: 'pitchSemitones',
    label: 'Pitch',
    min: -12,
    max: 12,
    step: 0.25,
    unit: 'st',
    format: (value) => `${value > 0 ? '+' : ''}${value.toFixed(2)} st`,
  },
  {
    key: 'formantScale',
    label: 'Formants',
    min: 70,
    max: 140,
    step: 1,
    unit: '%',
    format: (value) => `${value.toFixed(0)}%`,
  },
  {
    key: 'tempoPercent',
    label: 'Tempo',
    min: 70,
    max: 140,
    step: 1,
    unit: '%',
    format: (value) => `${value.toFixed(0)}%`,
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
