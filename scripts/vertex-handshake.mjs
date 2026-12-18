// Opens a Vertex AI Live session, waits for it to be accepted, and hangs up.
// No audio is sent and the AI is never asked to speak, so this costs nothing measurable.
import fs from 'node:fs';
import { WebSocket } from 'ws';
import { GoogleAuth } from 'google-auth-library';

for (const line of fs.existsSync('.env.local') ? fs.readFileSync('.env.local', 'utf8').split('\n') : []) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
const { cfg } = await import('../server/config.mjs');
const c = cfg();
if (!c.project) { console.error('VERTEX_PROJECT is not set'); process.exit(1); }

const token = await new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] }).getAccessToken();
const up = new WebSocket(
  `wss://${c.location}-aiplatform.googleapis.com/ws/google.cloud.aiplatform.v1.LlmBidiService/BidiGenerateContent`,
  { headers: { Authorization: `Bearer ${token}` } },
);
const timeout = setTimeout(() => { console.error('No answer within 15 seconds'); process.exit(1); }, 15000);
up.on('open', () => up.send(JSON.stringify({
  setup: {
    model: `projects/${c.project}/locations/${c.location}/publishers/google/models/${c.liveModel}`,
    generationConfig: { responseModalities: ['AUDIO'], ...(c.affective ? { enableAffectiveDialog: true } : {}) },
    systemInstruction: { parts: [{ text: 'Connection test. Say nothing.' }] },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  },
})));
up.on('message', (d) => {
  const m = JSON.parse(d.toString());
  if (m.setupComplete) {
    console.log(`OK: ${c.liveModel} accepted the session in ${c.location} for project ${c.project}`);
    clearTimeout(timeout); up.close(); process.exit(0);
  }
});
up.on('close', (code, reason) => { console.error(`Refused: ${code} ${reason}`); process.exit(1); });
up.on('error', (e) => { console.error(`Error: ${e.message}`); process.exit(1); });
