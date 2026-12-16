import '@fontsource/bebas-neue';
import '@fontsource/barlow-condensed/400.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import './style.css';
import * as THREE_NS from 'three';
(window as any).__THREE = THREE_NS;
import { Game } from './game';
import { loadSettings } from './core/settings';
import { UI } from './ui/ui';
import { Character, loadCharTemplate } from './entities/character';

const params = new URLSearchParams(location.search);
const settings = loadSettings();
if (params.get('preset')) { const { applyPreset } = await import('./core/settings'); applyPreset(settings, params.get('preset') as any); }
const canvas = document.getElementById('game') as HTMLCanvasElement;
const game = new Game(canvas, settings);
const ui = new UI(game, document.getElementById('ui')!);
(window as any).__game = game;
(window as any).__ui = ui;
(window as any).__dbg = { Character, loadCharTemplate }; // ganchos para testes automatizados (Playwright)
(window as any).__applyPreset = async (p: string) => { const { applyPreset } = await import('./core/settings'); applyPreset(settings, p as any); game.applyGraphics(); };
let compileNote: HTMLElement | null = null;
game.onCompile = on => { compileNote?.remove(); compileNote = on ? ui.notify('⚙ Compilando shaders para os novos gráficos… (alguns segundos)', 30000) : (ui.notify('✔ Gráficos aplicados', 2000), null); };
ui.onLoaded = async () => {
  const { Director } = await import('./gameplay/director');
  const { Missions } = await import('./gameplay/missions');
  game.director = new Director(game, ui);
  game.missions = new Missions(game, ui, game.director);
  await game.director.init();
  ui.extraBlips = () => [...game.director.blips(), ...game.missions.blips(), ...game.police.blips()];
};
ui.onStart = async (newGame: boolean) => {
  const s = await game.director.loadGame(newGame);
  if (s) { game.missions.index = s.missionIndex; game.missions.done = [...s.missionsDone]; const { snacks, ...side } = s.sideDone as any; void snacks; game.missions.side = side; }
  if (newGame && !params.get('nointro')) game.missions.startMain();
};
ui.boot(params);
function loop() { game.frame(); ui.frame(); requestAnimationFrame(loop); }
requestAnimationFrame(loop);
