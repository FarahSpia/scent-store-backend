#!/bin/sh
set -e

echo "Running Prisma migrations..."
attempt=0
max_attempts=15

until ./node_modules/.bin/prisma migrate deploy; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge "$max_attempts" ]; then
    echo "Prisma migrate deploy failed after $max_attempts attempts"
    exit 1
  fi
  echo "Migration failed, retrying in 3s... ($attempt/$max_attempts)"
  sleep 3
done

echo "Migrations applied. Starting server..."
exec node dist/app.js
