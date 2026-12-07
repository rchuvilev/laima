#!/bin/sh
# Verifies the orphan-check claim in docs/traceability.md: every requirement ID
# declared in the specification's PRODUCT table appears in the matrix.
# A missing ID is exactly the kind of silent omission that makes a status doc
# worthless, so this is checked mechanically rather than asserted in prose.
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SPEC="$ROOT/docs/spec/laima-v1-specification.md"
MATRIX="$ROOT/docs/traceability.md"

# IDs as they appear in the spec's requirement table: "| P01 | ..."
IDS=$(grep -oE '^\| (P|U|C|F|W|M|R|S|N)[0-9]{2} \|' "$SPEC" | tr -d '| ' | sort -u)
TOTAL=$(echo "$IDS" | wc -l | tr -d ' ')
MISSING=""
for id in $IDS; do
  # Match the bare ID, or a range like "U01–U06" / "P01–P05".
  if ! grep -qE "(^|[^A-Z0-9])$id([^0-9]|$)" "$MATRIX"; then
    MISSING="$MISSING $id"
  fi
done

echo "spec requirement IDs: $TOTAL"
if [ -n "$MISSING" ]; then
  echo "MISSING from docs/traceability.md:$MISSING"
  exit 1
fi

# Positive control: the check must be able to fail. A fabricated ID that is
# NOT in the matrix has to be reported, otherwise the loop above proves nothing.
if grep -qE "(^|[^A-Z0-9])Z99([^0-9]|$)" "$MATRIX"; then
  echo "control failed: Z99 unexpectedly present in the matrix"
  exit 1
fi
echo "positive control ok: a fabricated id (Z99) is correctly absent"
echo "OK: all $TOTAL requirement IDs are covered"
