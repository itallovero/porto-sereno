# Catálogo de assets — Porto Sereno

Auditoria completa de `assets 3D game/` (30 arquivos, ~1,9 GB) feita por `tools/audit-assets.mjs`
(resultado bruto: `tools/out/asset-audit.json`). Os originais **nunca são alterados**; o pipeline
(`tools/build-assets.mjs` + scripts Blender em `tools/blender/`) gera as versões web em `public/assets/`
(53 MB no total, carregadas sob demanda).

## Auditoria dos originais

| Arquivo | MB | Triângulos | Licença | Uso |
|---|---:|---:|---|---|
| 2000_lamborghini_diablo_gt.glb | 11,5 | 234.031 | CC-BY-NC-SA-4.0 | ✅ Toro GT |
| 2017_lbworks_mercedes-benz_c63_w204 (1).glb | 10,7 | 189.570 | CC-BY-NC-SA-4.0 | ✅ Tufão 63 |
| 2024_ford_f-150_raptor_r.glb | 24,6 | 379.844 | CC-BY-NC-SA-4.0 | ✅ Jaguatirica 4x4 |
| 2024_ktm_x-bow_gt-xr.glb | 3,8 | 41.408 | CC-BY-NC-SA-4.0 | ✅ Arpão R |
| 20_npc_characters_pack_-_lowpoly.glb | 24,6 | 215.344 | CC-BY-4.0 | ✅ 20 personagens (re-rigados) |
| ak47.glb | 3,4 | 3.352 | CC-BY-4.0 | ✅ fuzil |
| asphalt_7_shanghai.glb | 47,0 | 340.804 | CC-BY-4.0 | ❌ ver abaixo |
| bmw_ix.glb | 10,3 | 260.746 | CC-BY-4.0 | ✅ Volt Urbano |
| bridge_road_lowpoly_2.glb | 1,2 | 2.947 | CC-BY-4.0 | ❌ |
| city.glb | 26,1 | 263.001 | CC-BY-4.0 | ✅ skyline distante |
| dodge_charger_srt_police.glb | 24,5 | 210.488 | CC-BY-NC-4.0 | ✅ viatura |
| fast_five_-_favelas.glb | 28,3 | 63.568 | CC-BY-4.0 | ❌ ver abaixo |
| free_city_road_layout_mockup.glb | 19,9 | 8.036 | CC-BY-4.0 | ❌ |
| frickies_yacht.glb | 6,3 | 70.770 | CC-BY-4.0 | ✅ iate na baía |
| generated_nyc_city.glb.crdownload | 134,8 | — | — | ❌ download incompleto (não é glTF válido) |
| generic_passenger_car_pack.glb | 25,5 | 69.312 | CC-BY-4.0 | ✅ 10 carros do trânsito |
| harley-davidson_police.glb | 20,5 | 658.328 | CC-BY-4.0 | ❌ |
| japanese_bus_nagoya_city_bus_aichi.glb | 1,1 | 4.080 | CC-BY-NC-4.0 | ✅ ônibus |
| jetski-20201027t232239z-001.glb | 0,8 | 25.178 | CC-BY-4.0 | ✅ jet skis na baía |
| kawasaki_310xultra_jet_ski.glb | 35,6 | 8.249 | CC-BY-4.0 | ❌ |
| koenigsegg_sadairs_spear.glb | 6,1 | 92.468 | CC-BY-4.0 | ❌ ver abaixo |
| new_york_city.glb | 60,4 | 310.151 | CC-BY-4.0 | ✅ Centro + props extraídos |
| pistol_with_engravings.glb | 3,9 | 6.129 | CC-BY-4.0 | ✅ pistola |
| police.glb | 0,5 | 7.814 | CC-BY-4.0 | ✅ policiais (re-rigados) |
| sci-fi_pistol.glb | 2,1 | 4.404 | CC-BY-4.0 | ✅ pistola de choque |
| sniper.glb | 4,4 | 13.087 | CC-BY-4.0 | ✅ rifle de precisão |
| standard_bus_stop.glb | 6,9 | 11.616 | CC-BY-4.0 | ✅ pontos de ônibus |
| yatch.glb | 36,5 | 1.044.235 | CC-BY-4.0 | ❌ |
| yatch_i_second_edition.glb | 5,7 | 26.124 | CC-BY-4.0 | ✅ iate na baía |
| zodiac_boat.glb | 3,5 | 121.490 | CC-BY-4.0 | ✅ bote na baía |

### Não utilizados

| Arquivo | Motivo |
|---|---|
| asphalt_7_shanghai.glb, koenigsegg_sadairs_spear.glb | O título indica conteúdo extraído de um jogo comercial (Asphalt 7). A licença CC declarada pelo uploader não garante que ele tinha direito de licenciar; risco de propriedade intelectual. |
| fast_five_-_favelas.glb | O título remete a um filme comercial ("Fast Five"); mesmo risco de propriedade intelectual. |
| generated_nyc_city.glb.crdownload | Arquivo de download do navegador incompleto; não abre como glTF. |
| yatch.glb | 1,04 milhão de triângulos para um objeto de cenário; os outros dois iates cobrem a baía. |
| harley-davidson_police.glb | 658 mil triângulos; não há motos jogáveis nesta versão. |
| kawasaki_310xultra_jet_ski.glb | Redundante com o outro jet ski (mais leve); não há pilotagem de jet ski. |
| free_city_road_layout_mockup.glb, bridge_road_lowpoly_2.glb | Estilo low-poly incompatível; as ruas são geradas proceduralmente para casar com o grafo de trânsito. |

## Processamento

| Grupo | Passos | Resultado |
|---|---|---|
| Veículos (`tools/blender/process_vehicles.py`) | Separação de carroceria/rodas, detecção de rodas (centro e raio), pivô no chão, frente em +Z, materiais classificados (carroceria pintável, vidro, faróis), relatório `vehicles-report.json`; depois WebP 1024 + Meshopt | 17 GLBs, 0,1–3,5 MB cada (14,6 MB) |
| Personagens (`tools/blender/rig_npcs.py`, `rig_one.py`) | Separação dos 20 NPCs, rig automático no esqueleto UAL (pose de braços ajustada, pesos por voxel + transferência), exportação GLB; animações UAL em arquivo próprio sem malha | 21 personagens 0,13–0,41 MB + animações 2,2 MB |
| Centro (`world/centro.glb`) | WebP 1024 q85 + Meshopt; props repetidos extraídos por assinatura geométrica (`extract_props.py`) e instanciados | 11,8 MB |
| Bairros (`world/megakit.glb`) | Módulos do Downtown City MegaKit mesclados num GLB; prédios montados proceduralmente e mesclados por material | 4,4 MB |
| Armas | Animações removidas, normalização na carga (cano em +Z, empunhadura na origem) | 0,2–0,6 MB |
| Interiores | Mobília Mint CC0 → WebP 1024 + Meshopt | 15 GLBs, 4,4 MB |

Texturas: WebP (o KTX2/Basis não foi usado — ver limitações). Compressão de geometria: `EXT_meshopt_compression`
(decodificador incluso no three.js).

## Tamanho do download

| Pasta | Tamanho |
|---|---:|
| `world/` | 18,7 MB |
| `vehicles/` | 14,6 MB |
| `chars/` | 7,6 MB |
| `props/` | ~6 MB |
| `interiors/` | 4,4 MB (só ao entrar num interior) |
| `weapons/` | 1,8 MB |
| Código (JS + WASM) | ~3 MB |

O carregamento inicial baixa cidade, personagens e veículos com barra de progresso; interiores e alguns props são
carregados quando necessários.
