# Build only after `npm pack --pack-destination .scratch/npm-smoke`.
# This does not publish or access any registry for the Ariadne package.
FROM node:24-bookworm
WORKDIR /smoke
COPY .scratch/npm-smoke/*.tgz /package/
RUN npm init -y && npm install --omit=dev /package/*.tgz \
    && npx --no-install playwright install-deps chromium
COPY package.json /expected-package.json
COPY scripts/npm-smoke/run.mjs /smoke/run.mjs
CMD ["node", "run.mjs"]
