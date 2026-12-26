#!/usr/bin/env bash
# Packs every package into a folder of its own under $RUNNER_TEMP/packed, for CI's packing job, and
# reports each checksum as an output of the step, such as config-sha256. It installs nothing and
# runs no package's scripts, so no dependency's code runs in the job a release trusts.
set -euo pipefail

sums=""
for folder in packages/*/; do
    name=$(basename "$folder")
    mkdir -p "$RUNNER_TEMP/packed/$name"
    if ! npm pack --ignore-scripts --workspace "@jasonsdevspace/$name" --pack-destination "$RUNNER_TEMP/packed/$name"; then
        echo "::error::packing $name failed, and the log above says why"
        exit 1
    fi
    tarballs=("$RUNNER_TEMP/packed/$name"/*.tgz)
    if [ "${#tarballs[@]}" -ne 1 ] || [ ! -f "${tarballs[0]}" ]; then
        echo "::error::packing $name did not make exactly one tarball"
        exit 1
    fi
    sum=$(sha256sum "${tarballs[0]}" | cut -d' ' -f1)
    echo "$name-sha256=$sum" >> "$GITHUB_OUTPUT"
    sums+="$sum  $(basename "${tarballs[0]}")"$'\n'
done
# Printed too, in the form `sha256sum -c` reads, so a tarball downloaded from the run can be checked
# against it. The summary reports and never fails the step.
printf '%s' "$sums"
printf '### Packed\n\n```\n%s```\n' "$sums" >> "$GITHUB_STEP_SUMMARY" || echo "The summary could not be written."
