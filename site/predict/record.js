// How often your calls came true, over every game you've played in this browser.
//
// A good forecaster's 70% happens about 7 times in 10. That's called being calibrated, and
// one game is too short to show it, so this counts them all. A call under 50% counts for no:
// 20% yes is the same as 80% no. A call within 5 of 50% is hardly a call, so it's left out.

export const LEVELS = [60, 70, 80, 90]; // what "about 70%" and so on stand for

const NAME = 'texas-grid-cosmos-calls';

const empty = () => LEVELS.map((level) => ({ level, calls: 0, happened: 0 }));

export function addCall(record, { answer, you: { percent } }) {
  const sure = Math.max(percent, 100 - percent);
  const level = Math.min(90, Math.round(sure / 10) * 10); // 95 and above are "about 90" too, and about 50 has no row
  const happened = answer === percent > 50;
  return record.map((row) =>
    row.level === level ? { ...row, calls: row.calls + 1, happened: row.happened + Number(happened) } : row,
  );
}

// Reads a saved record. Anything missing or odd starts it from nothing.
export function readRecord(text) {
  try {
    const record = JSON.parse(text);
    const count = (number, most) => Number.isSafeInteger(number) && number >= 0 && number <= most;
    const good = LEVELS.every((level, i) => {
      const { level: its, calls, happened } = record[i];
      return its === level && count(calls, Infinity) && count(happened, calls);
    });
    if (good && record.length === LEVELS.length) return record;
  } catch {
    // It wasn't something we saved.
  }
  return empty();
}

// Some browsers refuse to store anything, and then even looking throws an error. The record
// is held here instead, and it lasts until the page closes.
let unsaved = null;

export function loadRecord() {
  try {
    return unsaved ?? readRecord(localStorage.getItem(NAME));
  } catch {
    return (unsaved = empty());
  }
}

export function saveRecord(record) {
  try {
    localStorage.setItem(NAME, JSON.stringify(record));
    unsaved = null;
  } catch {
    unsaved = record;
  }
}

export const isSaved = () => unsaved === null;
