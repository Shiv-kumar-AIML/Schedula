#!/bin/sh
set -e

echo "Running Prisma database migrations..."
npx prisma migrate deploy
# The dev container bind-mounts the source, so the schema can be newer than the client baked
# into the image: regenerate it (a few seconds) so new models work without a rebuild.
npx prisma generate

echo "Starting Skedula API..."
exec "$@"
