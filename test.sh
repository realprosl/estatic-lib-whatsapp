#!/usr/bin/env bash
# Compila la librería y la prueba contra un WhatsApp de mentira (tests/fake.mjs). No toca el de
# verdad. Necesita etsc y node 22. Uso: ./test.sh
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p build
for name in unit signal_peer bot; do etsc build "tests/$name.ts" --binary "build/$name" --no-progress >/dev/null; done
./build/unit
etsc examples/eco.ts --check
node --test tests/whatsapp.test.mjs
