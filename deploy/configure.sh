#!/bin/sh
# Writes the configuration of the instance from the GitHub Actions secrets and variables of the deploy
# workflow (.github/workflows/deploy.yml): the secret files under ./secrets that compose.prod.yaml mounts,
# and .env.production with the settings that are not secret. Nothing is generated: every value comes from
# the environment, and the job stops before anything is written when a required one is missing.
#
#   deploy/configure.sh            (in the production checkout)
#
# Secrets, required: POSTGRES_PASSWORD (letters, digits and . _ ~ - only, since it goes into a URL),
# BETTER_AUTH_SECRET (at least 32 characters), BACKUP_PASSPHRASE, SMTP_USER, SMTP_PASS, MISTRAL_API_KEY.
# Secrets, optional: ANTHROPIC_API_KEY, HEALTH_TOKEN (at least 32 characters).
# Variables, required: DOMAIN, SMTP_HOST, MAIL_FROM. Variables, optional: the others of
# deploy/production.env.example.
#
# POSTGRES_PASSWORD is the password of the database only when the database is first made: changing it
# later locks the application out until the password is changed in PostgreSQL as well. Changing
# BETTER_AUTH_SECRET signs everyone out, and the backups made before a change of BACKUP_PASSPHRASE need
# the old one.
#
# A secret file is replaced only when its value changed, and the name of every replaced one is printed:
# the containers read their secrets when they start, so a change needs web and worker recreated. A change
# of .env.production needs nothing, since Compose recreates what it changes. No value is ever printed.
set -eu

fail() {
	echo "configure: $1" >&2
	exit 1
}

for name in POSTGRES_PASSWORD BETTER_AUTH_SECRET BACKUP_PASSPHRASE SMTP_USER SMTP_PASS MISTRAL_API_KEY \
	DOMAIN SMTP_HOST MAIL_FROM; do
	[ -n "$(printenv "$name" || true)" ] || fail "$name is empty; set it in GitHub Actions"
done
case $POSTGRES_PASSWORD in
*[!A-Za-z0-9._~-]*) fail "POSTGRES_PASSWORD may hold letters, digits and . _ ~ - only" ;;
esac
[ ${#BETTER_AUTH_SECRET} -ge 32 ] || fail "BETTER_AUTH_SECRET needs at least 32 characters"
[ -z "${HEALTH_TOKEN:-}" ] || [ ${#HEALTH_TOKEN} -ge 32 ] || fail "HEALTH_TOKEN needs at least 32 characters"

settings="DOMAIN SMTP_HOST SMTP_PORT SMTP_SECURE MAIL_FROM ADMIN_EMAIL WEB_ADDRESS BACKUP_PATH UPLOAD_MAX_MB
AI_BACKGROUND_MODE AI_LIVE_CONCURRENCY WORKER_CONCURRENCY HANDWRITING_RETENTION_DAYS"
newline='
'
for name in $settings; do
	case $(printenv "$name" || true) in
	*"'"* | *"$newline"*) fail "$name may not hold a quote or a line break" ;;
	esac
done

umask 077
mkdir -p secrets
chmod 0700 secrets

# put <file> <value>: replaces the secret file when the value differs, and then prints the name.
put() {
	printf '%s' "$2" > "secrets/$1.tmp"
	if cmp -s "secrets/$1.tmp" "secrets/$1"; then
		rm -f "secrets/$1.tmp"
		return 0
	fi
	chmod 0444 "secrets/$1.tmp"
	mv -f "secrets/$1.tmp" "secrets/$1"
	echo "$1"
}

put postgres_password "$POSTGRES_PASSWORD"
put database_url "postgres://teach:$POSTGRES_PASSWORD@postgres:5432/teach"
put better_auth_secret "$BETTER_AUTH_SECRET"
put backup_passphrase "$BACKUP_PASSPHRASE"
put health_token "${HEALTH_TOKEN:-}"
put smtp_user "$SMTP_USER"
put smtp_pass "$SMTP_PASS"
put mistral_api_key "$MISTRAL_API_KEY"
put anthropic_api_key "${ANTHROPIC_API_KEY:-}"

# Single quotes: Compose reads the value as it is, without interpolation.
{
	echo "# Written by deploy/configure.sh from the GitHub Actions variables on every deploy; edits are lost."
	for name in $settings; do
		printf "%s='%s'\n" "$name" "$(printenv "$name" || true)"
	done
} > .env.production.tmp
mv -f .env.production.tmp .env.production
