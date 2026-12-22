#!/bin/bash
# Save the whole repository, history included, to the durable project folder.
set -e
cd "$(dirname "$0")/.."
git bundle create /tmp/irontide.bundle --all 2>&1 | tail -1
cp /tmp/irontide.bundle /mnt/project-files/shooter/irontide.bundle
