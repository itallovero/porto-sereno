# Relatório de desempenho — Porto Sereno

**Só medições reais.** Nenhum número aqui é estimado. Dados brutos: `docs/perf-results-vsync.json` e
`docs/perf-results.json`, gerados por `tools/perf.mjs` em 16/12/2026 sobre o **build de produção final**.

## Máquina e método

| Item | Valor |
|---|---|
| GPU | NVIDIA GeForce RTX 4060 (ANGLE / Direct3D 11) |
| CPU / RAM | AMD Ryzen 5 5600 / 16 GB (a configuração de referência do projeto) |
| SO / navegador | Windows 11 Pro, Chromium (Playwright) |
| Resolução | 1920×1080 (janela), escala de resolução interna conforme o preset |
| Build | `dist/` servido localmente em `/porto-sereno/` |

Para cada preset uma página nova é aberta, o jogo inicia e a câmera vai a 3 pontos de vista fixos (Centro de dia às
13h, avenida da orla às 17h30, Centro à noite às 22h). Após estabilizar, o tempo de cada quadro é gravado por
`requestAnimationFrame` durante 8 s por ponto de vista. Pedestres, trânsito, sombras e pós-processamento ficam
ligados como no jogo normal. Duas execuções completas:

1. **Com vsync (60 Hz)** — o que o jogador vê num monitor de 60 Hz. Tempo de quadro mínimo 16,7 ms.
2. **Sem teto** (`--disable-gpu-vsync --disable-frame-rate-limit`) — mostra a folga de cada preset.

"Quadros > 25 ms" conta quadros que perderam pelo menos um ciclo de 60 Hz (engasgos perceptíveis).

## Resultado com vsync (como se joga)

| Preset | Cena | FPS médio | ms médio | ms P95 | ms P99 | Quadros > 25 ms | Draw calls | Triângulos | Resolução interna |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Baixo | Centro (rua, dia) | 60 | 16.67 | 16.7 | 16.8 | 0 / 480 | 348 | 2.3 M | 0.70 |
| Baixo | Avenida da orla (tarde) | 60 | 16.67 | 16.8 | 16.8 | 0 / 480 | 305 | 2.8 M | 0.70 |
| Baixo | Centro à noite (luzes) | 60 | 16.67 | 16.8 | 16.8 | 0 / 480 | 220 | 1.7 M | 0.70 |
| Médio | Centro (rua, dia) | 60 | 16.67 | 16.8 | 16.8 | 0 / 480 | 552 | 4.8 M | 0.85 |
| Médio | Avenida da orla (tarde) | 60 | 16.67 | 16.8 | 16.8 | 0 / 480 | 503 | 6.3 M | 0.85 |
| Médio | Centro à noite (luzes) | 60 | 16.67 | 16.7 | 16.8 | 0 / 481 | 435 | 4.8 M | 0.85 |
| Alto | Centro (rua, dia) | 55.9 | 17.89 | 33.3 | 33.4 | 33 / 448 | 1509 | 18.0 M | 1.00 |
| Alto | Avenida da orla (tarde) | 60 | 16.67 | 16.7 | 16.8 | 0 / 480 | 1315 | 17.0 M | 1.00 |
| Alto | Centro à noite (luzes) | 60 | 16.67 | 16.7 | 16.8 | 0 / 480 | 1036 | 16.5 M | 0.97 |
| Ultra | Centro (rua, dia) | 49.8 | 20.09 | 33.4 | 33.4 | 82 / 399 | 2195 | 24.6 M | 1.00 |
| Ultra | Avenida da orla (tarde) | 50.4 | 19.84 | 33.4 | 33.4 | 77 / 404 | 1781 | 25.8 M | 1.00 |
| Ultra | Centro à noite (luzes) | 58.6 | 17.06 | 16.8 | 33.4 | 11 / 469 | 1688 | 26.1 M | 1.00 |
| Cinemático | Centro (rua, dia) | 30.1 | 33.26 | 50 | 50.1 | 224 / 241 | 3632 | 49.6 M | 1.35 |
| Cinemático | Avenida da orla (tarde) | 30.5 | 32.79 | 33.4 | 49.9 | 232 / 245 | 3217 | 49.4 M | 1.35 |
| Cinemático | Centro à noite (luzes) | 34.5 | 28.98 | 33.4 | 33.5 | 203 / 276 | 3025 | 47.2 M | 1.35 |

## Resultado sem teto de FPS

