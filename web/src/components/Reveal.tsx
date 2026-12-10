// The reveal moment: a wrapped gift box. Tap to untie the ribbon, the lid
// lifts and a gift tag with your recipient's name slides out.
import { useState } from 'react';
import { Avatar, Emoji } from '../ui';
import { burst } from './confetti';

export function Reveal({ name, emoji, bg, sticker, onRevealed, onContinue }: {
  name: string; emoji: string | null; bg?: string | null; sticker?: string | null; onRevealed: () => void; onContinue: () => void;
}) {
  const [stage, setStage] = useState<'wrapped' | 'opening' | 'open'>('wrapped');

  function open() {
    if (stage !== 'wrapped') return;
    setStage('opening');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => {
      setStage('open');
      burst();
      onRevealed();
    }, reduced ? 0 : 900);
  }

  return (
    <div className={`reveal reveal-${stage}`}>
      {stage !== 'open' ? (
        <button className="present" onClick={open} aria-label="Unwrap to see who you are gifting">
          <span className="present-lid"><span className="present-bow" /></span>
          <span className="present-box" />
          <span className="present-ribbon-v" />
          <span className="present-hint">{stage === 'wrapped' ? 'Tap to unwrap' : 'Unwrapping…'}</span>
        </button>
      ) : (
        <div className="reveal-tag" role="status">
          <span className="tag-hole" aria-hidden />
          <span className="reveal-to">You’re gifting</span>
          <Avatar name={name} emoji={emoji} bg={bg} sticker={sticker} size="xl" />
          <strong className="reveal-name">{name}</strong>
          <span className="reveal-shh"><Emoji e="🤫" /> Keep it secret!</span>
          <button className="btn btn-primary btn-small reveal-continue" onClick={onContinue}>
            See {name.split(' ')[0]}’s wishlist →
          </button>
        </div>
      )}
    </div>
  );
}
