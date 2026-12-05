#!/usr/bin/env bash
# One-time local setup without Docker: Python venv + Node packages + .env files.
# Needs Python 3.12+, Node 20+ and a Postgres you can reach (see docs/SETUP_GUIDE.md).
set -euo pipefail
cd "$(dirname "$0")/.."
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements-dev.txt
if [ ! -f backend/.env ]; then
  cp backend/.env.example backend/.env
  python3 scripts/generate_secrets.py | grep -v RUNNER | while IFS='=' read -r k v; do
    sed -i.bak "s|^$k=.*|$k=$v|" backend/.env
  done
  rm -f backend/.env.bak
  echo "Created backend/.env with fresh secrets. Add an AI key to it."
fi
[ -f frontend/.env.local ] || cp frontend/.env.example frontend/.env.local
(cd frontend && npm install)
(cd backend && .venv/bin/alembic upgrade head)
echo
echo "Done. Start it with two terminals:"
echo "  cd backend && .venv/bin/uvicorn app.main:app --reload --port 8000"
echo "  cd frontend && npm run dev"
echo "Then open http://localhost:3000"
