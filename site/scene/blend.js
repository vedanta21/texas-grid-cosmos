// Which readings to show at a minute, and how far the clouds have drifted.
//
// A reading arrives when its hour begins. From then on the scene blends into it from the one
// before, and is done after BLEND_MINUTES. It can't begin earlier, because that would show weather
// nobody can know yet. Everything here depends only on the minute and on readings that have
// arrived, so the same minute always gives the same picture.

export const BLEND_MINUTES = 50;

// Starts and ends gently, so the weather never jerks
const soft = (share) => share ** 3 * (share * (share * 6 - 15) + 10);
const between0and1 = (value) => Math.min(1, Math.max(0, value));

// hours is how many readings have arrived.
export function blendAt(minute, hours) {
  const to = Math.min(Math.max(0, Math.floor(minute / 60)), hours - 1);
  if (to === 0) return { from: 0, to: 0, share: 1 }; // nothing came before midnight
  return { from: to - 1, to, share: soft(between0and1((minute - to * 60) / BLEND_MINUTES)) };
}

// With reduced motion nothing moves within an hour: the newest reading, all at once.
export const heldAt = (minute, hours) => {
  const to = Math.min(Math.max(0, Math.floor(minute / 60)), hours - 1);
  return { from: to, to, share: 1 };
};

// How many of an hour's first minutes count for its own reading, if each counts as much as the
// blend has got to by then. The other minutes count for the reading before.
function minutesOfNew(minutes) {
  const share = between0and1(minutes / BLEND_MINUTES);
  return BLEND_MINUTES * share ** 4 * (share * (share - 3) + 2.5) + Math.max(0, minutes - BLEND_MINUTES);
}

// How far something drifting with the wind has come since midnight. speeds[hour] is the wind in
// each reading, and only those up to this hour are looked at. Before midnight there's no reading,
// so the first one stands in.
export function driftSince(minute, speeds) {
  if (minute <= 0) return speeds[0] * minute;
  let way = 0;
  for (let hour = 0; hour * 60 < minute; hour++) {
    const passed = Math.min(60, minute - hour * 60);
    const newer = minutesOfNew(passed);
    way += speeds[Math.max(0, hour - 1)] * (passed - newer) + speeds[hour] * newer;
  }
  return way;
}
