import { createVoiceServer } from './server';

if (process.env.K_SERVICE !== 'flowpath-news-voice' || !process.env.OPENAI_API_KEY ||
    process.env.VOICE_FIXTURE_MODE || process.env.VERCEL) throw new Error('Missing voice configuration');
const voice = createVoiceServer();
process.once('SIGTERM', () => { void voice.shutdown(); });
voice.server.listen(Number(process.env.PORT ?? 8080), '0.0.0.0');
