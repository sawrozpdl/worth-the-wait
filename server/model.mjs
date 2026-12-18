// One text-model call that returns JSON. Used for profile write-ups and for proposing pairs.
import { GoogleAuth } from 'google-auth-library';
import { cfg } from './config.mjs';

let auth;
export async function askJson(system, text, temperature = 0.2) {
  const c = cfg();
  auth ||= new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
  const token = await auth.getAccessToken();
  const url = `https://${c.location}-aiplatform.googleapis.com/v1/projects/${c.project}/locations/${c.location}/publishers/google/models/${c.extractModel}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: { responseMimeType: 'application/json', temperature },
    }),
  });
  if (!res.ok) throw new Error(`model call failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
  const body = await res.json();
  return JSON.parse(body?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '');
}
