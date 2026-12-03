import { useCallback, useEffect, useState } from 'react';
import type { CandidateProfile, ChatMessage } from '../../../shared/types';
import { api } from '../api';
import { AgentChatPanel } from '../components/AgentChatPanel';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import { IntrosTab, MatchesTab, MockTab, ProfileCard, SalaryTab, TrackerTab } from './humpty/tabs';

type Tab = 'chat' | 'matches' | 'tracker' | 'intros' | 'mock' | 'salary';
const TABS: Array<[Tab, string]> = [['chat', 'Chat'], ['matches', 'Jobs'], ['tracker', 'Tracker'], ['intros', 'Intros'], ['mock', 'Mock interview'], ['salary', 'Salary']];

export function HumptyApp() {
  const [tab, setTab] = useState<Tab>('chat');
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

  return (
    <>
      <div className="tabbar" role="tablist" aria-label="Humpty sections">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>
      {tab === 'chat' && (
        <div className="grid-2">
          <PixelPanel title="Humpty" tone="glass">
            <AgentChatPanel
              who="humpty" path="/api/humpty/chat" initial={init.messages}
              placeholder="Type, or press Talk to speak"
              onEvent={(e) => { if (e.type === 'profile') setProfile(e.profile); }}
              onReplyDone={bump}
            />
          </PixelPanel>
          <PixelPanel title="Your profile" tone="cream">
            <ProfileCard profile={profile} networkOptIn={network} onNetwork={toggleNetwork} />
          </PixelPanel>
        </div>
      )}
      {tab === 'matches' && <PixelPanel title="Jobs for you" tone="glass"><MatchesTab refreshKey={tick} /></PixelPanel>}
      {tab === 'tracker' && <PixelPanel title="Tracker" tone="glass"><TrackerTab refreshKey={tick} /></PixelPanel>}
      {tab === 'intros' && <PixelPanel title="Introductions" tone="glass"><IntrosTab refreshKey={tick} /></PixelPanel>}
      {tab === 'mock' && <PixelPanel title="Mock interview" tone="glass"><MockTab /></PixelPanel>}
      {tab === 'salary' && <PixelPanel title="Salary check" tone="glass"><SalaryTab /></PixelPanel>}
    </>
  );
}
