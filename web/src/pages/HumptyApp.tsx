import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { CandidateProfile, ChatEvent, ChatMessage, HeardChange } from '../../../shared/types';
import { api } from '../api';
import { candidateApi } from '../api.candidate';
import { AgentChatPanel } from '../components/AgentChatPanel';
import { BrainNote } from '../components/BrainNote';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import '../styles/candidate.css';
import { CvImport } from './humpty/CvImport';
import { DiscoverToggle, OptInOffer } from './humpty/Discoverable';
import { Explore } from './humpty/Explore';
import { HeardStrip } from './humpty/HeardStrip';
import { Home } from './humpty/Home';
import { IntrosTab, usePendingIntros } from './humpty/Intros';
import { MockTab } from './humpty/Mock';
import { ProfileEditor } from './humpty/ProfileEditor';
import { SettingsTab } from './humpty/Settings';
import { SalaryTab, TrackerTab } from './humpty/tabs';
import { Welcome } from './humpty/Welcome';

type Tab = 'home' | 'explore' | 'chat' | 'tracker' | 'intros' | 'mock' | 'salary' | 'settings';
const TABS: Array<[Tab, string]> = [['home', 'Home'], ['explore', 'Explore'], ['chat', 'Chat'], ['tracker', 'Tracker'], ['intros', 'Intros'], ['mock', 'Mock interview'], ['salary', 'Salary'], ['settings', 'Settings']];
const isTab = (s: string | null): s is Tab => TABS.some(([k]) => k === s);

export function HumptyApp() {
  const [sp, setSp] = useSearchParams();
  const [init, setInit] = useState<{ messages: ChatMessage[]; profile: CandidateProfile; networkOptIn: boolean } | null>(null);
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [missing, setMissing] = useState<string[] | null>(null);
  const [network, setNetwork] = useState(false);
  const [tick, setTick] = useState(0);
  const [error, setError] = useState('');
  const [heard, setHeard] = useState<{ key: number; changes: HeardChange[] } | null>(null);
  const gotHeard = useRef(false);
  const heardKey = useRef(0);
  const { summary } = usePendingIntros(tick);

  useEffect(() => {
    api.humpty.history().then((h) => { setInit(h); setProfile(h.profile); setNetwork(h.networkOptIn); }).catch((e: Error) => setError(e.message));
  }, []);

  const bump = useCallback(() => setTick((t) => t + 1), []);
  // an empty PATCH changes nothing and returns what Humpty still needs to ask (the completeness explanation)
  const refreshMissing = useCallback(() => { candidateApi.patchProfile({}).then((r) => setMissing(r.missing)).catch(() => undefined); }, []);
  useEffect(() => { refreshMissing(); }, [refreshMissing]);

  const toggleNetwork = (v: boolean) => { setNetwork(v); void api.humpty.setNetwork(v).catch(() => setNetwork(!v)); };
  const saved = (p: CandidateProfile, m: string[]) => { setProfile(p); setMissing(m); bump(); };

  const onChatEvent = (e: ChatEvent) => {
    if (e.type === 'profile') setProfile(e.profile);
    else if (e.type === 'delta' && gotHeard.current) { gotHeard.current = false; setHeard(null); }
    else if (e.type === 'heard') { gotHeard.current = true; setHeard({ key: ++heardKey.current, changes: e.changes }); }
    else if (e.type === 'done' && e.heard && !gotHeard.current) { gotHeard.current = true; setHeard({ key: ++heardKey.current, changes: e.heard }); }
  };

  if (error) return <p className="err" role="alert">{error}</p>;
  if (!init || !profile) return <p className="app-loading">Waking Humpty…</p>;

  // The URL is the source of truth, so a role can be shared as ?review=<id> and Back works.
  const requested = sp.get('tab');
  const tab: Tab = sp.get('review') ? 'explore' : isTab(requested) ? requested : profile.completeness >= 0.4 ? 'home' : 'chat';
  const go = (t: Tab) => setSp(t === 'home' ? {} : { tab: t });
  const pending = summary?.pendingIntros ?? 0;

  return (
    <div className="hc">
      <div className="tabbar" role="tablist" aria-label="Humpty sections">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => go(k)}>
            {label}
            {k === 'intros' && pending > 0 && <span className="hc-badge" data-testid="intros-badge">{pending}<span className="px-sr-only"> waiting for your answer</span></span>}
          </button>
        ))}
      </div>
      {tab === 'home' && <Home pending={summary} network={network} onNetwork={toggleNetwork} />}
      {tab === 'explore' && <PixelPanel title="Explore" tone="glass"><Explore onTracked={bump} /></PixelPanel>}
      {tab === 'chat' && (
        <div className="stack">
          <DiscoverToggle on={network} onChange={toggleNetwork} />
          <Welcome profile={profile} network={network} />
          <div className="grid-2">
            <PixelPanel title="Humpty" tone="glass">
              <BrainNote />
              <AgentChatPanel
                who="humpty" path="/api/humpty/chat" initial={init.messages}
                placeholder="Type, or press Talk to speak"
                onEvent={onChatEvent}
                onReplyDone={() => { bump(); refreshMissing(); }}
                belowLog={(
                  <>
                    {heard && <HeardStrip key={heard.key} changes={heard.changes} onProfile={saved} />}
                    {missing?.length === 0 && !network && <OptInOffer onChange={toggleNetwork} />}
                  </>
                )}
              />
            </PixelPanel>
            <div className="stack">
              <PixelPanel title="Your profile" tone="cream">
                <ProfileEditor profile={profile} missing={missing} onSaved={saved} />
              </PixelPanel>
              <CvImport profile={profile} onApplied={(p) => { setProfile(p); bump(); refreshMissing(); }} />
            </div>
          </div>
        </div>
      )}
      {tab === 'tracker' && <PixelPanel title="Tracker" tone="glass"><TrackerTab refreshKey={tick} /></PixelPanel>}
      {tab === 'intros' && <PixelPanel title="Introductions" tone="glass"><IntrosTab refreshKey={tick} network={network} onNetwork={toggleNetwork} onChanged={bump} /><p className="small muted"><Link to="/humpty/privacy">Requests from other servers, your privacy choices and the decisions made about you</Link></p></PixelPanel>}
      {tab === 'mock' && <PixelPanel title="Mock interview" tone="glass"><MockTab /></PixelPanel>}
      {tab === 'salary' && <PixelPanel title="Salary check" tone="glass"><SalaryTab /></PixelPanel>}
      {tab === 'settings' && <SettingsTab />}
    </div>
  );
}
