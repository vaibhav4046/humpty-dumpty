import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import type { FeedItem, HomeData } from '../../api';
import type { IntroSummary } from '../../api.candidate';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelPanel } from '../../pixel/ui/PixelPanel';
import { PixelTag } from '../../pixel/ui/PixelTag';
import '../../styles/candidate.css';
import './explore.css';
import { OPT_IN_LABEL } from './profileLogic';
import { formatRange } from './exploreUtils';

const greeting = (h: number): string => (h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');

export function Home({ pending, network, onNetwork }: { pending: IntroSummary | null; network: boolean; onNetwork(v: boolean): void }) {
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState('');
  /** the few roles the feed mixes in from outside the usual picks; the home digest itself never contains them */
  const [outside, setOutside] = useState<FeedItem[]>([]);
  const [, setSp] = useSearchParams();
  const load = () => api.humpty.home().then(setData).catch((e: Error) => setError(e.message));
  useEffect(() => { void load(); }, []);
  // optional extra: when it fails the home page is simply shown without the exploration rows
  useEffect(() => { api.humpty.feed().then((f) => setOutside(f.top.filter((i) => i.exploration))).catch(() => undefined); }, []);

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

      {pending && pending.pendingIntros > 0 && (
        <PixelPanel tone="glass" className="hc-intro-card">
          <h3 style={{ margin: 0 }}>{pending.pendingIntros === 1 ? '1 employer wants to meet you' : `${pending.pendingIntros} employers want to meet you`}</h3>
          {pending.latest && <p className="small" style={{ margin: '4px 0' }}>Latest: {pending.latest.roleTitle} at {pending.latest.company}. Nothing is shared until you say yes.</p>}
          <PixelButton size="sm" onClick={() => setSp({ tab: 'intros' })}>Review introductions</PixelButton>
        </PixelPanel>
      )}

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
        ? (
          <PixelPanel title="Next step" tone="glass">
            <p className="small" style={{ marginTop: 0 }}>Humpty has nothing to match yet. Tell it your job title, years and skills in Chat, or paste a CV, and your picks appear here.</p>
            <PixelButton size="sm" onClick={() => setSp({ tab: 'chat' })}>Start in Chat</PixelButton>
          </PixelPanel>
        )
        : data.topPicks.length === 0
          ? (
            <PixelPanel title="No picks right now" tone="glass">
              <p className="small" style={{ marginTop: 0 }}>Nothing open fits you well enough to recommend. That is not a bug: roles below your level, in a different field, or with your dealbreakers are hidden. Add skills or loosen something in your profile, or look at what was hidden.</p>
              <div className="row">
                <PixelButton size="sm" onClick={() => setSp({ tab: 'explore' })}>Open Explore (see what was hidden)</PixelButton>
                <PixelButton size="sm" variant="secondary" onClick={() => setSp({ tab: 'chat' })}>Edit my profile</PixelButton>
              </div>
            </PixelPanel>
          )
          : (
          <PixelPanel title={data.newForYou > 0 ? `${data.newForYou} new for you` : 'Top picks for you'} tone="glass">
            <ul className="list">
              {data.topPicks.map((i) => (
                <li key={i.job.id}>
                  <button type="button" className="xp__row" onClick={() => setSp({ review: i.job.id })}>
                    <b>{i.job.title}</b>
                    <small>{i.job.company} · {i.job.location} · {i.fit} {Math.round(i.score)}%{i.salary ? ` · ${formatRange(i.salary.min, i.salary.max, i.salary.currency)}${i.salary.estimated ? ' (est.)' : ''}` : ''}</small>
                  </button>
                </li>
              ))}
              {outside.map((i) => (
                <li key={i.job.id} className="hc-explore">
                  <button type="button" className="xp__row" onClick={() => setSp({ review: i.job.id })}>
                    <b>{i.job.title}</b>
                    <small>{i.job.company} · {i.job.location} · {i.fit} {Math.round(i.score)}%</small>
                  </button>
                  <p className="hc-explore__why small"><PixelTag tone="info">Outside your usual</PixelTag> <span>shown because Exploration is on.</span> <Link to="/humpty?tab=settings">Change it in Settings</Link></p>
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

      {data.ready && !network && (
        <PixelPanel title="Employers cannot find you yet" tone="cream">
          <p className="small" style={{ marginTop: 0 }}>Right now Humpty only matches you to jobs. If you want employers to be able to ask to meet you, switch it on. You approve every intro, and nothing is shared before your yes.</p>
          <PixelButton size="sm" onClick={() => onNetwork(true)}>{OPT_IN_LABEL}</PixelButton>
        </PixelPanel>
      )}
    </div>
  );
}
