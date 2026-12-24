// Turns a settled question into words.

// Which way you bet, and why. Your bet pulls the odds from Polaris's chance to yours, so
// saying more than Polaris is a bet on yes, even when your chance is under 50%.
export function describeBet({ you, polaris }) {
  if (you.cost === 0) return '';
  return you.chance > polaris.chance
    ? 'You said more than Polaris, so you bet on yes.'
    : 'You said less than Polaris, so you bet on no.';
}
