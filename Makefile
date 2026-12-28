# Kahya: `make` prepares everything and starts the app.
IMAGE  ?= kahya-agent:latest
PREFIX ?= kahya

export KAHYA_IMAGE  := $(IMAGE)
export KAHYA_PREFIX := $(PREFIX)

.DEFAULT_GOAL := up
.PHONY: up desktop check image down test lint format help

up: check node_modules ## Install, build the agent image if missing, and start (default)
	@npm run up

desktop: check node_modules ## Open the desktop app; it starts Kahya, or uses the one that runs
	@npm run desktop

check: ## Check that Node.js 22+ and Docker are available
	@command -v node >/dev/null || { echo "Node.js 22 or newer is required: https://nodejs.org"; exit 1; }
	@node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || { echo "Node.js 22 or newer is required, found $$(node -v)"; exit 1; }
	@command -v docker >/dev/null || { echo "Docker is required: https://docs.docker.com/get-docker/"; exit 1; }
	@docker info >/dev/null 2>&1 || { echo "Docker is installed but not running. Start it and try again."; exit 1; }

node_modules: package.json package-lock.json
	npm ci
	@touch node_modules

image: check ## Rebuild the agent image
	npm run image

down: ## Stop the account containers; logins and data are kept
	@ids=$$(docker ps -q --filter label=kahya=$(PREFIX)); \
	if [ -n "$$ids" ]; then docker stop -t 3 $$ids; else echo "No account containers are running."; fi

test: node_modules ## Run the tests (no Docker needed)
	npm test

lint: node_modules ## Check code style
	npm run lint

format: node_modules ## Fix formatting
	npm run format

help: ## List the commands
	@awk -F ':.*## ' '/^[a-z_]+:.*## / { printf "  make %-8s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)
