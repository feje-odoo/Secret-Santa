import { Link } from '../router';
import { Empty } from '../ui';

export function NotFound() {
  return (
    <div className="narrow">
      <Empty icon="🧭" title="This page wandered off">
        <p>The link may be old or mistyped.</p>
        <Link to="/" className="btn btn-primary">Back to the start</Link>
      </Empty>
    </div>
  );
}
