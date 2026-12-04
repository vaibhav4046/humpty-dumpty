import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelTag } from '../../pixel/ui/PixelTag';
import '../../styles/candidate.css';
import { DISCOVERABLE_OFF, DISCOVERABLE_ON, OPT_IN_LABEL } from './profileLogic';

/** Says plainly whether employers can find you, with the one button that changes it. */
export function DiscoverToggle({ on, onChange }: { on: boolean; onChange(v: boolean): void }) {
  return (
    <div className={`hc-discover${on ? ' hc-discover--on' : ''}`} role="status" aria-label="Discoverability">
      <div className="row">
        <PixelTag tone={on ? 'good' : 'warn'}>{on ? 'Discoverable' : 'Not discoverable'}</PixelTag>
        <span className="small">{on ? DISCOVERABLE_ON : DISCOVERABLE_OFF}</span>
      </div>
      <div className="row">
        {on
          ? <PixelButton size="sm" variant="secondary" onClick={() => onChange(false)}>Hide me from employers</PixelButton>
          : <PixelButton size="sm" onClick={() => onChange(true)}>{OPT_IN_LABEL}</PixelButton>}
      </div>
    </div>
  );
}

/** Shown under the chat once Humpty has asked everything: the explicit, final opt-in question. */
export function OptInOffer({ onChange }: { onChange(v: boolean): void }) {
  return (
    <div className="hc-offer" role="group" aria-label="Employers finding you">
      <p className="small" style={{ margin: 0 }}><strong>One last question.</strong> Do you want employers to be able to find you? You still approve every intro, and nothing is shared until you say yes.</p>
      <div className="row">
        <PixelButton size="sm" onClick={() => onChange(true)}>{OPT_IN_LABEL}</PixelButton>
      </div>
    </div>
  );
}
