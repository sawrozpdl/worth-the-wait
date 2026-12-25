import { cfg } from '../../server/config.mjs';

export const dynamic = 'force-dynamic';

export default function Info({ children }: { children: React.ReactNode }) {
  const c = cfg();
  return (
    <main className="doc">
      <p className="fine"><a href="/">Worth the Wait</a></p>
      {!c.policyFinal && <p className="notice">This is a draft for a small test. It may change before we open to more people.</p>}
      {children}
      <h2>Reaching a person</h2>
      <p>
        {c.contactEmail
          ? <>Write to <a href={`mailto:${c.contactEmail}`}>{c.contactEmail}</a>.</>
          : <>Reply to the person who invited you, or use &ldquo;Report a problem&rdquo; in the app.</>}
      </p>
      <p className="fine"><a href="/privacy">Privacy</a> &nbsp; <a href="/terms">Terms</a> &nbsp; <a href="/safety">Staying safe</a></p>
    </main>
  );
}
