# Limitações conhecidas — Porto Sereno

O que **não** foi feito, ou funciona só em parte. Nada desta lista está apresentado como pronto em outro lugar.

## Jogabilidade

- **Fuzil e rifle de precisão usam a pose de mira de pistola** (uma mão). A biblioteca de animações disponível
  (Universal Animation Library) só tem clipes `Pistol_*`; não há pose de duas mãos para armas longas.
- **Sem barcos, jet skis, motos nem helicópteros pilotáveis.** Iates, bote e jet skis existem como cenário na baía;
  só carros e ônibus são dirigíveis. A moto policial dos assets não foi usada (658 mil triângulos).
- **Sem tiro de dentro do veículo** (drive-by).
- **Interiores: só dois** (apartamento do Rafa e Lanchonete Brisa). As demais janelas da cidade são fachadas com
  janelas acesas simuladas por shader, não salas reais. Os interiores ficam num espaço separado sob a cidade, com
  transição por fade (não há vista contínua rua ↔ interior).
- **Viagens longas nos testes automáticos usam teleporte**; no jogo, o percurso é feito dirigindo normalmente.
- **NPCs**: de 12 a 44 pedestres e de 10 a 32 carros de trânsito ativos ao redor do jogador, conforme o preset (orçamento de CPU);
  não há rotina diária (casa/trabalho), apenas caminhada, fuga e reações.
- **Polícia**: não há helicópteros, barreiras nem unidades especiais nos níveis 4–5 — só mais viaturas, mais rápidas e
  mais agressivas.
- **Diálogos legendados, sem voz.** Não havia vozes nos assets e não foi usada síntese de voz.
- **Sem cutscenes animadas com captura de movimento**: as cenas usam a câmera do jogo, letterbox, legendas e as
  animações existentes.
- **Ônibus**: freia e acelera de forma simplificada (física de carro escalada para 9 t).

## Gráficos e desempenho

- **Trocar para ou de "Baixo" recompila os shaders** (~4 s com aviso na tela), porque Baixo desliga as luzes
  pontuais. Entre Médio, Alto, Ultra e Cinemático a troca é imediata.
- **Cinemático fica em ~30–35 FPS** na máquina de referência (1080p, RTX 4060) — ver relatório de desempenho. É um modo
  para capturas/apreciação, não para jogar a 60.
- **Ultra não sustenta 60 FPS travados**: média de 49,8–58,6 FPS conforme a cena. **Alto cai para ~56 FPS** no trecho mais denso do Centro (60 estáveis nas demais cenas medidas).
- **Perseguições grandes** (4+ viaturas, muitos efeitos) chegam a ~5.400 draw calls e derrubam o FPS momentaneamente.
- **Texturas em WebP, não KTX2/Basis**: o KTX2 reduziria a memória de GPU, mas não foi possível validar o
  codificador nesta máquina; WebP diminui o download, não a VRAM.
- **Sem WebGPU**: o renderizador é WebGL2 (three.js `WebGLRenderer`). O pós-processamento atual depende dele.
- **Reflexos**: mapa de ambiente por hora do dia + Fresnel; **não há reflexos em tempo real** (SSR/planar) em poças
  e vidros.
- **Desempenho medido apenas em uma máquina** (RTX 4060, Windows 11, Chrome/ANGLE D3D11). Não há números para
  GPUs integradas, Macs, Firefox ou Safari. O jogo detecta poucas capacidades e começa em "Alto".
- **Avisos do three.js no console** (não são erros): `THREE.Clock` obsoleto, `PCFSoftShadowMap` substituído por
  `PCFShadowMap`, e um aviso do compilador HLSL (X3577) num shader interno do three.js.

## Plataforma

- **Só teclado e mouse.** Sem suporte a gamepad nem a toque/celular.
- **Navegadores testados: Chromium (Chrome/Edge via Playwright).** Firefox e Safari não foram testados.
- **Tela cheia** foi testada via Fullscreen API no Chromium automatizado; o atalho F11 do próprio navegador pode
  ter comportamento diferente do F11 tratado pelo jogo.
- **Download inicial grande**: ~53 MB de assets (cache HTTP do navegador acelera as visitas seguintes; não há
  Service Worker/modo offline).
- **Áudio** sintetizado: sem arquivos de música licenciados; a qualidade sonora é limitada à síntese procedural.

## Licenças

- Modelos **CC-BY-NC / CC-BY-NC-SA** impedem uso comercial do jogo publicado com esses assets. Para uso comercial,
  seria preciso trocar os carros esportivos, a viatura e o ônibus.
- Os carros reproduzem modelos de fabricantes reais; emblemas podem aparecer nas texturas. Os nomes no jogo são
  fictícios, mas para distribuição ampla recomenda-se remover os emblemas das texturas.
- Os arquivos originais de `assets 3D game/` **não devem** ser enviados a um repositório público (o build só inclui
  as versões otimizadas, com créditos em `VGB-CREDITS.md`).
