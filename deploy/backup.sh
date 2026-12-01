#!/bin/sh
# The nightly backup, for cron (deploy/crontab.example): makes a backup inside the web container,
# removes the backups past the retention, and then copies the backup directory off the server.
#
#   deploy/backup.sh
#
# Settings, all optional, from the environment:
#   COMPOSE        the compose command (default: docker compose --env-file .env.production -f compose.prod.yaml)
#   BACKUP_PATH    the backup directory on the host (default: the directory of the Docker volume
#                  teach-prod_backups, which only root can read)
#   OFFSITE_COMMAND  a command that copies the host backup directory off the server, run with the
#                    directory as its only argument, for example
#                      OFFSITE_COMMAND='rsync -a --delete-after -e "ssh -i /root/.ssh/backup" "$1"/ backup@other.example.org:teach/'
#                    The backups are encrypted already: the other machine needs no key.
#
# Exits 1 when the backup failed, and 2 when it was made but could not be copied off the server.
set -eu

COMPOSE=${COMPOSE:-docker compose --env-file .env.production -f compose.prod.yaml}
BACKUP_PATH=${BACKUP_PATH:-$(docker volume inspect --format '{{ .Mountpoint }}' teach-prod_backups 2>/dev/null || true)}

# The names of the retention are in `teach backup create --help`: 14 days and 8 weeks.
# Through the entrypoint, which `exec` skips: it makes the variables from the secret files.
# shellcheck disable=SC2086
$COMPOSE exec -T web /usr/local/bin/entrypoint.sh teach backup create || {
	echo "backup: the backup failed" >&2
	exit 1
}

if [ -n "${OFFSITE_COMMAND:-}" ]; then
	# shellcheck disable=SC2086
	sh -c "$OFFSITE_COMMAND" sh "$BACKUP_PATH" || {
		echo "backup: the backup was made but could not be copied off the server" >&2
		exit 2
	}
else
	echo "backup: OFFSITE_COMMAND is not set, so the backup is on this server only" >&2
fi
