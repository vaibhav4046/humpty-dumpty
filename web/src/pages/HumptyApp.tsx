import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { CandidateProfile, ChatMessage } from '../../../shared/types';
import { api } from '../api';
import { AgentChatPanel } from '../components/AgentChatPanel';
import { BrainNote } from '../components/BrainNote';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import { CvImport } from './humpty/CvImport';
import { Explore } from './humpty/Explore';
import { Home } from './humpty/Home';
import { IntrosTab, MockTab, ProfileCard, SalaryTab, TrackerTab } from './humpty/tabs';

type Tab = 'home' | 'explore' | 'chat' | 'tracker' | 'intros' | 'mock' | 'salary';
const TABS: Array<[Tab, string]> = [['home', 'Home'], ['explore', 'Explore'], ['chat', 'Chat'], ['tracker', 'Tracker'], ['intros', 'Intros'], ['mock', 'Mock interview'], ['salary', 'Salary']];
const isTab = (s: string | null): s is Tab => TABS.some(([k]) => k === s);

export function HumptyApp() {
  const [sp, setSp] = useSearchParams();
  const [init, setInit] = useState<{ messages: ChatMessage[]; profile: CandidateProfile; networkOptIn: boolean } | null>(null);
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [network, setNetwork] = useState(false);
  const [tick, setTick] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    api.humpty.history().then((h) => { setInit(h); setProfile(h.profile); setNetwork(h.networkOptIn); }).catch((e: Error) => setError(e.message));
  }, []);

  const bump = useCallback(() => setTick((t) => t + 1), []);
  const toggleNetwork = (v: boolean) => { setNetwork(v); void api.humpty.setNetwork(v).catch(() => setNetwork(!v)); };

  if (error) return <p className="err" role="alert">{error}</p>;
  if (!init || !profile) return <p className="app-loading">Waking Humpty…</p>;

  // The URL is the source of truth, so a role can be shared as ?review=<id> and Back works.
  const requested = sp.get('tab');
  const tab: Tab = sp.get('review') ? 'explore' : isTab(requested) ? requested : profile.completeness >= 0.4 ? 'home' : 'chat';
  const go = (t: Tab) => setSp(t === 'home' ? {} : { tab: t });

  return (
    <>
      <div className="tabbar" role="tablist" aria-label="Humpty sections">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => go(k)}>{label}</button>
        ))}
      </div>
      {tab === 'home' && <Home />}
      {tab === 'explore' && <PixelPanel title="Explore" tone="glass"><Explore onTracked={bump} /></PixelPanel>}
      {tab === 'chat' && (
        <div className="grid-2">
          <PixelPanel title="Humpty" tone="glass">
            <BrainNote />
            <AgentChatPanel
              who="humpty" path="/api/humpty/chat" initial={init.messages}
              placeholder="Type, or press Talk to speak"
              onEvent={(e) => { if (e.type === 'profile') setProfile(e.profile); }}
              onReplyDone={bump}
            />
          </PixelPanel>
          <div className="stack">
            <PixelPanel title="Your profile" tone="cream">
              <ProfileCard profile={profile} networkOptIn={network} onNetwork={toggleNetwork} />
            </PixelPanel>
            <CvImport onApplied={(p) => { setProfile(p); bump(); }} />
          </div>
        </div>
      )}
      {tab === 'tracker' && <PixelPanel title="Tracker" tone="glass"><TrackerTab refreshKey={tick} /></PixelPanel>}
      {tab === 'intros' && <PixelPanel title="Introductions" tone="glass"><IntrosTab refreshKey={tick} /></PixelPanel>}
      {tab === 'mock' && <PixelPanel title="Mock interview" tone="glass"><MockTab /></PixelPanel>}
      {tab === 'salary' && <PixelPanel title="Salary check" tone="glass"><SalaryTab /></PixelPanel>}
    </>
  );
}
