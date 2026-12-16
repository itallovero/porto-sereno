# Instruções para o agente que vai subir este projeto ao GitHub

Você (Antigravity, Claude ou outro agente) recebeu este projeto em três zips. Seu trabalho é **colocar o projeto no
repositório GitHub do dono** e **ativar o GitHub Pages**, para o jogo abrir no navegador pelo link do Pages.
Não é preciso mudar o código do jogo.

## Pacote em 3 partes

O projeto chega em três zips **independentes**, cada um com menos de 30 MiB:

| Arquivo | Conteúdo |
|---|---|
| `porto-sereno-parte1de3.zip` | código, documentação, ferramentas, este arquivo, `public/assets/world`, `weapons`, `interiors` |
| `porto-sereno-parte2de3.zip` | `public/assets/vehicles`, `chars`, `props` |
| `porto-sereno-parte3de3.zip` | `docs/screenshots` (capturas citadas na documentação) |

Os três têm a mesma pasta raiz, `porto-sereno/`. **Extraia os três no mesmo diretório**: as pastas se juntam,
sem arquivos repetidos. Faltando qualquer parte, o jogo não carrega (2) ou a documentação fica sem imagens (3).
Depois de extrair, confira:

```bash
ls porto-sereno/public/assets   # chars interiors manifest.json props vehicles weapons world
ls porto-sereno/docs/screenshots | wc -l   # 12 (10 PNG + contact-sheet.jpg + index.json)
```

Total esperado: **162 arquivos** em `porto-sereno/` (`find porto-sereno -type f | wc -l`).

## O que é o projeto

**Porto Sereno**: jogo 3D de mundo aberto para navegador. Site 100% estático, feito com Vite + TypeScript +
three.js + Rapier (WASM). Não tem backend, banco de dados nem chaves de API. `npm run build` gera `dist/`.

Já vem pronto:

- `.github/workflows/pages.yml`: compila e publica no GitHub Pages a cada push na branch `main`.
- `vite.config.ts` com `base: './'`: o site funciona em qualquer subdiretório (`https://<usuario>.github.io/<repo>/`),
  então **o nome do repositório não importa** e não é preciso configurar caminhos.
- `.gitignore` deixando de fora `node_modules/`, `dist/`, `assets 3D game/`, `tools/out/` e `*.zip`.
- `public/assets/` (~52 MB): os modelos 3D já otimizados. **Eles precisam ir para o repositório.** O maior arquivo
  tem ~12 MB, abaixo do limite de 100 MB do GitHub, então **Git LFS não é necessário**.

## Passo a passo

O dono do repositório vai informar a URL do repositório (ex.: `https://github.com/<usuario>/<repo>.git`) e dar
acesso a você. Use só essa URL.

1. **Descompacte as três partes** no mesmo diretório (ver acima) e entre na pasta `porto-sereno/`.
2. **Confira** que **não existem** as pastas `assets 3D game/`, `node_modules/` nem `dist/`. Se existirem, não as
   envie (o `.gitignore` já as exclui).
3. **(Recomendado) teste o build** localmente, com Node.js 22 ou mais recente:
   ```bash
   npm ci
   npm run build
   ```
   Deve terminar sem erros e criar `dist/index.html`. O Playwright está nas devDependencies só para os testes
   locais; se o `npm ci` tentar baixar navegadores e falhar, rode com `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`.
4. **Envie para o GitHub**:
   ```bash
   git init -b main
   git add .
   git commit -m "Porto Sereno: jogo 3D de mundo aberto para navegador"
   git remote add origin <URL-DO-REPOSITORIO>
   git push -u origin main
   ```
   Se o repositório já tiver commits (por exemplo, um README criado pelo GitHub), faça
   `git pull origin main --allow-unrelated-histories` antes do push, resolva conflitos mantendo os arquivos deste
   projeto e só então envie. **Não use `git push --force`** sem o dono pedir.
5. **Ative o GitHub Pages**: no repositório, *Settings → Pages → Build and deployment → Source:* **GitHub Actions**.
   Com o GitHub CLI e permissão de administrador, o equivalente é:
   ```bash
   gh api -X POST repos/<usuario>/<repo>/pages -f build_type=workflow
   ```
   Depois rode o workflow de novo (*Actions → Deploy GitHub Pages → Re-run*, ou `gh workflow run pages.yml`), porque
   o primeiro push pode ter acontecido antes do Pages estar ativo.
6. **Verifique**: espere o workflow ficar verde em *Actions* e abra `https://<usuario>.github.io/<repo>/`.
   O jogo deve mostrar uma tela de carregamento (cerca de 53 MB de download) e depois o menu com
   *Novo jogo / Configurações / Controles / Créditos*. No console do navegador não deve haver erros 404.
7. **Entregue ao dono** o link do repositório e o link do Pages.

## Regras importantes

- **Repositório privado**: no plano gratuito do GitHub, o Pages só funciona em repositório **público**. Se o
  repositório for privado e a conta for gratuita, avise o dono **antes** de mudar a visibilidade. Não mude por conta
  própria.
- **Não envie os modelos originais** (`assets 3D game/`). Eles não estão no zip e não devem ser adicionados.
- **Mantenha `VGB-CREDITS.md` e a tela "Créditos" do jogo**: as licenças CC-BY dos modelos exigem a atribuição.
- **Uso não comercial**: alguns modelos são CC-BY-NC / CC-BY-NC-SA. Não adicione anúncios, doações nem venda.
- **Não altere** `base: './'` em `vite.config.ts`, não troque o gerenciador de pacotes e não remova o `tsc` do
  script `build`. Se o build falhar, informe o erro ao dono em vez de desligar a verificação.
- Não há segredos neste projeto. Não crie variáveis de ambiente nem tokens no repositório.

## Se algo der errado

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| Workflow falha em `npm ci` | versão do Node | o workflow já usa Node 22; localmente use Node 22+ |
| Workflow verde, mas o link dá 404 | Pages não ativado ou Source = "Deploy from a branch" | mude Source para **GitHub Actions** e rode o workflow de novo |
| Página abre em branco e o console mostra 404 em `/assets/...` | `base` foi alterado | volte `base: './'` em `vite.config.ts` |
| `remote: error: File ... exceeds 100 MB` | pasta de originais ou `dist/` entrou no commit | remova do índice (`git rm -r --cached <pasta>`) e faça um novo commit |
| Jogo lento | GPU fraca ou integrada | Configurações → Gráficos → preset Baixo ou Médio (é esperado; veja `docs/RELATORIO-DESEMPENHO.md`) |

## Onde está o resto

- `README.md`: visão geral e comandos.
- `docs/PUBLICACAO.md`: alternativas (Netlify, Vercel).
- `docs/ARQUITETURA.md`, `docs/CONTROLES.md`, `docs/LIMITACOES.md`, `docs/RELATORIO-TESTES.md`,
  `docs/RELATORIO-DESEMPENHO.md`, `docs/CATALOGO-ASSETS.md`.
- `npm run assets` (reprocessar os modelos) **não funciona fora da máquina original**, porque depende dos
  originais e de caminhos locais. Não é necessário para publicar.
