# Publicação — Porto Sereno

O projeto **não foi publicado**. Está pronto para hospedagem estática gratuita; publicar é uma decisão do dono do
projeto. Antes de publicar, leia as licenças em [../VGB-CREDITS.md](../VGB-CREDITS.md) (uso **não comercial**).

## 1. Gerar o build

```bash
npm install
npm run build        # gera dist/ (~59 MB, quase tudo assets)
```

`dist/` é autocontido: `index.html`, `assets/*.js` (inclui o WASM do Rapier) e `assets/<pasta>/*.glb`.
Todos os caminhos são relativos (`base: './'`), então ele funciona na raiz de um domínio **ou em subdiretório**.

Conferir localmente antes de subir:

```bash
npm run preview                                   # raiz: http://localhost:4173
node tools/serve-sub.mjs 4180 /porto-sereno/ dist # subdiretório: http://localhost:4180/porto-sereno/
node tools/e2e.mjs --url http://localhost:4180/porto-sereno/ --out docs/test-results-prod.json
```

(No Git Bash do Windows, prefixe `MSYS_NO_PATHCONV=1` ao comando do `serve-sub`, senão `/porto-sereno/` vira um
caminho de disco.)

## 2. Opções de hospedagem (todas gratuitas para este uso)

### GitHub Pages

1. Crie um repositório e envie o código **sem** a pasta `assets 3D game/` (já fora do build; adicione ao `.gitignore`).
   `public/assets/` (otimizados) precisa ir junto.
2. Em *Settings → Pages*, escolha *GitHub Actions*. O workflow já está no projeto em `.github/workflows/pages.yml`
   (versão resumida abaixo; o arquivo real usa Node 22, exigido pelo Vite 8):

```yaml
name: pages
on: { push: { branches: [main] } }
permissions: { contents: read, pages: write, id-token: write }
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: { name: github-pages }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm ci && npm run build
      - uses: actions/upload-pages-artifact@v3
        with: { path: dist }
      - uses: actions/deploy-pages@v4
```

O site fica em `https://<usuário>.github.io/<repositório>/` — o caso de subdiretório testado acima.
Limites do GitHub Pages: site até 1 GB e arquivos até 100 MB (o maior GLB tem ~12 MB).

### Netlify

*Add new site → Deploy manually* e arraste a pasta `dist/`, ou conecte o repositório com:
build command `npm run build`, publish directory `dist`.

### Vercel

Importe o repositório: framework *Vite*, build `npm run build`, output `dist`. Ou, com a CLI: `npx vercel deploy dist`.

## 3. Cabeçalhos recomendados (opcional)

Os GLB e os JS têm nomes com hash ou mudam raramente; cache longo ajuda nas visitas seguintes.
Netlify (`dist/_headers`, crie em `public/_headers` para ir no build):

```
/assets/*
  Cache-Control: public, max-age=31536000, immutable
```

O jogo **não** precisa de `SharedArrayBuffer`, então não exige COOP/COEP.

## 4. Checklist antes de publicar

- [ ] `npm run build` sem erros
- [ ] `node tools/e2e.mjs --url <url do build>` com 21/21 PASS
- [ ] Créditos visíveis aos jogadores: a tela **Créditos** do menu lista autor e licença de cada modelo (exigência CC-BY)
- [ ] Nenhum arquivo de `assets 3D game/` no repositório público
- [ ] Ciente de que os assets NC impedem monetização
