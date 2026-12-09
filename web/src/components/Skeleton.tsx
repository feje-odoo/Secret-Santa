// Placeholder shapes shown while a page loads for the first time, in the
// layout the page will have, so it doesn't jump when the data arrives.

function Bone({ w = '100%', h = 14, r, className = '' }: { w?: string | number; h?: number; r?: number; className?: string }) {
  return <span className={`bone ${className}`} style={{ width: w, height: h, borderRadius: r }} aria-hidden />;
}

function Loading({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`skeleton ${className}`} role="status" aria-live="polite">
      <span className="sr-only">Loading…</span>
      {children}
    </div>
  );
}

function CardLines({ lines = 3 }: { lines?: number }) {
  return (
    <div className="card skel-card">
      <Bone w="45%" h={20} />
      {Array.from({ length: lines }, (_, i) => <Bone key={i} w={`${90 - i * 12}%`} />)}
    </div>
  );
}

/** The company page: heading, banner, stats and a grid of group cards. */
export function CompanySkeleton() {
  return (
    <Loading className="page">
      <Bone w={120} h={12} />
      <Bone w="55%" h={34} className="skel-gap" />
      <Bone w="70%" />
      <Bone h={110} r={18} className="skel-block" />
      <div className="skel-stats">{[0, 1, 2, 3].map((i) => <Bone key={i} h={64} r={12} />)}</div>
      <div className="skel-grid">{[0, 1, 2, 3].map((i) => <CardLines key={i} />)}</div>
    </Loading>
  );
}

/** My groups: gift tags. */
export function GroupsSkeleton() {
  return (
    <Loading>
      <div className="skel-grid">{[0, 1, 2].map((i) => <CardLines key={i} lines={2} />)}</div>
    </Loading>
  );
}

/** A group: hero, facts, steps, then the main card and the people list. */
export function GroupSkeleton() {
  return (
    <Loading className="page">
      <div className="skel-hero">
        <Bone w={72} h={72} r={20} />
        <div className="skel-hero-text">
          <Bone w={140} h={12} />
          <Bone w="60%" h={34} />
          <Bone w={180} h={22} r={999} />
        </div>
      </div>
      <Bone h={76} r={14} className="skel-block" />
      <div className="skel-stats">{[0, 1, 2, 3].map((i) => <Bone key={i} h={64} r={12} />)}</div>
      <div className="skel-two">
        <div><CardLines lines={5} /><CardLines lines={2} /></div>
        <div><CardLines lines={4} /></div>
      </div>
    </Loading>
  );
}

/** A simple list (updates, devices). */
export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <Loading>
      <div className="skel-list">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="skel-row">
            <Bone w={36} h={36} r={999} />
            <div className="skel-row-text"><Bone w={`${80 - i * 7}%`} /><Bone w="30%" h={11} /></div>
          </div>
        ))}
      </div>
    </Loading>
  );
}

/** A form or a single card (profile, invite preview, edit group). */
export function CardSkeleton({ lines = 4 }: { lines?: number }) {
  return (
    <Loading>
      <CardLines lines={lines} />
    </Loading>
  );
}
