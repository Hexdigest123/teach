#!/bin/sh
# Updates the instance to the code in this checkout, with a backup first and a way back.
#
#   git pull && deploy/update.sh
#
# 1. A backup of the database and the files.
# 2. Builds the images, tagged with the commit (so that the previous tag is still there).
# 3. Applies the migrations as a one-off container, with the new image.
# 4. Starts the new web and worker, and waits until they are healthy.
#
# Rollback is `TEACH_TAG=<previous commit> docker compose ... up -d`: a release never needs a schema
# that the previous release cannot run on (docs/13, "Deployment"). PostgreSQL major versions are not
# updated by this script; see "Updates" in docs/13.
set -eu

COMPOSE=${COMPOSE:-docker compose --env-file .env.production -f compose.prod.yaml}
TEACH_TAG=${TEACH_TAG:-$(git rev-parse --short HEAD)}
export TEACH_TAG

previous=$(docker inspect --format '{{ index .Config.Image }}' "$($COMPOSE ps -q web 2>/dev/null | head -n 1)" 2>/dev/null || true)

echo "update: backing up"
# shellcheck disable=SC2086
$COMPOSE exec -T web teach backup create || {
	echo "update: the backup failed; nothing was changed" >&2
	exit 1
}

echo "update: building teach-app:$TEACH_TAG"
# shellcheck disable=SC2086
$COMPOSE build

echo "update: applying migrations"
# shellcheck disable=SC2086
$COMPOSE run --rm --no-deps web teach db migrate --yes

echo "update: starting"
# shellcheck disable=SC2086
$COMPOSE up -d --wait

echo "update: done, running teach-app:$TEACH_TAG${previous:+ (was $previous)}"