| Preset | Cena | FPS médio | ms médio | ms P95 | ms P99 | Quadros > 25 ms | Draw calls | Triângulos | Resolução interna |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Baixo | Centro (rua, dia) | 238.7 | 4.19 | 5.8 | 7.1 | 0 / 1911 | 332 | 2.3 M | 0.70 |
| Baixo | Avenida da orla (tarde) | 239.6 | 4.17 | 7.2 | 14.6 | 7 / 1920 | 278 | 2.8 M | 0.70 |
| Baixo | Centro à noite (luzes) | 342.1 | 2.92 | 3.9 | 4.8 | 0 / 2738 | 194 | 1.8 M | 0.70 |
| Médio | Centro (rua, dia) | 149.9 | 6.67 | 8.1 | 9.2 | 0 / 1201 | 585 | 4.9 M | 0.85 |
| Médio | Avenida da orla (tarde) | 139.4 | 7.17 | 11.4 | 15.4 | 0 / 1117 | 583 | 6.4 M | 0.85 |
| Médio | Centro à noite (luzes) | 176.7 | 5.66 | 8.6 | 13 | 0 / 1415 | 438 | 4.9 M | 0.85 |
| Alto | Centro (rua, dia) | 59 | 16.94 | 31.5 | 46.2 | 130 / 473 | 1404 | 17.6 M | 1.00 |
| Alto | Avenida da orla (tarde) | 61 | 16.39 | 29.7 | 32 | 137 / 489 | 1284 | 16.7 M | 1.00 |
| Alto | Centro à noite (luzes) | 71.5 | 13.99 | 31.7 | 43.9 | 97 / 573 | 1143 | 16.5 M | 0.97 |
| Ultra | Centro (rua, dia) | 50.5 | 19.8 | 33.7 | 34.5 | 127 / 406 | 1919 | 24.5 M | 1.00 |
| Ultra | Avenida da orla (tarde) | 52.7 | 18.96 | 46.1 | 49.1 | 128 / 423 | 1655 | 25.5 M | 1.00 |
| Ultra | Centro à noite (luzes) | 58.4 | 17.13 | 32.4 | 33.7 | 132 / 468 | 1660 | 26.1 M | 1.00 |
| Cinemático | Centro (rua, dia) | 29.9 | 33.43 | 46.7 | 56.2 | 179 / 240 | 3715 | 50.0 M | 1.35 |
| Cinemático | Avenida da orla (tarde) | 31.2 | 32.07 | 42.8 | 44.9 | 181 / 250 | 3135 | 49.3 M | 1.35 |
| Cinemático | Centro à noite (luzes) | 35.6 | 28.08 | 51.2 | 52 | 169 / 286 | 2874 | 46.8 M | 1.35 |

## Leitura dos resultados contra as metas

| Meta do projeto | Resultado medido | Situação |
|---|---|---|
| **Alto ≈ 60 FPS** (1080p, RTX 4060) | 60 FPS estáveis na orla e no Centro à noite; **55,9 FPS** médios no Centro de dia (33 de 448 quadros acima de 25 ms) | **Atingida em parte** — o ponto mais denso do Centro cai abaixo de 60 |
| **Ultra 30–60 FPS** | 49,8–58,6 FPS médios | **Atingida** |
| Baixo e Médio | 60 FPS travados com vsync, 0 engasgos; sem teto, 139–342 FPS | Folga ampla |
| Cinemático | 30–35 FPS, quase todo quadro acima de 25 ms | Modo para capturas, renderiza a 135% da resolução (superamostragem) |

Observações:

- No preset **Alto**, a resolução dinâmica pode baixar a escala até 0,60 quando o FPS cai; no Centro à noite ela
  ficou em 0,97. Em Ultra e Cinemático a resolução é fixa.
- **Variação entre execuções**: a execução anterior (build sem os barcos da marina) mediu Alto/Centro de dia com
  vsync em 51,4 FPS e esta em 55,9 FPS, e o Baixo sem teto variou de ~300 para ~240 FPS no Centro de dia (os
  barcos adicionaram ~90 draw calls nas vistas com a baía). Os números são de execuções únicas de 8 s por cena;
  diferenças de ±5 FPS entre execuções são normais nesta medição.
- **Perseguições** com 4 viaturas, sirenes e partículas chegaram a ~5.400 draw calls (QA visual) e o FPS
  instantâneo caiu para ~32 no Alto. Não há medição sistemática desse cenário.
- **Onde vai o tempo** (perfil anterior, Alto com vsync): atualização da simulação ~1,4 ms de CPU por quadro;
  o envio do desenho (draw calls) ~14,8 ms. O gargalo é o número de draw calls, não a física/IA.
- **Memória**: heap JS de ~370 MB (Baixo) a ~800 MB (Cinemático) durante as medições.
- **Carregamento**: ~18,5 s do início até o menu (servidor local, cache vazio, `docs/test-results-prod.json`).
  Em hospedagem real depende da conexão (~53 MB de assets).
- **Troca de preset**: entre Médio, Alto, Ultra e Cinemático o maior intervalo entre quadros medido foi ≤ 317 ms;
  de/para Baixo há ~4 s de recompilação de shaders (aviso na tela).

## O que foi otimizado durante o projeto (medido antes/depois)

| Problema | Antes | Depois |
|---|---|---|
| Troca de preset travava o jogo | 4–12 s congelado | ≤ 317 ms (exceto Baixo, ~4 s com aviso) |
| Resolução dinâmica presa em 0,60 com vsync | Alto rodava a 60 FPS com imagem a 60% | Alto a 60 FPS com resolução 1,00 |
| Luzes pontuais criadas/destruídas | recompilação de shaders a cada farol/clarão | conjunto fixo de luzes reaproveitado |

## Não medido

- Outras GPUs (integradas, AMD, Apple), outras resoluções (1440p/4K), Firefox e Safari.
- Sessões longas (estabilidade de memória por horas).
- Tempo de carregamento por rede real (só servidor local).
