#!/bin/sh
# The monitoring check, for cron (deploy/crontab.example): runs `teach monitor` in the web container
# and, when something is past a threshold, hands the report to ALERT_COMMAND.
#
#   deploy/monitor.sh
#
# Settings, all optional, from the environment:
#   COMPOSE        the compose command (default: docker compose --env-file .env.production -f compose.prod.yaml)
#   SITE_URL       the public address, so that the check asks it for /health as an outsider would
#   ALERT_COMMAND  a command that gets the report on standard input, for example
#                    ALERT_COMMAND='mail -s "teach alert" admin@example.org'
#                  or a push service. Without one the report goes to standard error, which cron mails.
#
# Exits 0 when everything is within its thresholds and 1 when not. It also alerts when the check itself
# cannot run (the web container is down): that is the most important alert.
set -eu

COMPOSE=${COMPOSE:-docker compose --env-file .env.production -f compose.prod.yaml}
report=$(mktemp)
trap 'rm -f "$report"' EXIT

status=0
# Through the entrypoint, which `exec` skips: it makes the variables from the secret files.
# shellcheck disable=SC2086
if [ -n "${SITE_URL:-}" ]; then
	$COMPOSE exec -T web /usr/local/bin/entrypoint.sh teach monitor --url "$SITE_URL" > "$report" 2>&1 || status=$?
else
	$COMPOSE exec -T web /usr/local/bin/entrypoint.sh teach monitor > "$report" 2>&1 || status=$?
fi

[ "$status" -eq 0 ] && exit 0

{
	echo "teach monitor exited with status $status on $(hostname):"
	cat "$report"
} > "$report.alert"
mv "$report.alert" "$report"

if [ -n "${ALERT_COMMAND:-}" ]; then
	sh -c "$ALERT_COMMAND" < "$report" || echo "monitor: ALERT_COMMAND failed" >&2
else
	cat "$report" >&2
fi
exit 1
