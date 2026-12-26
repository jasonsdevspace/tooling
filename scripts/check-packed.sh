#!/usr/bin/env bash
# Holds a package's downloaded tarball to the checksum the packing job reported, before anything
# installs it, and hands its path on as the step's output.
#
#   PACKED=<the packing job's result> SHA256=<its checksum> scripts/check-packed.sh <package>
#
# The job runs even where packing failed, since GitHub counts a skipped check as passed, so this is
# what fails it then.
set -euo pipefail

name="$1"
if [ "$PACKED" != success ]; then
    echo "::error::the packages were not packed, and the packing job says why"
    exit 1
fi
if ! [[ "$SHA256" =~ ^[0-9a-f]{64}$ ]]; then
    echo "::error::the packing job reported no checksum for $name"
    exit 1
fi
version=$(node -p "require('./packages/$name/package.json').version")
tarball="$RUNNER_TEMP/packed/jasonsdevspace-$name-$version.tgz"
if ! echo "$SHA256  $tarball" | sha256sum -c -; then
    echo "::error::the packed $name does not match the checksum the packing job reported"
    exit 1
fi
echo "tarball=$tarball" >> "$GITHUB_OUTPUT"
