#!/bin/bash
# Double-click this in Finder to start CUT.
cd "$(dirname "$0")" || exit 1
if ! ./cut start; then
  echo
  read -r -p "CUT did not start. Press Return to close this window. "
fi
