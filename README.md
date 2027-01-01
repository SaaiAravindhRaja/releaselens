# ReleaseLens

ReleaseLens checks a website against approved Figma references, previews CSS fixes across selected screens, and exports a patch that improves the comparison without worsening another checked screen.

## Run locally

Requires Node.js 24 and pnpm.

```sh
pnpm install
pnpm exec playwright install chromium
pnpm test
pnpm demo
pnpm demo:apply
```

The demo starts a local storefront, compares its home and checkout screens with local reference renders, rejects a shared CSS change that damages the home screen, and accepts a scoped change. It writes screenshots, diff images, `report.html`, `report.json` and `repair.css` under `artifacts/`. Open `report.html` to compare the reference, actual and difference images. Numbered regions show where the largest clusters of changed pixels occur.

`pnpm demo:apply` copies the local example into a new `artifacts/local-demo-*` directory, restores the demo's known starting stylesheet in the copy, generates references for the current browser, applies a verified patch, and prints the before, verification and after reports. The checked-in example remains unchanged. Use `pnpm demo:apply --out path/to/new-directory` to choose an output outside the example directory. Failed runs may leave partial output for inspection. Choose a new directory to retry.

For a running application with checked-in PNG references and a real stylesheet repair, follow the [local project example](examples/local-project/README.md). It works without a Figma connection.

## HTTP service

```sh
pnpm start
open http://localhost:8080/console
curl http://localhost:8080/health
curl http://localhost:8080/status
curl http://localhost:8080/latest
curl -X POST http://localhost:8080/check
```

The service listens on `127.0.0.1` and `PORT` (default 8080). Set `RELEASELENS_HOST` to change the bind address. Open `/console` for the visual workspace; a browser navigating to `/` also opens it. API clients can request JSON at `/` for route information. `GET /status` reports live Fly Figma connector discovery alongside whether a check has been saved. `GET /latest` serves the most recent check (`404` before the first run). `POST /check` (with `POST /rehearse` kept as an alias) runs a comparison against the configured app or the built-in storefront fixture, persists `latest.json` under `artifacts/rehearsals/` (or `RELEASELENS_REPORTS_DIR`), and returns the accepted CSS in `patch` plus a `reportUrl`. Only one check or application runs at a time.

The console opens directly on the latest live check when one exists, falling back to a bundled baseline sample only on a fresh instance. Click **Check now** to run a fresh comparison. You can cancel a running check and keep the previous view. Select a screen, click or drag its screen map to inspect a detail, or choose a detected region in the notes. Move over the trace between the captures to follow the same image row in both. **Difference ink** marks changed pixels, **Region outlines** labels the measured regions, and **Swipe overlay** lets you drag between the reference and build. **Linked magnifier** enlarges the same point in both captures. Use the arrow keys to move it and Escape to close it. Click the pixel map to inspect a location. Inspect a candidate to see its effect on each screen. **Fullscreen** expands the comparison bench where supported. Both maps support arrow keys, and motion respects the system preference.

After a rehearsal finds an applicable fix, **Review accepted fix** takes you to the application controls. In demo mode, **Review application** applies the accepted patch to the isolated in-memory storefront and verifies it against the saved references. The verification result shows the measured differences before, in the preview and after application. Select a saved thumbnail to open the verified screen. **View verification** returns to the result. Run another rehearsal to inspect the corrected build. **Reset demo** restores the original drift. This does not edit the checked-in storefront; the demo state also resets when the server stops.

The fonts and example captures are served locally. To regenerate the recorded example from the fixture, run `node scripts/generate-console-sample.js`.

For a configured project with a stylesheet and an accepted patch, the response also includes `applyUrl`. The console offers a review step before posting to that URL. Application replays the saved preview against the current screens, writes the patch, and verifies the running app. The response links to the new report and, when saved, `/reports/:id/verification`. If the connection drops during application, check the project before retrying.

Set `RELEASELENS_WATCH_DIR` to the watcher's output directory to expose `GET /agent` and `GET /agent/report`. The first returns the latest persisted fingerprint and application outcome, and the second opens the corresponding visual report. After a verified application, `GET /agent/verification` opens its verification report even after later clean checks. Before the first cycle completes, the agent reports `waiting` and the report route returns 404.

