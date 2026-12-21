import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import WebSocket from 'ws';
import { LIVE_MODEL } from '../lib/gpt-live/protocol';
import { NEWS_VOICES } from '../lib/gpt-live/voices';

const welcome = 'Welcome to FlowPath News. What story would you like to explore today?';
const sampleRate = 24_000;

function wav(pcm: Buffer): Buffer {
  // Keep 150ms before speech and 250ms after it so previews start promptly.
  let first = 0, last = pcm.length;
  while (first < last && Math.abs(pcm.readInt16LE(first)) <= 90) first += 2;
  while (last > first && Math.abs(pcm.readInt16LE(last - 2)) <= 90) last -= 2;
  pcm = pcm.subarray(Math.max(0, first - 7200), last + 12000);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function render(voice: string, apiKey: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket('wss://api.openai.com/v1/live/sessions', {
      headers: { Authorization: `Bearer ${apiKey}` }, handshakeTimeout: 12_000,
      maxPayload: 1_000_000,
    });
    let started = false, closing = false, done = false, heard = false;
    let transcript = '';
    let silenceTimer: ReturnType<typeof setInterval> | undefined;
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    const chunks: Buffer[] = [];
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(deadline); clearTimeout(quietTimer); clearInterval(silenceTimer);
      socket.terminate();
      if (error) reject(error);
      else {
        console.log(voice, transcript.trim().slice(0, 180));
        resolve(wav(Buffer.concat(chunks)));
      }
    };
    const deadline = setTimeout(() => finish(new Error(`${voice}: session exceeded 12 seconds`)), 12_000);
    const send = (event: object) => socket.send(JSON.stringify(event));
    socket.on('open', () => send({ type: 'session.start', session: {
      model: LIVE_MODEL, store: false,
      instructions: 'You are a calm, conversational news analyst. Read the supplied greeting once in natural English, then listen quietly. Never delegate.',
      audio: { format: { type: 'audio/pcm', rate: sampleRate }, output: { voice } },
      delegation: { type: 'client' },
    } }));
    socket.on('message', data => {
      try {
        const event = JSON.parse(data.toString()) as { type?: string; delta?: string };
        if (event.type === 'error' || event.type === 'session.delegation.created') return finish(new Error(`${voice}: unexpected service response`));
        if (event.type === 'session.started' && !started) {
          started = true;
          send({ type: 'session.instructions.append', delegation_id: null,
            content: `Read the following exactly, without an introduction or explanation: <say>${welcome}</say>` });
          const silence = Buffer.alloc(4_800).toString('base64');
          silenceTimer = setInterval(() => { if (!closing) send({ type: 'session.input_audio.append', audio: silence }); }, 100);
        } else if (event.type === 'session.output_transcript.delta') {
          transcript += event.delta;
        } else if (event.type === 'session.output_audio.delta' && started && !closing) {
          if (typeof event.delta !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(event.delta)) throw new Error('invalid audio');
          const bytes = Buffer.from(event.delta, 'base64');
          if (!bytes.length || bytes.length % 2) throw new Error('invalid PCM audio');
          chunks.push(bytes);
          if (chunks.reduce((total, chunk) => total + chunk.length, 0) > sampleRate * 2 * 12) throw new Error('audio too long');
          let peak = 0;
          for (let i = 0; i < bytes.length; i += 2) peak = Math.max(peak, Math.abs(bytes.readInt16LE(i)));
          if (peak < 160) return;
          heard = true;
          clearTimeout(quietTimer);
          quietTimer = setTimeout(() => {
            closing = true;
            clearInterval(silenceTimer);
            send({ type: 'session.close' });
          }, 1_500);
        } else if (event.type === 'session.closed') {
          if (!closing || !heard) return finish(new Error(`${voice}: session closed before audio completed`));
          finish();
        }
      } catch { finish(new Error(`${voice}: invalid or unexpected session event`)); }
    });
    socket.on('error', () => finish(new Error(`${voice}: WebSocket error`)));
    socket.on('close', () => { if (!done) finish(new Error(`${voice}: connection closed unexpectedly`)); });
  });
}

async function main() {
  if (!process.argv.includes('--run')) throw new Error('Pass --run only after authorizing seven live sessions.');
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is required in the existing local environment.');
  const output = join(process.cwd(), 'public', 'voices');
  await mkdir(output, { recursive: true });
  if (NEWS_VOICES.length !== 7) throw new Error('Unexpected voice count');
  const existing = await readdir(output);
  if (NEWS_VOICES.some(({ id }) => existing.includes(`${id}.wav`))) throw new Error('Voice samples already exist.');
  for (const { id: voice } of NEWS_VOICES) {
    const audio = await render(voice, apiKey);
    await writeFile(join(output, `${voice}.wav`), audio, { flag: 'wx' });
    console.log(`Saved ${voice}.wav`);
  }
}

main().catch(error => { console.error(error instanceof Error ? error.message : 'Voice sample generation failed'); process.exitCode = 1; });
