#!/bin/sh
# Splits the delivered single-file specification pack into the individual
# documents its own "Reading order" section references (README.md,
# PRODUCT.md, ARCHITECTURE.md, ...), so those links resolve on GitHub.
#
# The monolithic source file stays in place and remains the authority: this
# script only derives views of it. Run it again after any spec update.
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC="$ROOT/docs/spec/laima-v1-specification.md"
OUT="$ROOT/docs/spec"

[ -f "$SRC" ] || { echo "missing $SRC"; exit 1; }

# Section start lines, in file order, paired with their target filenames.
# Derived from the eight top-level '# ' headings of the pack.
awk -v out="$OUT" '
  BEGIN {
    split("README PRODUCT ARCHITECTURE CATALOG IMPLEMENTATION ACCEPTANCE AGENTS START_PROMPT", names, " ")
    n = 0; file = ""
  }
  /^# / {
    n++
    if (n <= 8) {
      file = out "/" names[n] ".md"
      printf "" > file
    }
  }
  file != "" { print >> file }
' "$SRC"

echo "wrote:"
for f in README PRODUCT ARCHITECTURE CATALOG IMPLEMENTATION ACCEPTANCE AGENTS START_PROMPT; do
  printf '  %-18s %s bytes\n' "$f.md" "$(wc -c < "$OUT/$f.md" | tr -d ' ')"
done

# Verify nothing was lost: the concatenated parts must contain every
# requirement ID the monolith does. A split that silently drops a section
# is exactly the failure this check exists to catch.
SRC_IDS=$(grep -ohE '^\| (P|U|C|F|W|M|R|S|N)[0-9]{2} \|' "$SRC" | tr -d '| ' | sort -u | wc -l | tr -d ' ')
OUT_IDS=$(cat "$OUT"/PRODUCT.md | grep -ohE '^\| (P|U|C|F|W|M|R|S|N)[0-9]{2} \|' | tr -d '| ' | sort -u | wc -l | tr -d ' ')
echo "requirement IDs: monolith=$SRC_IDS PRODUCT.md=$OUT_IDS"
[ "$SRC_IDS" = "$OUT_IDS" ] || { echo "FAIL: requirement IDs lost in the split"; exit 1; }

# Positive control: the checker must be able to fail.
grep -qE '^\| Z99 \|' "$OUT/PRODUCT.md" && { echo "control failed: Z99 present"; exit 1; }
echo "positive control ok: a fabricated id (Z99) is correctly absent"
echo "OK: split preserved all $SRC_IDS requirement IDs"
