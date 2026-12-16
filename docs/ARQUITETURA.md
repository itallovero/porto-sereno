# Arquitetura — Porto Sereno

Site estático: `index.html` + bundle ES2022 (Vite) + `rapier3d-compat` (WASM embutido) + `public/assets/*.glb`.
Nenhum backend. Caminhos relativos (`base: './'` no Vite e `import.meta.env.BASE_URL` no carregador), então o build
funciona na raiz de um domínio ou em subdiretório (ex.: GitHub Pages `/<repo>/`) — testado em `/porto-sereno/`.

## Módulos (`src/`)

| Pasta / arquivo | Responsabilidade |
|---|---|
| `main.ts` | Ponto de entrada: cria `Game` e `UI`, conecta Director/Missions após o carregamento, laço `requestAnimationFrame` |
| `game.ts` | Orquestra o quadro: entrada → física em passo fixo → IA → câmera → efeitos → render; dano ao jogador; entrar/sair de veículos; resolução dinâmica; presets |
| `core/` | `assets.ts` (GLTFLoader + Meshopt, cache, progresso), `input.ts` (teclado/mouse/Pointer Lock, teclas remapeáveis), `settings.ts` (presets e preferências no `localStorage`), `save.ts` (save versionado) |
| `physics/physics.ts` | Mundo Rapier, passo fixo de 1/60 s com acumulador, colisores estáticos (malhas e caixas), raycasts, linha de visão, mapa coletor→dono |
| `entities/` | `player.ts` (controlador cinemático por cápsula, estados de movimento, natação), `character.ts` (modelo esqueletal + `AnimationMixer`, camadas corpo inteiro / tronco), `vehicle.ts` (corpo rígido + `DynamicRayCastVehicleController`, motor/câmbio, drift, dano, luzes, pintura) |
| `ai/` | `traffic.ts` (grafo de faixas, semáforos, cruzamentos, detecção de obstáculo, spawn/despawn fora da vista), `peds.ts` (pedestres nas calçadas, fuga, reações a tiros/atropelamento) |
| `gameplay/` | `combat.ts` (armas, hitscan, recuo, corpo a corpo, munição), `police.ts` (nível de procurado, viaturas com A* no grafo de ruas, policiais a pé), `actors.ts` (NPCs de missão/gangues e civis), `director.ts` (economia, lojas, interações, morte/prisão, save, eventos aleatórios, pacotes), `missions.ts` (roteiros assíncronos das missões, cenas, corridas, entregas) |
| `world/` | `layout.ts` (grade de quarteirões, zonas, POIs), `city.ts` (montagem, streaming por distância, iluminação pública, água, superfícies molhadas, janelas acesas), `buildings.ts` (kit modular → lotes mesclados por material), `instancer.ts` (props em `InstancedMesh`), `materials.ts`, `interiors.ts` (interiores sob demanda) |
| `render/` | `sky.ts` (céu físico, sol/lua, nuvens, neblina, mapa de ambiente PMREM por hora, exposição), `post.ts` (GTAO, bloom, clamp HDR, SMAA/FXAA, DOF, gradação de cor), `camera.ts` (órbita com colisão, mira sobre o ombro, 1ª pessoa, câmera de veículo, cenas), `weather.ts` (chuva instanciada, respingos, transições), `fx.ts` (partículas, traçantes, clarões, marcas de tiro, explosões) |
| `audio/audio.ts` | Áudio 100% procedural com Web Audio: barramentos com compressor, `PannerNode` HRTF, motores por síntese, sons pontuais, ambiente, rádio generativa com sequenciador antecipado |
| `ui/` | `ui.ts` (menus, HUD, mapa, inventário, lojas, configurações, legendas, banners, letterbox), `minimap.ts` |

## Quadro (frame)

1. `Input` acumula eventos; `UI.frame()` trata menus.
2. `Game.update(dt)`:
   - combate (mira/tiro) → controle do jogador a pé ou do veículo;
   - física Rapier em **passo fixo 1/60 s** (`physics.update` com acumulador; veículos aplicam forças a cada subpasso);
   - sincroniza veículos, detecta colisões por variação de velocidade (dano por Δv, não por força de contato);
   - trânsito, pedestres, polícia, atores, Director, Missões;
   - clima → ambiente (sol, neblina, exposição) → cidade (streaming, luzes, molhado) → interiores;
   - câmera, posicionamento da arma na mão, partículas.
3. Render: `EffectComposer` (render → GTAO → bloom → clamp → saída sRGB/ACES → SMAA/FXAA → DOF → gradação).
4. Áudio atualiza ouvinte, motores, sirenes, ambiente e rádio.

## Decisões técnicas importantes

- **Luzes fixas**: adicionar/remover luzes muda o número de luzes no shader e força recompilação de centenas de
  programas (travadas de 4–13 s medidas no ANGLE/D3D11). Por isso faróis, clarões e sirenes já existem na cena com
  intensidade 0, a iluminação pública usa um conjunto fixo de `PointLight` reposicionado para os postes mais próximos e
  os interiores reaproveitam esse mesmo conjunto. Médio/Alto/Ultra/Cinemático usam o mesmo nº de luzes, então trocar
  entre eles não recompila nada; mudanças inevitáveis (Baixo ↔ outros) compilam com `compileAsync` e aviso na tela.
- **Streaming**: o Centro é um modelo grande carregado uma vez; os demais quarteirões têm uma "casca" barata (LOD com
  janelas emissivas) e o detalhe completo é construído um por quadro, do mais próximo ao mais distante, dentro de
  `detailDist` (depende do preset) e descartado ao se afastar.
- **Interiores**: "bolsões" construídos sob o prédio (y = −60) na primeira entrada; transição com fade; sol bloqueado,
  luz ambiente quente, chuva e som da rua abafados; o save feito dentro grava a posição da porta.
- **Personagens**: os 20 NPCs do pacote foram re-rigados no esqueleto da Universal Animation Library (Blender, script
  `tools/blender/rig_one.py`), assim todos compartilham as mesmas animações (`chars/ual_anims.glb`).
- **Armas**: GLBs normalizados em tempo de carga (cano para +Z, empunhadura na origem); armas com pele (skinned)
  são "assadas" em malha estática.
- **Resolução dinâmica** (Baixo/Médio/Alto): reduz em passos de 0,08 após 1,5 s abaixo de 48 FPS e volta a subir
  após 4 s estáveis ≥ 57 FPS (compatível com vsync de 60 Hz).
- **Salvamento**: `localStorage` (`porto-sereno-save-v1`), recusado durante perseguição, missão ou dentro de veículo
  (exceto salvamento automático ao fim de missão).

## Ferramentas (`tools/`)

| Arquivo | Uso |
|---|---|
| `audit-assets.mjs` | Auditoria dos GLBs originais (triângulos, materiais, licença embutida) |
| `build-assets.mjs` | Pipeline: prune/dedup, texturas WebP redimensionadas, compressão Meshopt → `public/assets/` |
| `blender/rig_one.py` | Rig automático de modelo estático no esqueleto UAL (Blender 4.5) |
| `e2e.mjs` | 21 testes ponta a ponta no navegador real |
| `perf.mjs` | Medição de tempos de quadro por preset (3 pontos de vista fixos) |
| `qa-shots.mjs` | Capturas das 10 situações de QA visual |
| `serve-sub.mjs` | Servidor estático que simula hospedagem em subdiretório |
| `shotgame.mjs`, `shot.mjs`, `viewer.html` | Capturas pontuais e visualizador de modelos usados durante o desenvolvimento |
