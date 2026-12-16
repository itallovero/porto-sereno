import { blocks, XL, ZL, NYC, COAST_X, BEACH_X0, BEACH_X1, ROAD_W, pois } from '../world/layout';

// Mapa base desenhado a partir do layout da cidade (1 px = 1 m * escala)
export const MAP = { x0: -480, x1: 420, z0: -340, z1: 400, scale: 2 };
const ZONE_COL: Record<string, string> = { centro: '#3a3f47', comercial: '#3d4249', residencial: '#3f4640', industrial: '#46423b', orla: '#40464e', parque: '#2f4a33' };

export function drawBaseMap(labels = true): HTMLCanvasElement {
  const W = (MAP.x1 - MAP.x0) * MAP.scale, H = (MAP.z1 - MAP.z0) * MAP.scale;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const X = (x: number) => (x - MAP.x0) * MAP.scale, Z = (z: number) => (z - MAP.z0) * MAP.scale;
  g.fillStyle = '#26302a'; g.fillRect(0, 0, W, H);
  // mar
  const sea = g.createLinearGradient(X(BEACH_X1 - 20), 0, W, 0); sea.addColorStop(0, '#1b4a5c'); sea.addColorStop(1, '#0f2f3d');
  g.fillStyle = sea; g.fillRect(X(BEACH_X1 - 10), 0, W, H);
  g.fillStyle = '#b9a67c'; g.fillRect(X(BEACH_X0), 0, X(BEACH_X1) - X(BEACH_X0), H);
  g.fillStyle = '#8f8a80'; g.fillRect(X(COAST_X + ROAD_W / 2), 0, X(BEACH_X0) - X(COAST_X + ROAD_W / 2), H);
  // malha viária
  g.fillStyle = '#5b5f66';
  g.fillRect(X(XL[0] - 6), Z(ZL[0] - 6), X(COAST_X + 6) - X(XL[0] - 6), Z(ZL[ZL.length - 1] + 6) - Z(ZL[0] - 6));
  g.fillRect(X(COAST_X - 6), 0, ROAD_W * MAP.scale, H);
  for (const b of blocks) {
    g.fillStyle = ZONE_COL[b.zone] || '#3d4249';
    g.fillRect(X(b.x0), Z(b.z0), (b.x1 - b.x0) * MAP.scale, (b.z1 - b.z0) * MAP.scale);
    g.fillStyle = 'rgba(255,255,255,0.05)';
    g.fillRect(X(b.x0) + 6, Z(b.z0) + 6, (b.x1 - b.x0) * MAP.scale - 12, (b.z1 - b.z0) * MAP.scale - 12);
  }
  // linhas centrais das ruas
  g.strokeStyle = 'rgba(255,214,120,0.25)'; g.lineWidth = 1;
  for (const x of XL) { g.beginPath(); g.moveTo(X(x), Z(ZL[0])); g.lineTo(X(x), Z(ZL[ZL.length - 1])); g.stroke(); }
  for (const z of ZL) { g.beginPath(); g.moveTo(X(XL[0]), Z(z)); g.lineTo(X(COAST_X), Z(z)); g.stroke(); }
  g.strokeStyle = 'rgba(242,178,58,0.35)'; g.lineWidth = 2;
  g.strokeRect(X(NYC.x0), Z(NYC.z0), (NYC.x1 - NYC.x0) * MAP.scale, (NYC.z1 - NYC.z0) * MAP.scale);
  // píer
  const m = pois.find(p => p.id === 'marina')!;
  g.fillStyle = '#7a5a3c'; g.fillRect(X(m.x - 15), Z(m.z - 2.5), 70 * MAP.scale, 5 * MAP.scale); g.fillRect(X(m.x + 37.5), Z(m.z - 20), 5 * MAP.scale, 40 * MAP.scale);
  if (!labels) return c;
  // nomes de bairros
  g.fillStyle = 'rgba(255,255,255,0.35)'; g.font = `600 ${11 * MAP.scale}px "Barlow Condensed"`; g.textAlign = 'center';
  const label = (t: string, x: number, z: number) => g.fillText(t, X(x), Z(z));
  label('CENTRO', -60, 30); label('ZONA INDUSTRIAL', -345, -200); label('VILA AURORA', -300, 260); label('ORLA', 102, 30);
  label('PRAIA SERENA', 200, 300); label('PORTO VELHO', -345, -20); label('JARDIM DAS PALMEIRAS', -60, 260);
  return c;
}
