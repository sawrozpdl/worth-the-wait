// One text-model call that returns JSON. Used for profile write-ups and for proposing pairs.
import { GoogleAuth } from 'google-auth-library';
import { cfg } from './config.mjs';

let auth;
/** Tries twice: now and then the model is busy or returns broken JSON, and a second attempt is fine. */
export async function askJson(system, text, temperature = 0.2) {
  try {
    return await ask(system, text, temperature);
  } catch (err) {
    if (err.permanent) throw err;
    console.error(`${err.message} (trying once more)`);
    await new Promise((r) => setTimeout(r, 1500));
    return ask(system, text, temperature);
  }
}

async function ask(system, text, temperature) {
  const c = cfg();
  auth ||= new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
  const token = await auth.getAccessToken();
  const url = `https://${c.location}-aiplatform.googleapis.com/v1/projects/${c.project}/locations/${c.location}/publishers/google/models/${c.extractModel}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    signal: AbortSignal.timeout(75_000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: { responseMimeType: 'application/json', temperature },
    }),
  });
  if (!res.ok) {
    const err = new Error(`model call failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
    err.permanent = res.status < 500 && res.status !== 429;
    throw err;
  }
  const body = await res.json();
  const answer = body?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  try { return JSON.parse(answer); } catch {
    throw new Error(`model returned broken JSON (${answer.length} characters, finish: ${body?.candidates?.[0]?.finishReason || 'unknown'})`);
  }
}