`GET /agent/history` lists recent completed reports with stable links to each report and any verification. `GET /agent/status` returns the last recorded watcher heartbeat, including whether it is stale. Older watchers without a heartbeat return `null`. The heartbeat records observed activity; a stale value does not establish whether a paused Sprite or a stopped process caused the delay.

The review desk plots reported differences for a selected screen across the latest 20 saved runs. Select a point to open its report, or expand earlier runs below the chart. Runs are grouped by screen name, so check capture settings before comparing measurements across configuration changes.

## Check a project

Create a JSON configuration next to your project. Use a running application URL and a Figma frame with the same dimensions as the viewport.

```json
{
  "stylesheet": "src/styles.css",
  "screens": [
    {
      "name": "checkout",
      "url": "http://localhost:3000/checkout",
      "width": 390,
      "height": 720,
      "reference": {
        "figma": { "fileKey": "FILEKEY", "nodeId": "123:456" }
      },
      "mappings": [
        {
          "selector": ".checkout-button",
          "nodeId": "123:457",
          "properties": ["paddingLeft", "paddingRight", "paddingTop", "paddingBottom"]
        }
      ]
    }
  ]
}
```

Add every screen you want checked to `screens`. The mapping links a Figma node to an actual CSS selector. It must be supplied explicitly.

For pages that load content asynchronously, set `startSelector` to wait before interactions and `readySelector` to wait before capture. A URL-based reference can set its own `reference.startSelector` and `reference.readySelector`. `maxIncrease` optionally allows a small increase in the pixel-difference fraction on each screen. It defaults to zero.

To capture an interactive state, add an `actions` array to a screen. Actions run in order in a fresh browser context. A URL-based reference can have its own `reference.actions`.

```json
{
  "startSelector": "#app-ready",
  "actions": [
    { "type": "fill", "selector": "#search", "value": "Atlas" },
    { "type": "press", "selector": "#search", "key": "Enter" },
    { "type": "click", "selector": "#details" }
  ],
  "readySelector": "#details-panel"
}
```

Supported actions are `click`, `hover`, `fill`, `press` and `selectOption`. A failed candidate interaction is reported as a rejected preview, and later candidates are still evaluated.

For mapped elements, the baseline report also compares computed CSS values with the design values. It reports missing or invalid selectors and builds the mapped preview from mismatched properties. The screenshot comparison still determines whether a candidate is accepted.

Set optional `render` settings to make browser captures reproducible across environments. Global settings apply to every screen. A screen's `render` object overrides individual values. URL references use the same settings as their application screen. File and Figma references retain their original pixels.

```json
{
  "render": {
    "locale": "en-US",
    "timezoneId": "UTC",
    "colorScheme": "light",
    "reducedMotion": "reduce"
  }
}
```

`colorScheme` accepts `light`, `dark` or `no-preference`. `reducedMotion` accepts `reduce` or `no-preference`. The selected settings appear in `report.json` when configured.

## Watch over time

```sh
pnpm watch path/to/config.json --interval 60 --out artifacts/watch/project
```

The watcher runs immediately, then waits the specified number of seconds after each cycle. It saves a visual report when the result changes and keeps its fingerprint in `state.json` across restarts. Unchanged cycles reuse the previous report. Stop it with Ctrl+C. By default the watcher previews patches without editing application files. Add `--apply` to write and verify accepted patches against the configured stylesheet. A failed application is not retried for the same fingerprint. Restart with `--apply --retry-failed` to retry it once after investigating the failure. Use a separate output directory for each watcher. Add `--refresh` to fetch Figma references each cycle when using Figma, taking the provider's rate limits into account. Without it, cached references remain fixed.

On a Sprite, an idle background process can be paused. The opt-in `--keep-awake` flag renews a 10-minute Sprite-wide lease every 5 minutes while the watcher runs and releases it on exit. This replaces any existing keep-awake lease and may increase usage charges. Use it only when this watcher owns the Sprite's lease. A process crash can leave the lease active until expiry. See the [Fly troubleshooting guide](https://docs.fly.io/sprites/sprites-2/troubleshooting) and [keep-awake API](https://docs.fly.io/sprites/api/2026-12-01/sprites/keep-a-sprite-awake).

