// Layout urbano de Porto Sereno. Coordenadas em metros; o distrito "Centro" (modelo NYC) usa
// suas coordenadas nativas, e a malha viária externa continua as ruas dele.
export const ROAD_W = 12;          // largura do leito carroçável das ruas geradas
export const NYC_ROAD_W = 11;      // largura medida no modelo do Centro
export const SIDEWALK = 4;         // calçada dentro de cada quarteirão
export const LANE_OFF = 2.9;       // deslocamento da faixa em relação ao eixo (mão direita)

export const XL = [-400, -290, -180, -92, -34, 54.5, 150];
export const ZL = [-250, -155, -62, 0, 60, 123, 215, 305];
export const NYC = { x0: -185.5, x1: 62.2, z0: -67.6, z1: 128.7 };
export const COAST_X = 150;        // Avenida Beira-Mar
export const BEACH_X0 = 168, BEACH_X1 = 236; // areia
export const SEA_X = 236;

export const insideNYC = (x: number, z: number, m = 0) => x > NYC.x0 - m && x < NYC.x1 + m && z > NYC.z0 - m && z < NYC.z1 + m;

export type Zone = 'centro' | 'comercial' | 'residencial' | 'industrial' | 'orla' | 'parque';
export interface Block {
  id: string; i: number; j: number;
  x0: number; x1: number; z0: number; z1: number; // área interna (sem rua)
  zone: Zone; special?: string; nyc: boolean;
}

function zoneFor(i: number, j: number, cx: number, cz: number): { zone: Zone; special?: string } {
  if (i === 5) return { zone: 'orla' };
  if (i === 0 && j <= 1) return { zone: 'industrial' };
  if (i <= 1 && j >= 5) return { zone: 'residencial' };
  if (i === 1 && j === 3) return { zone: 'parque', special: 'parque' };
  if (i === 4 && j === 6) return { zone: 'parque', special: 'praca' };
  if (cz < -150 || cx < -300) return { zone: 'industrial' };
  if (cz > 200) return { zone: 'residencial' };
  return { zone: 'comercial' };
}

export const blocks: Block[] = [];
for (let i = 0; i < XL.length - 1; i++) for (let j = 0; j < ZL.length - 1; j++) {
  const cx = (XL[i] + XL[i + 1]) / 2, cz = (ZL[j] + ZL[j + 1]) / 2;
  const nyc = insideNYC(cx, cz);
  const hw = ROAD_W / 2;
  const b: Block = {
    id: `b${i}_${j}`, i, j,
    x0: XL[i] + hw, x1: XL[i + 1] - hw, z0: ZL[j] + hw, z1: ZL[j + 1] - hw,
    nyc, ...zoneFor(i, j, cx, cz),
  };
  // quarteirões vizinhos ao Centro começam na borda do modelo
  if (!nyc) {
    if (b.x1 > NYC.x0 && b.x0 < NYC.x0 && b.z0 < NYC.z1 && b.z1 > NYC.z0) b.x1 = NYC.x0;
    if (b.x0 < NYC.x1 && b.x1 > NYC.x1 && b.z0 < NYC.z1 && b.z1 > NYC.z0) b.x0 = NYC.x1 + 0.3;
  }
  if (nyc) b.zone = 'centro';
  blocks.push(b);
}
// quarteirões especiais nomeados
const named: Record<string, string> = {
  b4_1: 'oficina', b3_6: 'safehouse', b2_2: 'arsenal', b4_5: 'lanchonete', b0_2: 'garagem', b5_1: 'marina',
};
for (const b of blocks) if (named[b.id] && !b.nyc) b.special = named[b.id];

export const blockAt = (x: number, z: number) => blocks.find(b => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1);

// Segmentos de rua (eixos) entre cruzamentos adjacentes. inNYC = já existe no modelo do Centro.
export interface Seg { a: [number, number]; b: [number, number]; axis: 'x' | 'z'; inNYC: boolean; width: number }
export const segs: Seg[] = [];
for (let i = 0; i < XL.length; i++) for (let j = 0; j < ZL.length - 1; j++) {
  const x = XL[i], z0 = ZL[j], z1 = ZL[j + 1];
  const inN = x >= NYC.x0 && x <= NYC.x1 && z0 >= NYC.z0 - 1 && z1 <= NYC.z1 + 1;
  segs.push({ a: [x, z0], b: [x, z1], axis: 'z', inNYC: inN, width: inN ? NYC_ROAD_W : ROAD_W });
}
for (let j = 0; j < ZL.length; j++) for (let i = 0; i < XL.length - 1; i++) {
  const z = ZL[j], x0 = XL[i], x1 = XL[i + 1];
  const inN = z >= NYC.z0 && z <= NYC.z1 && x0 >= NYC.x0 - 1 && x1 <= NYC.x1 + 1;
  segs.push({ a: [x0, z], b: [x1, z], axis: 'x', inNYC: inN, width: inN ? NYC_ROAD_W : ROAD_W });
}
export const WORLD = { x0: XL[0] - 60, x1: SEA_X + 900, z0: ZL[0] - 60, z1: ZL[ZL.length - 1] + 60 };

// Pontos de interesse (preenchidos pelo gerador da cidade quando os quarteirões especiais são construídos)
export interface POI { id: string; name: string; x: number; z: number; kind: string; heading?: number }
export const pois: POI[] = [];
const blk = (id: string) => blocks.find(b => b.id === id)!;
function front(id: string, side: 'n' | 's' | 'e' | 'w', t = 0.5): { x: number; z: number; heading: number } {
  const b = blk(id);
  const off = SIDEWALK * 0.6;
  if (side === 'n') return { x: b.x0 + (b.x1 - b.x0) * t, z: b.z0 + off, heading: Math.PI };
  if (side === 's') return { x: b.x0 + (b.x1 - b.x0) * t, z: b.z1 - off, heading: 0 };
  if (side === 'w') return { x: b.x0 + off, z: b.z0 + (b.z1 - b.z0) * t, heading: -Math.PI / 2 };
  return { x: b.x1 - off, z: b.z0 + (b.z1 - b.z0) * t, heading: Math.PI / 2 };
}
const add = (id: string, name: string, kind: string, p: { x: number; z: number; heading: number }) => pois.push({ id, name, kind, ...p });
add('safehouse', 'Apartamento do Rafa', 'safehouse', front('b3_6', 'n', 0.35));
add('arsenal', 'Arsenal Sereno', 'arsenal', front('b2_2', 'e', 0.5));
add('lanchonete', 'Lanchonete Brisa', 'food', front('b4_5', 'w', 0.5));
add('oficina', 'Oficina do Zé', 'garage', front('b4_1', 's', 0.4));
add('garagem', 'Garagem do Bento', 'bento', front('b0_2', 'e', 0.5));
add('marina', 'Marina Sereno', 'marina', { x: 205, z: -130, heading: Math.PI / 2 });
