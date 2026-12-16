// Persistência local do progresso (localStorage). Sem backend.
export interface SaveData {
  version: 1;
  savedAt: number;
  money: number;
  health: number; armor: number;
  pos: [number, number, number]; heading: number;
  time: number;                     // hora do dia (0-24)
  day: number;
  missionIndex: number;             // próxima missão principal
  missionsDone: string[];
  sideDone: Record<string, number>;
  packages: string[];               // pacotes escondidos coletados
  weapons: Record<string, { owned: boolean; ammo: number; mag: number }>;
  stats: { kills: number; distance: number; stolen: number; maxWanted: number; playTime: number; races: number; fares: number };
  ownedCars: string[];
}
const KEY = 'porto-sereno-save-v1';
export const hasSave = () => !!localStorage.getItem(KEY);
export function readSave(): SaveData | null {
  try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); return s && s.version === 1 ? s : null; } catch { return null; }
}
export function writeSave(d: SaveData) { d.savedAt = Date.now(); localStorage.setItem(KEY, JSON.stringify(d)); }
export function deleteSave() { localStorage.removeItem(KEY); }