On a Fly Sprite, connect the Figma connector and grant that Sprite access. ReleaseLens discovers it through `sprite-env`. The adapter fetches the node and a version-matched PNG, then caches the snapshot in `.releaselens/references/`. Pass `--refresh` to fetch the latest version. Reports include the reference version. For local reference images, use `"reference": { "file": "design/checkout.png" }` and optionally `"designFile": "design/checkout.json"` with a Figma-shaped node tree for mappings.

```sh
pnpm validate path/to/config.json
pnpm check path/to/config.json
pnpm repair path/to/config.json
pnpm repair path/to/config.json --apply
pnpm repair path/to/config.json --refresh
```

`validate` checks the configuration shape without reading references or opening a browser. `check` captures and compares the screens. `repair` previews mapped CSS in the browser and writes an accepted patch to the report. `--apply` additionally appends it to the configured existing stylesheet, then checks the running app again against the same references. Successful application writes a second visual report under `verification/` and an `application.json` record. Failed verification restores the original file unless it changed concurrently. ReleaseLens coordinates its own repairs with a file beside the stylesheet named `.releaselens-lock`. If a process crashes, confirm no repair is running before removing a stale lock. The stylesheet must already be loaded by the app.

For dynamic areas such as a clock, a screen can set `ignoreRegions` to an array of `{ "x": 0, "y": 0, "width": 80, "height": 30 }` rectangles in viewport pixels. Overlaps count once. The difference fraction uses the remaining compared pixels, and reports show the excluded areas. A whole viewport cannot be excluded.

Use `--out path/to/new-directory` to select a report directory. Existing output directories are never overwritten.

To revisit an accepted patch from a saved rehearsal, replay it against the running app:

```sh
node src/cli.js replay path/to/config.json path/to/saved-report --out artifacts/replay-preview
node src/cli.js replay path/to/config.json path/to/saved-report --out artifacts/replay-applied --apply
```

Replay uses the saved reference images and checks the current screens against the saved baseline. It refuses a changed baseline or a patch that no longer passes the screen checks. The first command writes a fresh preview report. The second also edits the configured stylesheet and verifies the running app. Both output directories must be new.

Use `node src/cli.js inspect path/to/report-directory` to read saved decisions and screen differences without opening a browser. In the standalone HTML report, select a screenshot to inspect it at full size or fit it to the viewer, and move between reference, actual and difference images with the buttons or arrow keys. Use **Compare overlay** to reveal the reference over the actual screenshot with a slider or play a short comparison animation. **Hide unchanged screens** keeps screens that changed in either the baseline or candidate. Escape closes either dialog. Reports remain readable without JavaScript and respect reduced-motion preferences.

## Supported mappings

The first version supports padding, font size and weight, line height, corner radius, gap, and a single solid fill mapped to text or background color. It rejects unsupported or missing values. The optional `candidates` array can supply additional named CSS previews before the design-mapped candidate.

## Scope

This version produces CSS patches and checks the configured viewport screenshots, including configured interaction sequences. It does not infer component mappings, edit arbitrary application code, or guarantee that unconfigured screens still work. Pixel differences can also reflect fonts, dynamic content or rendering differences. Review the patch and screenshots before shipping.

The live hosted instance uses the built-in storefront fixture in sandbox mode while probing the Sprite's Figma connector via `sprite-env`. The Figma connector adapter has been verified live on an authorized Sprite (`scripts/verify-figma.js` returned node `4368:321039`, version `2439428269076464093`, `1200×720` PNG) with no token stored on the Sprite. Figma API rate limits apply, so avoid repeated unnecessary reference fetches.

## Run on a Fly Sprite

These commands target Sprites 2. Use a current Fly CLI and an organization with a Figma connector available. The Sprite needs Node.js 24 or later and Playwright's Chromium and OS dependencies. The official [Sprites quickstart](https://docs.fly.io/sprites/quickstart), [services guide](https://docs.fly.io/sprites/concepts/services) and [connector guide](https://docs.fly.io/sprites/sprites-2/connectors) describe the platform commands.

