// Pick a character, a background and a sticker, with a live preview.
import { useState } from 'react';
import { AVATAR_BACKGROUNDS, AVATAR_GROUPS, AVATAR_STICKERS, surpriseAvatar } from '../avatars';
import { Avatar, Emoji } from '../ui';

export type AvatarChoice = { emoji: string | null; bg: string | null; sticker: string | null };

export function AvatarPicker({ name, value, onChange }: { name: string; value: AvatarChoice; onChange: (v: AvatarChoice) => void }) {
  const [tab, setTab] = useState(() => Math.max(0, AVATAR_GROUPS.findIndex((g) => value.emoji && g.emojis.includes(value.emoji))));
  const set = (patch: Partial<AvatarChoice>) => onChange({ ...value, ...patch });

  return (
    <div className="avatar-picker">
      <div className="avatar-preview">
        <Avatar name={name || '?'} emoji={value.emoji} bg={value.bg} sticker={value.sticker} size="xl" />
        <button type="button" className="btn btn-secondary btn-small" onClick={() => {
          const s = surpriseAvatar();
          setTab(Math.max(0, AVATAR_GROUPS.findIndex((g) => g.emojis.includes(s.emoji))));
          onChange(s);
        }}>
          <Emoji e="🎲" /> Surprise me
        </button>
      </div>

      <div className="avatar-options">
        <fieldset className="picker-set">
          <legend>Character</legend>
          <div className="picker-tabs" role="tablist" aria-label="Character type">
            {AVATAR_GROUPS.map((g, i) => (
              <button key={g.label} type="button" role="tab" aria-selected={tab === i} onClick={() => setTab(i)}>{g.label}</button>
            ))}
          </div>
          <div className="emoji-grid" role="tabpanel">
            <button type="button" className={`emoji-choice${value.emoji === null ? ' selected' : ''}`}
              onClick={() => set({ emoji: null })} aria-pressed={value.emoji === null} aria-label="Use my initial">
              {(name || '?').trim().charAt(0).toUpperCase() || 'Aa'}
            </button>
            {AVATAR_GROUPS[tab].emojis.map((a) => (
              <button key={a} type="button" className={`emoji-choice${value.emoji === a ? ' selected' : ''}`}
                onClick={() => set({ emoji: a })} aria-pressed={value.emoji === a}>
                <Emoji e={a} label={a} />
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="picker-set">
          <legend>Background</legend>
          <div className="swatches">
            <button type="button" className={`swatch swatch-none${value.bg === null ? ' selected' : ''}`}
              onClick={() => set({ bg: null })} aria-pressed={value.bg === null} title="Plain" aria-label="Plain background" />
            {AVATAR_BACKGROUNDS.map((b) => (
              <button key={b.key} type="button" className={`swatch avatar-bg-${b.key}${value.bg === b.key ? ' selected' : ''}`}
                onClick={() => set({ bg: b.key })} aria-pressed={value.bg === b.key} title={b.label} aria-label={b.label} />
            ))}
          </div>
        </fieldset>

        <fieldset className="picker-set">
          <legend>Sticker</legend>
          <div className="emoji-grid emoji-grid-sm">
            <button type="button" className={`emoji-choice${value.sticker === null ? ' selected' : ''}`}
              onClick={() => set({ sticker: null })} aria-pressed={value.sticker === null} aria-label="No sticker">
              <span className="none-mark" aria-hidden>∅</span>
            </button>
            {AVATAR_STICKERS.map((st) => (
              <button key={st} type="button" className={`emoji-choice${value.sticker === st ? ' selected' : ''}`}
                onClick={() => set({ sticker: st })} aria-pressed={value.sticker === st}>
                <Emoji e={st} label={st} />
              </button>
            ))}
          </div>
        </fieldset>
      </div>
    </div>
  );
}
