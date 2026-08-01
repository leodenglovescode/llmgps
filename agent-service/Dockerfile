FROM node:22-alpine

WORKDIR /app

# git is required by the Codex CLI even for read-only runs; ripgrep is used by both CLIs.
RUN apk add --no-cache git ripgrep

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# @openai/codex-sdk bundles its own codex binary, pinned to the SDK's release. That pinned build
# has been observed rejected by the ChatGPT-subscription backend for every model tried ("not
# supported when using Codex with a ChatGPT account") once it falls behind. Installing the CLI
# separately, and pointing the SDK at it (see resolveCodexBinary() in server.mjs), keeps it current.
RUN npm install -g @openai/codex --no-audit --no-fund

COPY server.mjs ./

# The CLIs authenticate from $HOME. docker-compose mounts the host's credential files here.
ENV HOME=/home/node
ENV PORT=8080
# node_modules/.bin (the local, non-global "claude" install) is not on PATH by default when the
# container is started with `node server.mjs` directly instead of an npm script.
ENV PATH="/app/node_modules/.bin:${PATH}"

RUN mkdir -p /home/node && chown -R node:node /home/node /app

USER node

EXPOSE 8080

CMD ["node", "server.mjs"]
