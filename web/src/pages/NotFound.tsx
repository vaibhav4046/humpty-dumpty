import { Link } from 'react-router-dom';
import { Sprite } from '../pixel';
import { PixelButton } from '../pixel/ui/PixelButton';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import { useAuth } from '../auth';

/** Unknown URL. Deliberately not the marketing page. */
export function NotFound() {
  const { user } = useAuth();
  const home = user ? (user.role === 'candidate' ? '/humpty' : '/dumpty') : '/';
  return (
    <PixelPanel title="Error 404" titleAs="p" tone="glass" className="notfound">
      <div className="notfound__row">
        <Sprite who="humpty" scale={5} state="idle" label="Humpty looking lost" />
        <div className="stack">
          <h1 className="notfound__h1">Nothing lives at this address.</h1>
          <p>The page may have moved, or the link has a typo. Humpty has had a fall before, so he is sympathetic.</p>
          <div className="row"><Link to={home}><PixelButton>{user ? 'Back to your page' : 'Back to the home page'}</PixelButton></Link></div>
        </div>
      </div>
    </PixelPanel>
  );
}
