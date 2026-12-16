# Relatório de testes — Porto Sereno

Todos os resultados abaixo vêm de execuções reais em navegador, nesta máquina:
Windows 11, Ryzen 5 5600 (referência do projeto), **RTX 4060** (ANGLE / Direct3D 11), Chromium via Playwright, 1920×1080.
Arquivos de evidência: `docs/test-results-prod.json` (build de produção), `docs/test-results.json` (dev),
`docs/screenshots/` (QA visual).

## 1. Testes ponta a ponta (`tools/e2e.mjs`)

Executados contra o **build de produção servido em subdiretório** (`http://localhost:4180/porto-sereno/`, simulando
GitHub Pages) — **21 PASS · 0 FAIL** em 216 s (16/12/2026). Os testes usam entrada real (clique no menu, teclas,
movimento do mouse) e medem o resultado no estado do jogo. Viagens longas (missão) usam teleporte para encurtar o teste.

| # | Teste | Resultado | Evidência medida |
|---|---|---|---|
| 1 | Inicialização: carrega e mostra o menu | PASS | carregamento 18,5 s; botões Novo jogo / Configurações / Controles / Créditos |
| 2 | Novo jogo por clique real inicia a introdução | PASS | missão m1 ativa, R$ 250, legenda do Tio Bento |
| 3 | Assets sem erro de rede | PASS | 45 recursos, 0 falhas |
| 4 | Movimento: andar, correr, pular | PASS | andou 5,15 m, correu 9,6 m, pulo 0,96 m |
| 5 | Câmera segue, gira com o mouse, não atravessa parede | PASS | distância 4,71 m; giro −1,63 rad; colada à parede, câmera livre a 1,87 m |
| 6 | Colisão com prédio | PASS | parou em z = 224,43 (fachada em 225) |
| 7 | Veículo: entrar (F), dirigir, frear, sair (F) | PASS | 53 km/h em 3 s; virou 0,22 rad; ré após freio; saiu |
| 8 | Pedestres | PASS | 32 pedestres, 31 em movimento |
| 9 | Trânsito e semáforos | PASS | 24 carros, 15 andando, 9 parados |
| 10 | Combate: mirar, atirar, acertar, recarregar | PASS | mira ativa; pente 9→4→9; alvo ferido (vida 32) |
| 11 | Polícia: estrelas, perseguição, despistar | PASS | 2 estrelas, 2 viaturas a 7,4 m; nível 0 depois de fugir |
| 12 | Missão 1 completa | PASS | m1 concluída, +R$ 500 |
| 13 | Interiores | PASS | apartamento (y = −60), menu da cama, saída na rua; lanchonete com 1 atendente |
| 14 | Minimapa | PASS | desenhado, zona "Bairro Comercial", ícones |
| 15 | Salvar e carregar | PASS | dinheiro 4321, missões e armas restaurados após recarregar a página |
| 16 | 5 presets gráficos | PASS | 0 erros em todos (FPS instantâneo no teste: 60,8 / 60,1 / 59,9 / 60,1 / 51,1) |
| 17 | Pausa e retomada | PASS | tempo de jogo parado durante a pausa |
| 18 | Mapa e inventário | PASS | ambos abrem; 2 itens |
| 19 | Morte e reinício | PASS | morto → renasce com vida 100 |
| 20 | Tela cheia | PASS | `document.fullscreenElement` ativo |
| 21 | Console sem erros críticos | PASS | 0 erros; avisos listados abaixo |

Avisos (não são erros) vistos no console: `THREE.Clock` obsoleto; `PCFSoftShadowMap` trocado por `PCFShadowMap`
pelo three.js; avisos do compilador HLSL (X3577, X3595, X4000) em shaders internos do three.js/pós-processamento.

A mesma suíte rodou no servidor de desenvolvimento (`docs/test-results.json`, 20 testes — antes dos interiores):
20/20 PASS.

## 2. QA visual (`tools/qa-shots.mjs`)

10 situações capturadas do jogo rodando (build de produção, preset Alto, 1920×1080), sem edição:

| # | Situação | Arquivo |
|---|---|---|
| 1 | Andando em 3ª pessoa no Centro | `screenshots/01-andando-terceira-pessoa.png` |
| 2 | 1ª pessoa com pistola | `screenshots/02-primeira-pessoa.png` |
| 3 | Dirigindo (câmera de perseguição, 84 km/h) | `screenshots/03-dirigindo.png` |
| 4 | Centro de dia | `screenshots/04-centro-dia.png` |
| 5 | Centro à noite (postes, janelas, faróis) | `screenshots/05-centro-noite.png` |
| 6 | Pedestres e trânsito | `screenshots/06-pedestres-transito.png` |
| 7 | Perseguição policial | `screenshots/07-policia.png` |
| 8 | Combate | `screenshots/08-combate.png` |
| 9 | Interior (apartamento) | `screenshots/09-interior.png` |
| 10 | Chuva (asfalto molhado) | `screenshots/10-chuva.png` |

Folha de contato: `screenshots/contact-sheet.jpg`. O FPS gravado em `screenshots/index.json` é instantâneo, logo
após teleportar a câmera (com streaming em andamento) — não serve como medida de desempenho; ver
[RELATORIO-DESEMPENHO.md](RELATORIO-DESEMPENHO.md).

Problemas encontrados pelo QA visual e corrigidos antes da entrega: rosto do próprio personagem visível em 1ª pessoa
(corte no pescoço), cúpula salmão no horizonte (relevo externo limitado), fachadas uniformes à noite (shader de
janelas), noites escuras demais (lua/céu/exposição), piso e teto do interior com cor/luz exageradas, marina vazia
(iates e jet skis adicionados).

## 3. Outros testes executados

| Teste | Resultado |
|---|---|
| `npm run build` (tsc + Vite) | OK, `dist/` 58 MB |
| Hospedagem estática em subdiretório (`tools/serve-sub.mjs`, `/porto-sereno/`) | OK — todos os assets por caminho relativo (testes acima) |
| Troca de preset durante o jogo | Médio ↔ Cinemático sem travar (maior intervalo entre quadros medido ≤ 317 ms); de/para Baixo ~4 s de compilação, com aviso |
| Áudio | `AudioContext` ativo após o primeiro clique; motor responde à rotação; troca de rádio; 0 erros |
| Física após remover viaturas | Corrigido pânico do Rapier ("unreachable") ao acessar veículo já removido; teste da polícia repetido sem erro |

## 4. Não testado

- Firefox, Safari, navegadores móveis, GPUs integradas, outras resoluções além de 1080p (e 1600×900 nas capturas
  de depuração).
- Sessões longas (> 30 min) para vazamento de memória — o heap JS ficou estável durante as medições (~370–800 MB
  conforme o preset), mas não houve um teste de resistência.
- Publicação real em GitHub Pages / Netlify / Vercel (não autorizada); só simulada localmente.
