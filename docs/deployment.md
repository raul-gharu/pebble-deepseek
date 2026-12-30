# Building and Hosting

Pebble the Penguin builds to a self-contained static site in `dist/`. There is no backend, no
server-side code, no API keys, no environment variables, no analytics or telemetry, and no service
worker or PWA manifest.

## Live site (GitHub Pages)

The game is published at **https://raul-gharu.github.io/pebble-deepseek/** from the public
repository `raul-gharu/pebble-deepseek`. `.github/workflows/deploy.yml` deploys it:

- **Trigger:** every push to `main`, plus manual runs (`workflow_dispatch`, or
  `gh workflow run deploy.yml -R raul-gharu/pebble-deepseek --ref main`).
- **Build job:** Node 20, `npm ci`, `npm run check`, `npm run build`, then uploads `dist/` as the
  Pages artefact.
- **Deploy job:** `actions/deploy-pages@v4` into the `github-pages` environment. The job summary
  prints the page URL.
- **Repository setting required once:** Settings → Pages → Build and deployment → Source must be
  **GitHub Actions**. The workflow cannot create the Pages site itself (`GITHUB_TOKEN` gets
  “Resource not accessible by integration” from the create-Pages endpoint), so if Pages is ever
  switched off, turn it back on there and re-run the workflow.
- **Sub-path hosting:** the site is served from `/pebble-deepseek/`. Vite's `base: './'` and the
  asset loader's `./assets/` handling make this work with the same build used at a domain root.
- **Caching:** Pages serves `index.html` with revalidation and hashed bundles under `assets/`;
  art and audio under `assets/` are not content-hashed, so hard-refresh once if regenerated files
  look stale.
- **Custom domain:** add it under Settings → Pages; no code change is needed because all paths are
  relative.
- **What is made public:** everything in the repository (source, docs, `evidence/` screenshots,
  generated assets) and the Pages site itself. No secrets exist in the repository, and the game
  stores progress only in each visitor's `localStorage`.

## Build

Requirements: Node.js 20 LTS or newer and npm (developed and tested with Node 20.20.2 and npm 10.8.2). Python is not needed unless you regenerate art or audio.

```bash
npm ci                 # install exactly the locked dependency versions
npm run build          # tsc --noEmit && vite build  ->  dist/
npm run preview        # serve dist/ locally at http://127.0.0.1:4173
npm run check          # typecheck + lint + Vitest + level validation
npm run test:e2e       # Playwright, builds dist/ and serves it on :4173 unless PW_BASE_URL is set
```

`npm run build` output:

- `dist/index.html` (about 0.9 kB) — loads the bundle with relative `./assets/…` URLs;
- `dist/assets/index-<hash>.js` (Phaser 4 bundled in; about 1.73 MB, 468 kB gzip);
- `dist/assets/index-<hash>.css` (about 12 kB, 3.5 kB gzip);
- `dist/assets/**` — the generated art, music and sound files copied from `public/assets/` (about 23 MB on disk, dominated by the 22.4 MB of uncompressed WAV music);
- `dist/favicon.png`.

Vite is configured with `base: './'` (`vite.config.ts`), and the asset loader resolves `./assets/` against `document.baseURI`, so the same build works at a domain root (`https://example.com/`) or under any sub-path (`https://example.com/pebble/`) without rebuilding. `vite preview` binds to `127.0.0.1` only.

## Serving requirements

- **Serve over HTTP or HTTPS from a static file server.** Opening `dist/index.html` via `file://` does not work: browsers block module scripts and the game fetches assets over HTTP. Any static host or reverse proxy works (nginx, Apache, Caddy, object storage + CDN, an intranet server).
- **MIME types**: `.js` must be served as `text/javascript` (or `application/javascript`), `.css` as `text/css`, `.png` as `image/png`, `.wav` as `audio/wav`, `.json` as `application/json`.
- **Single page, no rewrites needed.** There is no client-side router; only `/` and the static asset paths are requested.
- **Caching**: `index.html` should be served with `Cache-Control: no-cache` so new hashed bundles are picked up; `assets/index-<hash>.js|css` are content-hashed and can be cached immutably. `assets/**` (art, audio) are not hashed, so give them a moderate cache lifetime or revalidate; if you replace generated files, returning visitors may keep old copies until their cache expires.
- **Compression**: enable gzip or brotli for `.js`, `.css`, `.json` and `.html`. Do not transcode the WAVs on the fly unless you also change the manifest filenames.
- **HTTPS** is recommended so the site can be reached from phones and so browser features behave consistently; `localhost` works over plain HTTP for development.
- **No secrets in the build.** There is nothing to configure.

