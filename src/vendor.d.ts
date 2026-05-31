declare module 'time-stretch' {
  export function psola(
    data: Float32Array,
    options?: {
      factor?: number;
      sampleRate?: number;
      minFreq?: number;
      maxFreq?: number;
    },
  ): Float32Array;
}
