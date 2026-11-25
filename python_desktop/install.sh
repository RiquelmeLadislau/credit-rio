#!/usr/bin/env bash
set -e
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
echo "Instalacao concluida. Execute: source .venv/bin/activate && python3 main.py"
