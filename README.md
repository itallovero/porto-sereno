# Porto Sereno

Jogo de ação em mundo aberto, 3D, **100% no navegador** (Chrome/Edge), inspirado no gênero "GTA-like".
História, cidade, personagens e nomes são originais. Sem instalação, sem servidor de jogo, sem serviços pagos:
é um site estático (HTML + JS + WebAssembly + GLB) que salva o progresso no `localStorage`.

Feito com **three.js r187** (WebGL2), **Rapier 0.21** (física em WASM), **Vite 8** e **TypeScript**, usando os
modelos da pasta `assets 3D game/` (auditados, convertidos e otimizados) e a biblioteca da skill VGB
(animações, kit urbano e mobília com licença verificada).

![Contato das 10 situações de QA](docs/screenshots/contact-sheet.jpg)

## Rodar localmente

Requisitos: Node.js 22+ (ou 20.19+) e um navegador com WebGL2 (Chrome ou Edge atualizados; GPU dedicada recomendada).

```bash
npm install
npm run dev          # http://localhost:5173
```

| Comando | O que faz |
|---|---|
| `npm run dev` | Servidor de desenvolvimento (Vite) |
| `npm run build` | Verificação de tipos (`tsc --noEmit`) + build de produção em `dist/` |
| `npm run preview` | Serve o build em `http://localhost:4173` |
| `npm test` | Testes ponta a ponta no navegador real (Playwright) — precisa do jogo rodando (padrão: `http://localhost:5173/`) |
| `npm run assets` | Reprocessa os assets (`assets 3D game/` → `public/assets/`); os originais nunca são alterados |

Parâmetros de URL úteis: `?preset=low|medium|high|ultra|cinematic`, `?autostart=1` (pula o menu),
`?nointro=1` (não inicia a missão 1 automaticamente), `?continue=1` (com `autostart`, carrega o save).

## O que há no jogo

- **Cidade de Porto Sereno**: Centro (modelo urbano denso), bairros gerados por módulos (Porto Velho, Jardim Sereno,
  Parque das Amendoeiras, Bairro Comercial), orla, praia e baía; streaming de quarteirões por distância.
- **Interiores acessíveis**: apartamento do Rafa (dormir/salvar) e Lanchonete Brisa (comprar comida, atendente).
- **Jogador**: andar, correr, sprint, pular, agachar, 1ª/3ª pessoa, mirar, atirar, socar, recarregar, entrar/sair de veículos,
  roubar carros, vida e colete, inventário.
- **Veículos**: 17 modelos com física de suspensão (Rapier), tração, freio de mão/drift, peso e dirigibilidade próprios,
  danos, fumaça e explosão, faróis/lanternas, buzina, sirene das viaturas.
- **Mundo vivo**: pedestres, trânsito com faixas, semáforos e cruzamentos, ciclo dia/noite, clima (nublado, chuva,
  tempestade com relâmpagos, asfalto molhado).
- **Polícia**: 1–5 estrelas, testemunhas e linha de visão, viaturas que perseguem e cercam, policiais que desembarcam e
  atiram, área de busca, despistar e decaimento.
- **Combate**: pistola, pistola de choque, fuzil, rifle de precisão (modelos dos assets), munição, recarga, recuo,
  traçantes, impactos, sangue, marcador de acerto, corpo a corpo.
- **História e conteúdo**: 6 missões principais com cenas, diálogos legendados e final; corridas, entregas,
  assaltos de rua aleatórios, 10 pacotes escondidos, lojas (armas, comida, oficina/pintura), economia.
- **Áudio procedural** (Web Audio): motores, pneus, tiros, impactos, explosões, passos, sirenes, buzinas, ambiente
  (cidade, vento, chuva, mar, pássaros, grilos) e **duas rádios com música original gerada em tempo real**.
- **Interface**: menu, carregamento com progresso, HUD, minimapa, mapa, inventário, pausa, configurações (gráficos,
  áudio, controles), 5 presets gráficos, tela cheia.

## Documentação

| Documento | Conteúdo |
|---|---|
| [docs/CONTROLES.md](docs/CONTROLES.md) | Teclado e mouse |
| [docs/ARQUITETURA.md](docs/ARQUITETURA.md) | Módulos, loop, física, renderização, streaming |
| [docs/CATALOGO-ASSETS.md](docs/CATALOGO-ASSETS.md) | Auditoria de `assets 3D game/`, o que foi usado, como foi processado |
| [VGB-CREDITS.md](VGB-CREDITS.md) | Créditos e licenças de todos os assets (obrigatório para CC-BY) |
| [docs/RELATORIO-TESTES.md](docs/RELATORIO-TESTES.md) | Testes automatizados e QA visual com evidência |
| [docs/RELATORIO-DESEMPENHO.md](docs/RELATORIO-DESEMPENHO.md) | Medições reais de FPS por preset |
| [docs/LIMITACOES.md](docs/LIMITACOES.md) | O que não foi feito ou funciona parcialmente |
| [docs/PUBLICACAO.md](docs/PUBLICACAO.md) | Como publicar (GitHub Pages, Netlify, Vercel) |
| [docs/screenshots/](docs/screenshots/) | Capturas reais do jogo (10 situações) |

## Estrutura

```
src/            código do jogo (TypeScript)
public/assets/  assets processados para a web (GLB + WebP + Meshopt)
assets 3D game/ originais fornecidos (não versionar em repositório público — ver licenças)
tools/          pipeline de assets (Node/Blender), testes e2e, medição de desempenho, QA visual
docs/           documentação, resultados de testes e capturas
dist/           build de produção (gerado)
```

## Licenças

O **código** é do projeto. Os **assets** têm licenças próprias (CC0, CC-BY-4.0, CC-BY-NC-4.0, CC-BY-NC-SA-4.0) listadas em
[VGB-CREDITS.md](VGB-CREDITS.md). Por causa dos modelos **NC (não comercial)**, o jogo publicado com eles **não pode ser
usado comercialmente**. Os modelos de carros reproduzem veículos reais; no jogo eles recebem nomes fictícios.
