import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import type { HomeData } from '../../api';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelPanel } from '../../pixel/ui/PixelPanel';
import { PixelTag } from '../../pixel/ui/PixelTag';
import './explore.css';
import { formatRange } from './exploreUtils';

const greeting = (h: number): string => (h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');

export function Home() {
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState('');
  const [, setSp] = useSearchParams();
  const load = () => api.humpty.home().then(setData).catch((e: Error) => setError(e.message));
  useEffect(() => { void load(); }, []);

  const answerVisa = async (needs: boolean) => { await api.humpty.saveProfile({ needsSponsorship: needs }); await load(); };

  if (error) return <p className="err" role="alert">{error}</p>;
  if (!data) return <p className="muted">Waking Humpty…</p>;
  const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="xp">
      <PixelPanel tone="ivory">
        <h2 style={{ margin: 0 }}>{greeting(new Date().getHours())}, {data.firstName}.</h2>
        <p className="muted small" style={{ margin: 0 }}>It&apos;s {date}.</p>
      </PixelPanel>

      {data.askSponsorship && (
        <PixelPanel title="Where can you work?" tone="cream">
          <p className="small">Do you need a visa sponsored to work in the roles you want? Humpty will hide jobs that say they won&apos;t sponsor.</p>
          <div className="row">
            <PixelButton size="sm" onClick={() => void answerVisa(true)}>Yes, I need sponsorship</PixelButton>
            <PixelButton size="sm" variant="secondary" onClick={() => void answerVisa(false)}>No, I can work here</PixelButton>
          </div>
        </PixelPanel>
      )}

      {!data.ready
        ? <p className="empty">Chat with Humpty first so there is something to match. Your picks show up here.</p>
        : (
          <PixelPanel title={`${data.newForYou} new for you`} tone="glass">
            <ul className="list">
              {data.topPicks.map((i) => (
                <li key={i.job.id}>
                  <button type="button" className="xp__row" onClick={() => setSp({ review: i.job.id })}>
                    <b>{i.job.title}</b>
                    <small>{i.job.company} · {i.job.location} · {i.fit} {Math.round(i.score)}%{i.salary ? ` · ${formatRange(i.salary.min, i.salary.max, i.salary.currency)}${i.salary.estimated ? ' (est.)' : ''}` : ''}</small>
                  </button>
                </li>
              ))}
            </ul>
            <PixelButton size="sm" variant="secondary" onClick={() => setSp({ tab: 'explore' })}>See all roles</PixelButton>
          </PixelPanel>
        )}

      {data.recentlyTracked.length > 0 && (
        <PixelPanel title="Recently tracked" tone="glass">
          <ul className="list">
            {data.recentlyTracked.map((t) => (
              <li key={t.job.id}><button type="button" className="xp__row" onClick={() => setSp({ tab: 'tracker' })}><b>{t.job.title}</b><small>{t.job.company} · {t.status}</small></button></li>
            ))}
          </ul>
        </PixelPanel>
      )}

      {data.ready && data.topCompanies.length > 0 && (
        <PixelPanel title="Top companies for you" tone="glass">
          <ul className="list">
            {data.topCompanies.map((c) => (
              <li key={c.company} className="row">
                <b>{c.company}</b>
                <span className="small muted">{c.openRoles} open · {c.locations.join(', ')}</span>
                {c.sponsors && <PixelTag tone="good">mentions sponsorship</PixelTag>}
              </li>
            ))}
          </ul>
          <PixelButton size="sm" variant="secondary" onClick={() => setSp({ tab: 'explore', view: 'companies' })}>Explore companies</PixelButton>
        </PixelPanel>
      )}
    </div>
  );
}
