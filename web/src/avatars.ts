// Avatar choices: a character, a background and an optional sticker.
// Backgrounds are keys the server stores as-is (lowercase, hyphens); the
// colours live in styles.css as .avatar-bg-<key>.

export const AVATAR_GROUPS: { label: string; emojis: string[] }[] = [
  { label: 'Winter friends', emojis: ['🦌', '⛄', '🐧', '🦊', '🐻‍❄️', '🦉', '🐿️', '🐰', '🐱', '🐶', '🦔', '🐼', '🐨', '🦭'] },
  { label: 'Festive', emojis: ['🎅', '🤶', '🧝', '🎄', '🎁', '⭐', '🔔', '🕯️', '🧦', '❄️', '🌟', '🪅'] },
  { label: 'Treats', emojis: ['🍪', '🍫', '🧁', '🍩', '🥧', '🍭', '☕', '🍊', '🥨', '🍰', '🍬', '🫖'] },
  { label: 'Just for fun', emojis: ['😎', '🤓', '🥳', '😇', '🤖', '👻', '🦄', '🐉', '🚀', '🎸', '🎮', '🌮'] },
];

export const AVATARS = AVATAR_GROUPS.flatMap((g) => g.emojis);

export const AVATAR_BACKGROUNDS: { key: string; label: string }[] = [
  { key: 'snow', label: 'Snow' },
  { key: 'berry', label: 'Cranberry' },
  { key: 'pine', label: 'Pine' },
  { key: 'gold', label: 'Gold foil' },
  { key: 'sky', label: 'Winter sky' },
  { key: 'plum', label: 'Sugar plum' },
  { key: 'cocoa', label: 'Hot cocoa' },
  { key: 'mint', label: 'Peppermint' },
  { key: 'night', label: 'Silent night' },
  { key: 'candy', label: 'Candy cane' },
  { key: 'plaid', label: 'Cosy plaid' },
  { key: 'aurora', label: 'Northern lights' },
  { key: 'holly', label: 'Holly' },
  { key: 'gingerbread', label: 'Gingerbread' },
  { key: 'tree', label: 'Christmas tree' },
  { key: 'lights', label: 'Fairy lights' },
  { key: 'wrapping', label: 'Wrapping paper' },
  { key: 'fireside', label: 'By the fire' },
];

export const AVATAR_STICKERS = ['🎀', '✨', '❄️', '🎄', '⭐', '🔔', '🍬', '🎅', '🧣', '☕', '💝', '🌟'];

const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

export function surpriseAvatar() {
  return {
    emoji: pick(AVATARS),
    bg: pick(AVATAR_BACKGROUNDS).key,
    sticker: Math.random() < 0.7 ? pick(AVATAR_STICKERS) : null,
  };
}
