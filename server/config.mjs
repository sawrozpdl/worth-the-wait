// Read lazily: Next loads .env files during app.prepare(), after this module is imported.
export function cfg() {
  const e = process.env;
  const n = (k, d) => { const v = Number(e[k]); return Number.isFinite(v) && v > 0 ? v : d; };
  const project = e.VERTEX_PROJECT || '';
  return {
    project,
    location: e.VERTEX_LOCATION || 'europe-west4',
    liveModel: e.LIVE_MODEL || 'gemini-live-2.5-flash-native-audio',
    extractModel: e.EXTRACT_MODEL || 'gemini-2.5-flash',
    voice: e.LIVE_VOICE || '',
    affective: e.LIVE_AFFECTIVE !== '0',
    // Simulated unless a project is set AND FAKE_VOICE is explicitly 0. Real calls cost money.
    fake: !(project && e.FAKE_VOICE === '0'),
    maxCallSeconds: n('MAX_CALL_SECONDS', 540),
    followUpSeconds: n('FOLLOWUP_CALL_SECONDS', 300),
    dailyPerUser: n('DAILY_CALLS_PER_USER', 3),
    dailyTotal: n('DAILY_CALLS_TOTAL', 6),
    userBudgetSeconds: n('USER_VOICE_BUDGET_SECONDS', 45 * 60),
    idleSeconds: n('IDLE_HANGUP_SECONDS', 90),
    maxConcurrent: n('MAX_CONCURRENT_CALLS', 1),
    // With INVITE_ONLY=1 only people created by `npm run founder invite` can use the app.
    inviteOnly: e.INVITE_ONLY === '1',
    // The header the host puts the visitor's country in. Empty means no region check (local use).
    countryHeader: (e.COUNTRY_HEADER || '').toLowerCase(),
    contactEmail: e.CONTACT_EMAIL || '',
    // Email through any provider that speaks SMTP. Empty means the founder tells people by hand.
    smtpUrl: e.SMTP_URL || '',
    mailFrom: e.MAIL_FROM || '',
    mailEverySeconds: n('MAIL_EVERY_SECONDS', 300),
    policyFinal: e.POLICY_FINAL === '1',
    paymentLink: /^https:\/\//.test(e.PAYMENT_LINK || '') ? e.PAYMENT_LINK : '',
    baseUrl: e.BASE_URL || 'http://127.0.0.1:3000',
  };
}
