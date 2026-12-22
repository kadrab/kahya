FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates curl ripgrep jq tini python3 make g++ procps && rm -rf /var/lib/apt/lists/*
RUN npm install -g --no-fund --no-audit @anthropic-ai/claude-code@2.1.354 @openai/codex@0.179.0 opencode-ai@1.19.6 @xai-official/grok@1.0.116 @moonshot-ai/kimi-code@2.10.2
# All login data lives in /home/node; each account mounts its own volume there.
RUN mkdir -p /work && chown node:node /work /home/node
USER node
ENV HOME=/home/node DISABLE_AUTOUPDATER=1 TERM=xterm-256color
WORKDIR /work
ENTRYPOINT ["tini","--"]
CMD ["sleep","infinity"]
