/**
 * Everything the game remembers between visits, in one versioned record under
 * one key, so it can sync to an account one day. Pure: the page hands it the
 * browser's storage, tests hand it a map. Storage that refuses (private
 * windows) costs nothing but the memory.
 */

export interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export interface SaveData {
  v: 1;
  /** When it was last written, ms since the epoch; 0 for never. */
  updated: number;
  medals: string[];
  /** Best times, in seconds. */
  best: { trial?: number; hyrox?: number };
}

export interface Save {
  read(): SaveData;
  write(change: (d: SaveData) => void): void;
}

const KEY = "life.save";
const fresh = (): SaveData => ({ v: 1, updated: 0, medals: [], best: {} });
const time = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);
// medal 1 moved from the family shrine to the sunken lounge
const medalId = (id: string) => (id === "shrine" ? "lounge" : id);

function parse(raw: string): SaveData | null {
  const d = JSON.parse(raw);
  if (!d || d.v !== 1 || !Array.isArray(d.medals) || !d.best || typeof d.best !== "object") return null;
  const out = fresh();
  out.updated = time(d.updated) ?? 0;
  out.medals = d.medals.filter((id: unknown) => typeof id === "string").map(medalId);
  if (time(d.best.trial)) out.best.trial = d.best.trial;
  if (time(d.best.hyrox)) out.best.hyrox = d.best.hyrox;
  return out;
}

/** What the game kept before this module: three keys of its own. */
function legacy(store: Store): SaveData {
  const out = fresh();
  const each = (f: () => void) => {
    try {
      f();
    } catch {
      // that one is lost; the others still carry over
    }
  };
  each(() => {
    const ids = JSON.parse(store.getItem("life.medals") ?? "[]");
    if (Array.isArray(ids)) out.medals = ids.filter((id) => typeof id === "string").map(medalId);
  });
  each(() => {
    const v = time(parseFloat(store.getItem("life.trial.best") ?? ""));
    if (v) out.best.trial = v;
  });
  each(() => {
    const v = time(parseFloat(store.getItem("life.hyrox.best") ?? ""));
    if (v) out.best.hyrox = v;
  });
  return out;
}

export function createSave(store: Store | null, now: () => number = Date.now): Save {
  let data = fresh();
  try {
    const raw = store?.getItem(KEY);
    if (raw != null) data = parse(raw) ?? fresh();
    else if (store) data = legacy(store);
  } catch {
    // a broken record, or storage refused: start fresh
  }
  return {
    read: () => data,
    write(change) {
      change(data);
      data.updated = now();
      try {
        store?.setItem(KEY, JSON.stringify(data));
      } catch {
        // kept for this visit only
      }
    },
  };
}
