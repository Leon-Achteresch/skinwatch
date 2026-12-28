#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
binary=$(mktemp -d)/tests
xcrun swiftc -parse-as-library Model.swift Thumbnails.swift Tests.swift -o "$binary"
"$binary"
