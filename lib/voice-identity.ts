import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { VOICE_DATA_URL } from './voice-data-url';

const google = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), { timeoutDuration: 3000 });
const account = 'flowpath-news-voice@flowpath-studio.iam.gserviceaccount.com';
const subject = '106139711660287517756';

export async function verifyVoiceIdentity(request: Request, keys: JWTVerifyGetKey = google, expectedSubject = subject) {
  if (request.url !== VOICE_DATA_URL || request.headers.has('origin') ||
      (request.headers.get('host') ?? 'flowpathapp.com') !== 'flowpathapp.com') return false;
  const auth = request.headers.get('authorization');
  if (!auth || auth.length > 8192 || !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(auth)) return false;
  try {
    const { payload } = await jwtVerify(auth.slice(7), keys, {
      algorithms: ['RS256'], issuer: 'https://accounts.google.com', audience: VOICE_DATA_URL,
      subject: expectedSubject, requiredClaims: ['exp', 'iat'], maxTokenAge: '1h', clockTolerance: 5,
    });
    return payload.email === account && payload.email_verified === true;
  } catch { return false; }
}
