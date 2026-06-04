import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  const pitchSemitones = parseNumber(req.query.pitchSemitones, 0);
  const tempoPercent = parseNumber(req.query.tempoPercent, 100);

  if (!Number.isFinite(pitchSemitones) || !Number.isFinite(tempoPercent) || tempoPercent <= 0) {
    res.status(400).json({ error: 'Invalid processing settings.' });
    return;
  }

  const body = await readRequestBody(req);
  if (body.length === 0) {
    res.status(400).json({ error: 'Missing WAV input.' });
    return;
  }

  const ffmpegPath = await resolveFfmpegPath();
  const tempDir = await mkdtemp(path.join(tmpdir(), 'voicelibri-rubberband-'));
  const inputPath = path.join(tempDir, 'input.wav');
  const outputPath = path.join(tempDir, 'output.wav');

  try {
    await ensureRubberbandFilter(ffmpegPath);
    await writeFile(inputPath, body);
    await runCommand(ffmpegPath, [
      '-hide_banner',
      '-y',
      '-i',
      inputPath,
      '-vn',
      '-af',
      buildRubberbandFilter(pitchSemitones, tempoPercent),
      '-ac',
      '1',
      '-c:a',
      'pcm_s16le',
      outputPath,
    ]);

    const output = await readFile(outputPath);
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-VoiceLab-Engine', 'ffmpeg-rubberband-server');
    res.setHeader('X-VoiceLab-Filter', 'rubberband=formant=preserved:pitchq=quality');
    res.status(200).send(output);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message.includes('rubberband filter') || message.includes('FFmpeg binary')
      ? 500
      : 400;
    res.status(status).json({ error: message });
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

function buildRubberbandFilter(pitchSemitones, tempoPercent) {
  const pitchScale = formatNumber(2 ** (pitchSemitones / 12));
  const tempoScale = formatNumber(tempoPercent / 100);
  return `rubberband=pitch=${pitchScale}:tempo=${tempoScale}:formant=preserved:pitchq=quality`;
}

function formatNumber(value) {
  return value.toFixed(6).replace(/\.?0+$/, '');
}

function parseNumber(value, fallback) {
  if (Array.isArray(value)) {
    return parseNumber(value[0], fallback);
  }

  if (value === undefined) {
    return fallback;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

async function readRequestBody(req) {
  const chunks = [];

  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }

  return Buffer.concat(chunks);
}

async function resolveFfmpegPath() {
  const configuredPath = process.env.FFMPEG_PATH;
  const bundledPath = path.join(process.cwd(), 'api', 'bin', 'ffmpeg');

  if (configuredPath) {
    await access(configuredPath, constants.X_OK);
    return configuredPath;
  }

  try {
    await access(bundledPath, constants.X_OK);
    return bundledPath;
  } catch {
    return 'ffmpeg';
  }
}

async function ensureRubberbandFilter(ffmpegPath) {
  const result = await runCommand(ffmpegPath, ['-hide_banner', '-filters'], { allowFailure: true });

  const output = `${result.stdout}\n${result.stderr}`;
  if (!output.includes(' rubberband ')) {
    throw new Error('FFmpeg binary is missing the rubberband filter.');
  }
}

async function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (error) => {
      if (error.code === 'ENOENT') {
        reject(new Error('FFmpeg binary was not found. Set FFMPEG_PATH or bundle api/bin/ffmpeg.'));
        return;
      }

      reject(error);
    });

    child.on('close', (code) => {
      if (code === 0 || options.allowFailure) {
        resolve({ stdout, stderr, code });
        return;
      }

      reject(new Error(stderr.trim() || stdout.trim() || `Command failed with exit code ${code ?? 'unknown'}.`));
    });
  });
}
