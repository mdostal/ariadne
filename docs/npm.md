# npm package preparation

Ariadne is packaged as `@mdostal/ariadne`. `package.json` is the source of truth for the name;
`package-lock.json` mirrors it. Only the owner publishes, and merging is not approval to publish.

The package ships the existing `tsx` launcher and TypeScript sources, browser collector/viewer
assets, runtime manifest helper and its YAML data, plus licences. It excludes crawl data, test
fixtures, credentials, the docs, the separate Next.js review UI, and the website. The optional UI and
external judge/catalogue workflows require a source checkout and their documented setup.

The source-based CLI has no compilation step or configured lint script. `npm run typecheck`
checks types; `npm pack` builds the distributable tarball. Do not claim an unconfigured lint
command ran. Before release, run the full test suite on the permitted gate host as well.

## Unpublished clean-container check

Use an empty `.scratch/npm-smoke` directory so the Docker build consumes one tarball:

```sh
mkdir -p .scratch/npm-smoke
npm pack --pack-destination .scratch/npm-smoke
docker build -f scripts/npm-smoke/Dockerfile -t ariadne-npm-smoke .
docker run --rm ariadne-npm-smoke
```

The image installs only production dependencies from the local tarball and the Linux libraries
Chromium needs. It starts with no browser download, serves a loopback fixture on port 3000, and
runs `npx --offline <package-name> crawl http://localhost:3000`, reading the name from the manifest.
The CLI installs its pinned Playwright browser and writes a chart. The check fails unless the
printed chart exists. No config is provided, no Ariadne package is fetched from npm, and no publish
command is run. Linux users need the same OS libraries; the CLI never installs privileged packages.

The owner publishes the exact file that passed this check: `npm publish <file>.tgz`.
