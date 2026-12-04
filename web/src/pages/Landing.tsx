import { useState } from 'react';
import { Link } from 'react-router-dom';
import { HeroScene } from './landing/HeroScene';
import type { HeroVariant } from './landing/HeroScene';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import { PixelTag } from '../pixel/ui/PixelTag';
import { PixelButton } from '../pixel/ui/PixelButton';
import { WhySwitch } from './landing/WhySwitch';

const VARIANT_KEY = 'hd.hero';
const LABEL: Record<HeroVariant, string> = {
  night: 'Pixel scene: a night office with a moon window. Humpty and Dumpty stand at a desk with a lamp and a floating envelope between them.',
  day: 'Pixel scene: Humpty waves from a brick wall beside an apple tree. Dumpty stands on the lawn below.',
};

function storedVariant(): HeroVariant {
  try {
    return localStorage.getItem(VARIANT_KEY) === 'day' ? 'day' : 'night';
  } catch {
    return 'night';
  }
}

export function Landing() {
  const [variant, setVariant] = useState<HeroVariant>(storedVariant);
  const flip = () => {
    const next: HeroVariant = variant === 'night' ? 'day' : 'night';
    setVariant(next);
    try {
      localStorage.setItem(VARIANT_KEY, next);
    } catch {
      /* private mode: the choice just lasts for this visit */
    }
  };
  return (
    <>
      <section className={`night night--${variant}`} aria-labelledby="hero-title">
        <HeroScene variant={variant} label={LABEL[variant]} />
        <div className="night__copy">
          <h1 id="hero-title">Put your career back together again.</h1>
          <p className="night__lead">
            <strong>Humpty</strong> works your side of the table. <strong>Dumpty</strong> works the employer&apos;s. They meet in the middle, and nobody gets contacted until you say yes.
          </p>
          <div className="row">
            <Link to="/signup?role=candidate"><PixelButton>I&apos;m looking for a job</PixelButton></Link>
            <Link to="/signup?role=company"><PixelButton variant="secondary">I&apos;m hiring</PixelButton></Link>
          </div>
          <div className="chips">
            <PixelTag tone="warn">Open source · MIT</PixelTag>
            <PixelTag tone="info">Pay as stated or labelled estimate</PixelTag>
          </div>
          <PixelButton variant="ghost" size="sm" className="night__toggle" aria-pressed={variant === 'day'} onClick={flip}>
            {variant === 'day' ? 'Switch to night' : 'Switch to daylight'}
          </PixelButton>
        </div>
        <aside className="night__ask" aria-labelledby="ask-title">
          <h2 id="ask-title">Dumpty asks to meet you</h2>
          <p className="night__demo">EXAMPLE, FICTIONAL DATA</p>
          <p>Frontend Engineer, Larkspur Labs. Fit: Strong. Pay £58k to £66k, as stated by the employer. Your contact details stay hidden until you say yes.</p>
          <div className="chips"><PixelTag tone="good">Say yes</PixelTag><PixelTag>Not now</PixelTag></div>
        </aside>
      </section>

      <WhySwitch />

      <PixelPanel titleAs="h2" title="How it works" tone="glass" className="section-gap">
        <ol className="steps">
          <li><h3>Talk it out</h3><p>Humpty interviews you by voice or text: role, skills, goals, dealbreakers, pay. Dumpty does the same for a role: must-haves, signals, anti-signals, the pitch.</p></li>
          <li><h3>Get matched</h3><p>Transparent scoring: every match shows its reasons and gaps. Fit labels (Excellent, Strong, Good, Partial) instead of fake precision. Names are never read by the matcher.</p></li>
          <li><h3>Say yes first</h3><p>Dumpty can request an intro. Humpty asks the candidate. Contact details are shared only after a yes. Declines are polite and final.</p></li>
        </ol>
      </PixelPanel>

      <div className="grid-3 section-gap">
        <PixelPanel titleAs="h2" title="For candidates" tone="cream">
          <ul className="reasons">
            <li>Mock interviews with feedback</li>
            <li>Salary benchmark from real postings</li>
            <li>Job tracker + upvote/downvote learning</li>
            <li>Opt in to be found, or stay private</li>
          </ul>
        </PixelPanel>
        <PixelPanel titleAs="h2" title="For hiring" tone="cream">
          <ul className="reasons">
            <li>Brief with version history and restore</li>
            <li>Shortlist with evidence per criterion</li>
            <li>Save / pass teaches the ranking</li>
            <li>Blind mode + fairness check</li>
            <li>Pipeline board and webhooks</li>
          </ul>
        </PixelPanel>
        <PixelPanel titleAs="h2" title="Built to be hacked" tone="cream">
          <ul className="reasons">
            <li>Hono + SQLite + Node 24, no build step on the server</li>
            <li>Works with Ollama or any OpenAI-compatible server</li>
            <li>Silero VAD, Whisper, Kokoro in the browser</li>
            <li><Link to="/docs">Read the architecture</Link></li>
          </ul>
        </PixelPanel>
      </div>
    </>
  );
}