## Privacy model

The game is private by design:

- All progress and settings are stored in the browser's `localStorage` under the keys `pebble.settings`, `pebble.introSeen` and `pebble.run` (one unfinished run). If storage is unavailable (private browsing, blocked cookies, quota), saves fall back to in-memory storage for that session. Nothing is sent anywhere; `src/` contains no `fetch`, XHR, WebSocket or beacon calls.
- Settings include a global mute and separate music/SFX volumes, stored locally.
- Because saves are scoped to the browser origin, moving the game to a different hostname/port/path scheme means players start fresh unless the origin stays the same. Serving at `https://host/pebble/` keeps saves separate from other apps on the same host only by key name, not by security.
- Clearing site data resets progress and settings.

## Private or self-hosted copies

The original brief asked for a playable build that could be hosted privately, with access control at the hosting layer rather than in the app. The same build can still be hosted that way; any of these achieve it with no game changes:

1. **Authenticated reverse proxy** in front of a static directory. Example nginx location (basic auth over TLS):

   ```nginx
   location /pebble/ {
     alias /srv/pebble/dist/;
     try_files $uri $uri/ =404;
     auth_basic "Pebble (private)";
     auth_basic_user_file /etc/nginx/pebble.htpasswd;
     add_header Cache-Control "no-cache" always;
   }
   location /pebble/assets/ {
     alias /srv/pebble/dist/assets/;
     auth_basic "Pebble (private)";
     auth_basic_user_file /etc/nginx/pebble.htpasswd;
   }
   ```

   (Prefer `expires`/`add_header` rules tuned to the caching notes above; the important part is that both the document and every asset path sit behind the same auth.)

2. **An access-controlled static hosting platform**: a private bucket/container behind signed-in access, an intranet site, or a service such as Cloudflare Access, Netlify/Cloudflare/Vercel password or SSO protection, or GitHub Pages restricted to an organisation. Configure the access rule on the platform; upload the contents of `dist/` as the site root (or under a sub-path).
3. **A private network**: VPN or LAN-only host. This is still access control, just at the network layer.

Things that are **not** privacy controls:

- An unlisted or hard-to-guess URL. Anyone with the link (or a referrer/log/history) can open it; bots find URLs too.
- Hiding the link in the app, `robots.txt`, or client-side "password" prompts. Anything shipped to the browser can be read and bypassed; do not add fake authentication to the client.

If access control is provided by a third-party proxy (for example an SSO gateway), confirm that it also covers the `assets/` sub-tree — otherwise the game shell loads but silently fails to fetch sprites and audio.

## Deployment checklist

1. `npm ci && npm run check && npm run test:e2e && npm run build` all pass on the machine that produces the artefact.
2. Copy the whole `dist/` directory to the host (not just `index.html`), including hidden-free `assets/` and `favicon.png`.
3. Put the hosting-layer access control in front of the root and all assets; test in a private/incognito window that an unauthenticated request is refused for `index.html`, the JS bundle and `public/assets/...` paths.
4. Open the site over HTTPS, play through the title, first-run intro and first section, and confirm there are no console errors and that audio starts after the first key press or tap (browsers block audio until a user gesture).
5. Confirm saves persist after a reload and "Continue" appears on the title screen.
6. Only deploy with the project owner's explicit authorisation. The `main` branch pushes to the public GitHub Pages site described above; deploy builds from other branches or to other hosts only when intended.

## Troubleshooting

- **Blank page over `file://`** — serve from HTTP instead.
- **Black canvas or missing art/audio in the console** — asset URLs 404: check the site is served from the directory that contains `assets/`, that sub-path hosting keeps the trailing slash (`/pebble/`), and that access control lets asset requests through.
- **No sound until a click/keypress** — expected browser autoplay policy; the first gesture unlocks audio. Mute is in Settings.
- **Saves not persisting** — storage is disabled or the site is opened from a different origin each time (for example switching between `localhost` and `127.0.0.1`).
- **Slow frame rate on low-end machines** — set Settings → Render quality to Low (Canvas renderer) or leave it on Auto, which chooses Low on devices reporting 2 or fewer CPU cores / 2 GB or less device memory, Medium on touch devices and High elsewhere.
