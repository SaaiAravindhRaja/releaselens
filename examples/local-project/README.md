# Local release overview

This self-contained example compares a running release dashboard against checked-in desktop and mobile PNGs. The button in `app.css` has too little padding. `design.json` describes the approved padding in a Figma-shaped frame. The example uses local files and does not require Figma credentials.

From the repository root, with the project dependencies and Playwright Chromium installed, start the app in one terminal.

```sh
node examples/local-project/server.js
```

In another terminal, run the check, preview the repair, then apply it to the stylesheet.

```sh
node src/cli.js check examples/local-project/config.json
node src/cli.js repair examples/local-project/config.json
node src/cli.js repair examples/local-project/config.json --apply
node src/cli.js check examples/local-project/config.json
```

The first check exits with status 1 because the button differs. Repair writes screenshots, a diff, and a proposed CSS patch to a new directory under `artifacts/`. Only `--apply` changes `app.css`, and it verifies the running app after writing. The last check should exit with status 0. The app reads the stylesheet on each request, so no restart is needed. The server listens on `127.0.0.1:4173` by default. If you set `PORT`, update the two URLs in `config.json` to match.

To intentionally regenerate the reference PNGs, run the following command from the repository root.

```sh
node examples/local-project/regenerate.js
```

The script starts a temporary local server and captures the same layout with the design-mapped padding applied. It overwrites the PNGs. Browser and font differences across machines can affect pixel comparisons, so regenerate on the machine used for checking when necessary. Review reference changes before keeping them.

The example test checks the dimensions of the shipped PNGs, then renders fresh references in a temporary copy using the browser under test. The checked-in PNGs and stylesheet remain unchanged.
