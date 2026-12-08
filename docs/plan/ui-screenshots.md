# Taking UI screenshots with real data

Use one shell script that starts everything in the background, takes the screenshots, then kills what it started, all
inside a single foreground command. Never leave servers running. Each task uses its own ports (`<api>` / `<mock>`):
UI-2 18210/18211, UI-3 18310/18311, UI-4 18410/18411, fix tasks 18510/18511.

```bash
mise run dev:infra:up && bun services/api/src/main.ts migrate
(cd apps/mobile && bunx expo export -p web --output-dir dist/web)
PORT=<mock> bun scripts/mock-provider.ts & MOCK=$!
HECTOR_HTTP_PORT=<api> HECTOR_PUBLIC_URL=http://localhost:<api> HECTOR_WEB_DIR=$PWD/apps/mobile/dist/web \
  bun services/api/src/main.ts serve & API=$!
sleep 4
HECTOR_DEMO_URL=http://localhost:<api> HECTOR_DEMO_MOCK_URL=http://127.0.0.1:<mock>/v1 bun scripts/ui-demo-seed.ts > /tmp/<task>-seed.json
bunx playwright@1.57.0 ... (or a Bun script that uses playwright from bunx), reading the cookies from the seed output
kill $API $MOCK
```

- A fresh private database needs `create extension if not exists vector` run as the superuser before `migrate`.
- The seed creates an admin user, a mock provider with two models, a model chain and two chats, and prints
  `{"cookies":{"hector_at":…,"hector_rt":…}}`. Add them with `context.addCookies([{ name, value, url: 'http://localhost:<api>' }])`.
- To get richer assistant replies (markdown, code), run your own mock under `/tmp`, copied from `scripts/mock-provider.ts`,
  that streams a markdown answer. Don't change `scripts/mock-provider.ts`: kind uses a byte copy of it.
- Sizes: phone 430×932 and desktop 1440×900. Take both color schemes with `colorScheme: 'dark' | 'light'` on the
  Playwright context. Save to `/tmp/hector-ui/<screen>-<scheme>-<size>.png`.

- Many screenshots in one run trip the per-IP rate limit: start the api with `HECTOR_RATE_IP_PER_MIN` raised. The script
  serves `HECTOR_WEB_DIR` as built, so re-run `bunx expo export -p web --output-dir dist/web` after every app change.
