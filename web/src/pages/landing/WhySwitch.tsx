import { Link } from 'react-router-dom';
import { PixelPanel } from '../../pixel/ui/PixelPanel';
import { PixelTag } from '../../pixel/ui/PixelTag';

/** Four differences that are true of this repository today. No competitor is named and nothing here is a number we cannot show. */
export function WhySwitch() {
  return (
    <section className="why section-gap" aria-labelledby="why-title">
      <h2 id="why-title" className="why__title">Why it is different</h2>
      <div className="why__grid">
        <PixelPanel title="Yours to run, export and delete" titleAs="h3" tone="glass" className="why__lead">
          <p>The code is MIT licensed and self-hostable, so you can read exactly what it does with your data, or run your own copy instead of trusting ours.</p>
          <p>On the Account page you can download everything held about you as one JSON file, and delete your account with your password. No support ticket, no waiting.</p>
          <div className="chips">
            <PixelTag tone="warn">Open source · MIT</PixelTag>
            <PixelTag tone="info">Export + delete on the Account page</PixelTag>
          </div>
        </PixelPanel>
        <div className="why__side">
          <PixelPanel title="Your voice stays put" titleAs="h3" tone="dark">
            <p>Speak or type. This app never records your audio and never uploads it, and the voice models run in your browser. If you choose your browser&apos;s built-in speech option instead, that part is your browser vendor&apos;s service.</p>
          </PixelPanel>
          <PixelPanel title="No intro without your yes" titleAs="h3" tone="cream">
            <p>An employer can ask to meet you. Your contact details stay hidden until you say yes, and a no is final.</p>
          </PixelPanel>
          <PixelPanel title="Pay and reasons, not just a score" titleAs="h3" tone="ivory">
            <p>Pay is shown as the employer stated it or marked as an estimate, never one dressed up as the other. Every match lists its reasons and its gaps.</p>
            <p className="small"><Link to="/docs">See how matching is scored</Link></p>
          </PixelPanel>
        </div>
      </div>
    </section>
  );
}
