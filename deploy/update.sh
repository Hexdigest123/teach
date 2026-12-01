#!/bin/sh
# Updates the instance to the code in this checkout, with a backup first and a way back.
#
#   git pull && deploy/update.sh
#
# 1. A backup of the database and the files, unless this is the first install (no database volume yet).
# 2. Builds the images, tagged with the commit (so that the previous tag is still there).
# 3. Starts PostgreSQL and Redis if they are not running, and applies the migrations as a one-off
#    container, with the new image.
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

# The volume of the database, named after the project of compose.prod.yaml (teach-prod).
if [ -z "$(docker volume ls -q --filter name=teach-prod_postgres-data 2>/dev/null || true)" ]; then
	echo "update: first install, there is no database to back up"
else
	echo "update: backing up"
	# `exec` skips the ENTRYPOINT of the image, which turns the secret files into variables
	# (DATABASE_URL from DATABASE_URL_FILE): the command goes through it by name. The web that
	# runs here is the previous release, which has the entrypoint at the same place.
	# shellcheck disable=SC2086
	$COMPOSE exec -T web /usr/local/bin/entrypoint.sh teach backup create || {
		echo "update: the backup failed; nothing was changed" >&2
		exit 1
	}
fi

echo "update: building teach-app:$TEACH_TAG"
# shellcheck disable=SC2086
$COMPOSE build

echo "update: applying migrations"
# shellcheck disable=SC2086
$COMPOSE up -d --wait postgres redis
# shellcheck disable=SC2086
$COMPOSE run --rm --no-deps web teach db migrate --yes

echo "update: starting"
# shellcheck disable=SC2086
$COMPOSE up -d --wait

echo "update: done, running teach-app:$TEACH_TAG${previous:+ (was $previous)}"
