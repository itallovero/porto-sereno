// Presets gráficos e preferências persistidas no navegador.
export type PresetName = 'low' | 'medium' | 'high' | 'ultra' | 'cinematic';
export interface Graphics {
  preset: PresetName;
  resScale: number;        // resolução interna (fração do devicePixelRatio)
  dynamicRes: boolean;     // resolução dinâmica para manter FPS alvo
  shadows: 0 | 1 | 2 | 3;  // 0 off, 1 1024, 2 2048, 3 4096
  shadowDist: number;      // alcance da sombra do sol (m)
  viewDist: number;        // distância de renderização (m)
  detailDist: number;      // raio de quarteirões em detalhe total (m)
  peds: number;            // densidade de NPCs (quantidade máxima)
  traffic: number;         // quantidade máxima de carros de trânsito
  texAniso: number;
  ao: boolean; bloom: boolean; grade: boolean; aa: 'none' | 'fxaa' | 'smaa'; dof: boolean;
  reflections: 0 | 1 | 2;  // 0 só céu, 1 env dinâmico, 2 env dinâmico + água refletiva
  particles: number;       // multiplicador de partículas
  vegetation: number;      // densidade de vegetação
  lampLights: number;      // luzes dinâmicas reais da iluminação pública (mesmo nº em médio+ para trocar preset sem recompilar shaders)
}
export const PRESETS: Record<PresetName, Omit<Graphics, 'preset'>> = {
  low:       { resScale: 0.7, dynamicRes: true,  shadows: 0, shadowDist: 0,   viewDist: 450,  detailDist: 110, peds: 12, traffic: 10, texAniso: 2,  ao: false, bloom: false, grade: true,  aa: 'fxaa', dof: false, reflections: 0, particles: 0.4, vegetation: 0.4, lampLights: 0 },
  medium:    { resScale: 0.85, dynamicRes: true, shadows: 1, shadowDist: 70,  viewDist: 650,  detailDist: 130, peds: 22, traffic: 16, texAniso: 4,  ao: false, bloom: true,  grade: true,  aa: 'fxaa', dof: false, reflections: 1, particles: 0.7, vegetation: 0.7, lampLights: 8 },
  high:      { resScale: 1.0, dynamicRes: true,  shadows: 2, shadowDist: 110, viewDist: 900,  detailDist: 170, peds: 32, traffic: 24, texAniso: 8,  ao: true,  bloom: true,  grade: true,  aa: 'smaa', dof: false, reflections: 1, particles: 1.0, vegetation: 1.0, lampLights: 8 },
  ultra:     { resScale: 1.0, dynamicRes: false, shadows: 3, shadowDist: 150, viewDist: 1400, detailDist: 280, peds: 44, traffic: 32, texAniso: 16, ao: true,  bloom: true,  grade: true,  aa: 'smaa', dof: false, reflections: 2, particles: 1.3, vegetation: 1.2, lampLights: 8 },
  cinematic: { resScale: 1.35, dynamicRes: false, shadows: 3, shadowDist: 190, viewDist: 2000, detailDist: 360, peds: 52, traffic: 38, texAniso: 16, ao: true,  bloom: true,  grade: true,  aa: 'smaa', dof: true,  reflections: 2, particles: 1.6, vegetation: 1.4, lampLights: 8 },
};
export interface Settings {
  graphics: Graphics;
  audio: { master: number; music: number; sfx: number; radio: boolean };
  controls: { sens: number; invertY: boolean; fov: number; binds: Record<string, string> };
  showFps: boolean;
}
export const DEFAULT_BINDS: Record<string, string> = {
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', sprint: 'ShiftLeft', jump: 'Space', crouch: 'KeyC',
  interact: 'KeyE', enter: 'KeyF', reload: 'KeyR', camera: 'KeyV', handbrake: 'Space', horn: 'KeyH', lights: 'KeyL',
  map: 'KeyM', weaponNext: 'KeyQ', inventory: 'Tab', radio: 'KeyN',
};
const KEY = 'porto-sereno-settings-v1';
function detectPreset(): PresetName {
  // heurística conservadora; o jogador pode mudar no menu
  const mem = (navigator as any).deviceMemory || 8;
  const cores = navigator.hardwareConcurrency || 4;
  if (mem <= 4 || cores <= 4) return 'medium';
  return 'high';
}
export function defaultSettings(): Settings {
  const p = detectPreset();
  return { graphics: { preset: p, ...PRESETS[p] }, audio: { master: 0.8, music: 0.55, sfx: 0.9, radio: true },
    controls: { sens: 1, invertY: false, fov: 70, binds: { ...DEFAULT_BINDS } }, showFps: false };
}
export function loadSettings(): Settings {
  const d = defaultSettings();
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!s) return d;
    return { ...d, ...s, graphics: { ...d.graphics, ...s.graphics }, audio: { ...d.audio, ...s.audio },
      controls: { ...d.controls, ...s.controls, binds: { ...DEFAULT_BINDS, ...(s.controls?.binds || {}) } } };
  } catch { return d; }
}
export function saveSettings(s: Settings) { localStorage.setItem(KEY, JSON.stringify(s)); }
export function applyPreset(s: Settings, p: PresetName) { s.graphics = { preset: p, ...PRESETS[p] }; }
