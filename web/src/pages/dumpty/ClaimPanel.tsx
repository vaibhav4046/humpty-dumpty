import { useCallback, useEffect, useState } from 'react';
import { employerApi } from '../../api.employer';
import type { ClaimStart } from '../../api.employer';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelTag } from '../../pixel/ui/PixelTag';
import { WELL_KNOWN, describeClaimMiss } from './employerLogic';

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1800); } catch { setDone(false); }
  };
  return <PixelButton size="sm" variant="secondary" onClick={() => void copy()} aria-label={`Copy ${label}`}>{done ? 'Copied' : 'Copy'}</PixelButton>;
}

/** Proof of control for one company domain: the exact TXT record, the well-known file alternative, and a Check now button. */
export function ClaimPanel({ companyId, domain, name }: { companyId: string; domain: string; name: string }) {
  const [claim, setClaim] = useState<ClaimStart | null>(null);
  const [verified, setVerified] = useState<null | { method: 'dns' | 'file' | null }>(null);
  const [result, setResult] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setErr('');
    employerApi.startClaim(companyId)
      .then((c) => { setClaim(c); if (c.status === 'verified') setVerified({ method: null }); })
      .catch((e: Error) => setErr(e.message));
  }, [companyId]);
  useEffect(() => { load(); }, [load]);

  const check = async () => {
    setBusy(true); setErr(''); setResult('');
    try {
      const r = await employerApi.verifyClaim(companyId);
      if (r.verified) setVerified({ method: r.method });
      else setResult(describeClaimMiss(domain));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  if (err && !claim) return <p className="err" role="alert">{err}</p>;
  if (!claim) return <p className="muted small">Preparing the claim for {domain}…</p>;
  const url = `https://${domain}${WELL_KNOWN}`;

  if (verified) {
    return (
      <div className="emp-claim emp-claim--ok" role="status">
        <PixelTag tone="good">Claimed</PixelTag>
        <p className="small"><strong>{name}</strong> ({domain}) is yours{verified.method ? `, verified through ${verified.method === 'dns' ? 'a DNS record' : 'the well-known file'}` : ''}. Its roles are marked as claimed, and they still point to your own apply link.</p>
      </div>
    );
  }

  return (
    <div className="emp-claim stack">
      <div className="row"><PixelTag tone="warn">Not claimed yet</PixelTag><span className="small">Prove you control <strong>{domain}</strong>. Either one of these is enough.</span></div>

      <section className="emp-proof" aria-label="DNS TXT record">
        <h5>Option 1: a DNS TXT record</h5>
        <dl className="emp-kv">
          <dt>Type</dt><dd>TXT</dd>
          <dt>Host</dt><dd><code>{domain}</code> (the root, shown as @ in most DNS panels)</dd>
          <dt>Value</dt><dd className="emp-copy"><code className="emp-code">{claim.proof}</code><CopyButton text={claim.proof} label="DNS record value" /></dd>
        </dl>
      </section>

      <section className="emp-proof" aria-label="Well-known file">
        <h5>Option 2: a small text file</h5>
        <p className="small">Serve a plain-text file at this address, containing only the line below.</p>
        <div className="emp-copy"><code className="emp-code">{url}</code><CopyButton text={url} label="file address" /></div>
        <div className="emp-copy"><code className="emp-code">{claim.proof}</code><CopyButton text={claim.proof} label="file contents" /></div>
      </section>

      <div className="row">
        <PixelButton loading={busy} onClick={() => void check()}>Check now</PixelButton>
        <span className="small muted" aria-live="polite">{busy ? "Checking DNS, then the file. A slow DNS answer can take up to a minute." : "Looks at DNS first, then the file."}</span>
      </div>
      {result && <p className="small emp-miss" role="status">{result}</p>}
      {err && <p className="err" role="alert">{err}</p>}

      <div className="card">
        <h4>What claiming does</h4>
        <ul className="small emp-bullets">
          <li>Your roles on this board are marked as claimed, so candidates can tell they come from the company itself.</li>
          <li>You can brief Dumpty on any of them: a hiring brief, a shortlist of people who opted in, and consent-first intros.</li>
          <li>Every role keeps pointing to your own apply link. We never send applicants anywhere else.</li>
          <li>Nothing is posted anywhere on your behalf, and no candidate is contacted unless they say yes.</li>
        </ul>
      </div>
    </div>
  );
}
