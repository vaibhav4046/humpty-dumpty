import { Link } from 'react-router-dom';
import { PixelPanel } from '../../pixel/ui/PixelPanel';
import { PixelTabs } from '../../pixel/ui/PixelTabs';
import { useIsAdmin } from '../../hooks/useIsAdmin';
import '../../styles/candidate.css';
import '../../styles/trust.css';
import { ClaimReviews } from './ClaimReviews';
import { FederationAdmin } from './FederationAdmin';
import { HealthTab } from './HealthTab';

/** /admin: only the server admin gets past the gate. The server refuses every admin call from anyone else as well. */
export function AdminPage() {
  const admin = useIsAdmin();
  if (admin === null) return <p className="app-loading" role="status">Checking your access…</p>;
  if (!admin) {
    return (
      <div className="stack" style={{ maxWidth: 560, margin: '0 auto' }}>
        <PixelPanel title="Admin only" tone="glass">
          <p>This area is for the person who runs this server. Your account does not have that role.</p>
          <p className="small"><Link to="/account">Back to your account</Link></p>
        </PixelPanel>
      </div>
    );
  }
  return (
    <div className="stack trust">
      <PixelPanel title="Server admin" tone="glass">
        <PixelTabs
          label="Admin sections"
          tabs={[
            { id: 'claims', label: 'Claim reviews', content: <ClaimReviews /> },
            { id: 'federation', label: 'Federation', content: <FederationAdmin /> },
            { id: 'health', label: 'Health', content: <HealthTab /> },
          ]}
        />
      </PixelPanel>
    </div>
  );
}