From the project directory, replace the example organization and Sprite names as needed. Create the Sprite only if it does not already exist.

```sh
ORG=saai-aravindh-raja
SPRITE=releaselens
fly auth login
fly sprites create -o "$ORG" "$SPRITE" --skip-console
fly sprites exec -o "$ORG" -s "$SPRITE" -- node --version
```

Install dependencies locally with pnpm, then package the application and its JavaScript dependencies. This example uses the base image's `/home/sprite` directory. Adjust the directory if using a different image or user. Reinstall dependencies on the target platform if native packages are added.

```sh
pnpm install --frozen-lockfile
COPYFILE_DISABLE=1 tar --no-xattrs -czf /tmp/releaselens.tar.gz src examples scripts tests package.json pnpm-lock.yaml node_modules
fly sprites file push -o "$ORG" -s "$SPRITE" /tmp/releaselens.tar.gz /tmp/releaselens.tar.gz
fly sprites exec -o "$ORG" -s "$SPRITE" -- sh -lc 'mkdir -p /home/sprite/releaselens && tar -xzf /tmp/releaselens.tar.gz -C /home/sprite/releaselens'
fly sprites exec -o "$ORG" -s "$SPRITE" --dir /home/sprite/releaselens --timeout 10m -- node node_modules/playwright/cli.js install --with-deps chromium
```

Register the HTTP service to start the built-in demo on port 8080:

```sh
fly sprites services register -o "$ORG" -s "$SPRITE" http --port 8080 --protocol http --restart always --env RELEASELENS_HOST=0.0.0.0 --cwd /home/sprite/releaselens -- node src/server.js
fly sprites services status -o "$ORG" "$SPRITE" http
fly sprites url -o "$ORG" "$SPRITE"
```

The URL is private by default. Check `/health` and `POST /rehearse` from an authorized client, or run the requests inside the Sprite:

```sh
fly sprites exec -o "$ORG" -s "$SPRITE" -- sh -lc 'curl -sS http://localhost:8080/health && echo && curl -sS -X POST http://localhost:8080/rehearse'
```

For a live Figma run, add the Figma connector to the organization in the Fly dashboard and grant the Sprite access. Check its status and verify a real file and node you can read:

```sh
fly sprites connectors find figma -o "$ORG" -s "$SPRITE" --json
fly sprites exec -o "$ORG" -s "$SPRITE" --dir /home/sprite/releaselens -- node scripts/verify-figma.js FILE_KEY 123:456
```

The verification command prints node ID, version and image dimensions on success. A successful local mock test does not establish live connector access. To run the service against a real app, copy a config file to the Sprite with `fly sprites file push`, ensure its app URLs are reachable from the Sprite, and register the service with `--env RELEASELENS_CONFIG=/home/sprite/releaselens/config.json` before the `--` separator. Use a different service name or update the existing service as appropriate. Verify the configured rehearsal response and its reference metadata.

### Run the example as a Sprite service

To exercise the persistent watcher with the local example, regenerate its references on the Sprite once, then register the example app and watcher. Set `APP` to the deployed project directory. The watcher previews changes and stores its reports in the selected output directory.

```sh
APP=/home/sprite/releaselens
fly sprites exec -o "$ORG" -s "$SPRITE" --dir "$APP" -- node examples/local-project/regenerate.js
fly sprites services register -o "$ORG" -s "$SPRITE" example --restart always --cwd "$APP" --env PORT=4173 -- node examples/local-project/server.js
fly sprites services register -o "$ORG" -s "$SPRITE" watch --restart always --needs example --cwd "$APP" -- node src/cli.js watch examples/local-project/config.json --out /home/sprite/releaselens-agent-example-reports --interval 900
fly sprites services logs -o "$ORG" "$SPRITE" watch --no-tail
```

To expose the watcher's latest report through the HTTP service, register that service with `--env RELEASELENS_WATCH_DIR=/home/sprite/releaselens-agent-example-reports` as well as its existing environment settings.

The watcher does not hold a keep-awake lease by default. Add `--keep-awake` only if this service should own that Sprite-wide lease and the associated usage. Add `--apply` only when the configured stylesheet should be edited after verification.
