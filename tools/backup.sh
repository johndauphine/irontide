#!/bin/bash
# Save the whole repository, history included, to the durable project folder.
set -e
cd "$(dirname "$0")/.."
git bundle create /tmp/irontide.bundle --all -q
cp /tmp/irontide.bundle /mnt/project-files/shooter/irontide.bundle
