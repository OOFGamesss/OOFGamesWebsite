import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { iconMarkup } from './src/components/icons.js';

const projectRoot = resolve(import.meta.dirname);
const root = resolve(projectRoot, 'src');
const publicDir = resolve(projectRoot, 'public');
const outDir = resolve(projectRoot, 'dist');

function gameImageManifests() {
  const generateManifests = () => {
    const baseDir = resolve(publicDir, 'game-images');
    if (!existsSync(baseDir)) return;

    for (const entry of readdirSync(baseDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;

      const gameDir = resolve(baseDir, entry.name);
      const images = readdirSync(gameDir)
        .filter((name) => /^\d+\.png$/i.test(name))
        .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));

      writeFileSync(resolve(gameDir, 'manifest.json'), JSON.stringify(images));
    }
  };

  return {
    name: 'game-image-manifests',
    buildStart: generateManifests,
    configureServer: generateManifests
  };
}

function siteNav() {
  const partialPath = resolve(root, 'partials/site-nav.html');
  return {
    name: 'site-nav',
    configureServer(server) {
      server.watcher.on('change', (changedPath) => {
        if (resolve(changedPath) === partialPath) server.ws.send({ type: 'full-reload' });
      });
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const partial = readFileSync(partialPath, 'utf8').trimEnd();
        return html.replace(/<body[^>]*>/, (bodyTag) => `${bodyTag}\n    ${partial}`);
      }
    }
  };
}

function siteIcons() {
  const placeholder = /<i data-icon="([^"]*)"(?: class="([^"]*)")?><\/i>/g;
  return {
    name: 'site-icons',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html.replace(placeholder, (_match, name, extraClasses) => iconMarkup(name, extraClasses));
      }
    }
  };
}

function prettyPathDevFallback(name, prefix, reserved = []) {
  const index = `${prefix}index.html`;
  return {
    name,
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const url = req.url || '';
        if (url.startsWith(prefix) && !url.startsWith(index)) {
          const restPath = url.slice(prefix.length).split('?')[0].replace(/^\/+|\/+$/g, '');
          if (restPath && !reserved.includes(restPath) && !restPath.includes('/') && !restPath.includes('.')) {
            req.url = index;
          }
        }
        next();
      });
    },
  };
}

const chocoboRaceDevFallback = () =>
  prettyPathDevFallback('chocobo-race-dev-fallback', '/chocobo-racing/race/');
const drtBracketDevFallback = () =>
  prettyPathDevFallback('drt-bracket-dev-fallback', '/mini-games-emporium/drt/bracket/', ['demo']);
const vaultDevFallback = () =>
  prettyPathDevFallback('vault-dev-fallback', '/ishgardian-vaults/vault/');

function devCspAllowsViteClient() {
  const devSources = 'ws://localhost:* http://localhost:* ws://127.0.0.1:* http://127.0.0.1:*';
  return {
    name: 'dev-csp-allows-vite-client',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(
        /(http-equiv="Content-Security-Policy"[\s\S]*?connect-src )([^;"]*)/,
        (_match, head, sources) => `${head}${sources} ${devSources}`
      );
    },
  };
}

function sitemap() {
  const origin = 'https://oofgames.fyi';
  return {
    name: 'sitemap',
    apply: 'build',
    enforce: 'post',
    writeBundle(_options, bundle) {
      const urls = Object.values(bundle)
        .filter((chunk) => chunk.type === 'asset' && chunk.fileName.endsWith('.html'))
        .filter((chunk) => !/<meta\s+name="robots"[^>]*noindex/i.test(String(chunk.source)))
        .map((chunk) => `${origin}/${chunk.fileName.replace(/(^|\/)index\.html$/, '$1')}`)
        .sort();

      const body = urls.map((url) => `  <url><loc>${url}</loc></url>`).join('\n');
      writeFileSync(
        resolve(outDir, 'sitemap.xml'),
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`
      );
    }
  };
}

export default defineConfig({
  root,
  publicDir,
  plugins: [tailwindcss(), gameImageManifests(), siteNav(), siteIcons(), chocoboRaceDevFallback(), drtBracketDevFallback(), vaultDevFallback(), devCspAllowsViteClient(), sitemap()],
  build: {
    outDir,
    emptyOutDir: true,
    rollupOptions: {
      input: {
        hub: resolve(root, 'index.html'),
        notFound: resolve(root, '404.html'),
        account: resolve(root, 'account/index.html'),
        admin: resolve(root, 'admin/index.html'),
        developer: resolve(root, 'developer/index.html'),
        aethericFlow: resolve(root, 'aetheric-flow/index.html'),
        bardicMemory: resolve(root, 'bardic-memory/index.html'),
        gambaWhere: resolve(root, 'gamba-where/index.html'),
        spinTheBottle: resolve(root, 'spin-the-bottle/index.html'),
        truthOrDare: resolve(root, 'truth-or-dare/index.html'),
        lottery: resolve(root, 'lottery/index.html'),
        chocoboRacing: resolve(root, 'chocobo-racing/index.html'),
        chocoboRace: resolve(root, 'chocobo-racing/race/index.html'),
        ishgardianVaults: resolve(root, 'ishgardian-vaults/index.html'),
        ishgardianVaultsVault: resolve(root, 'ishgardian-vaults/vault/index.html'),
        minigamesEmporium: resolve(root, 'mini-games-emporium/index.html'),
        eightBallPool: resolve(root, 'mini-games-emporium/8ballpool/index.html'),
        bar777: resolve(root, 'mini-games-emporium/bar777/index.html'),
        beerpong: resolve(root, 'mini-games-emporium/beerpong/index.html'),
        coincollector: resolve(root, 'mini-games-emporium/coincollector/index.html'),
        darts: resolve(root, 'mini-games-emporium/darts/index.html'),
        dealornodeal: resolve(root, 'mini-games-emporium/dealornodeal/index.html'),
        drt: resolve(root, 'mini-games-emporium/drt/index.html'),
        drtBracket: resolve(root, 'mini-games-emporium/drt/bracket/index.html'),
        higherlower: resolve(root, 'mini-games-emporium/higherlower/index.html'),
        minefieldgambit: resolve(root, 'mini-games-emporium/minefieldgambit/index.html'),
        raffle: resolve(root, 'mini-games-emporium/raffle/index.html'),
        raidboss: resolve(root, 'mini-games-emporium/raidboss/index.html'),
        russianroulette: resolve(root, 'mini-games-emporium/russianroulette/index.html'),
        votingmadness: resolve(root, 'mini-games-emporium/votingmadness/index.html')
      }
    }
  }
});
