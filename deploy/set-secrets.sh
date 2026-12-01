#!/bin/sh
# Writes the secrets that come from outside (the keys of the model providers and the mail password) into
# the files that compose.prod.yaml mounts. The deploy workflow (.github/workflows/deploy.yml) runs it with
# the GitHub Actions secrets of the same names.
#
#   MISTRAL_API_KEY=... ANTHROPIC_API_KEY=... SMTP_PASS=... deploy/set-secrets.sh [directory]   (default: ./secrets)
#
# MISTRAL_API_KEY and SMTP_PASS are required; an empty ANTHROPIC_API_KEY empties its file, which turns
# Anthropic off. A file is replaced only when its value changed, and the name of every replaced file is
# printed: the containers read their secrets when they start, so a change needs web and worker recreated.
# The secrets that deploy/init-secrets.sh generates are not touched, and no value is ever printed.
set -eu

dir=${1:-secrets}

if [ ! -d "$dir" ]; then
	echo "set-secrets: $dir does not exist; run deploy/init-secrets.sh first" >&2
	exit 1
fi
for name in MISTRAL_API_KEY SMTP_PASS; do
	if [ -z "$(printenv "$name" || true)" ]; then
		echo "set-secrets: $name is empty; set it as a GitHub Actions secret" >&2
		exit 1
	fi
done

umask 077

# put <file> <value>: replaces the file when the value differs, and then prints the name.
put() {
	printf '%s' "$2" > "$dir/$1.tmp"
	if cmp -s "$dir/$1.tmp" "$dir/$1"; then
		rm -f "$dir/$1.tmp"
		return 0
	fi
	chmod 0444 "$dir/$1.tmp"
	mv -f "$dir/$1.tmp" "$dir/$1"
	echo "$1"
}

put mistral_api_key "$MISTRAL_API_KEY"
put anthropic_api_key "${ANTHROPIC_API_KEY:-}"
put smtp_pass "$SMTP_PASS"
