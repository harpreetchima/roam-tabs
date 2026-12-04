#!/usr/bin/env bash
set -euo pipefail

npm ci --legacy-peer-deps
npm run build
