#!/bin/sh
# Secrets from files, as the environment of the process.
#
# For every variable NAME_FILE that is set, the file it names is read and its content becomes NAME
# (trailing newlines removed); NAME_FILE is then removed from the environment. That is how the
# secrets of compose.prod.yaml (/run/secrets/<name>) reach the application, which reads variables
# only: a secret is in no image, no compose file and no `docker inspect` output.
#
# Refuses to start (status 78) when the file cannot be read, or when NAME is set as well, because
# then it is not clear which of the two is meant.
set -eu

for name in $(printenv | sed -n 's/^\([A-Z][A-Z0-9_]*\)_FILE=.*/\1/p'); do
	file=$(printenv "${name}_FILE")
	[ -n "$file" ] || continue
	if [ -n "$(printenv "$name" || true)" ]; then
		echo "entrypoint: both ${name} and ${name}_FILE are set; set one." >&2
		exit 78
	fi
	if [ ! -f "$file" ] || [ ! -r "$file" ]; then
		echo "entrypoint: ${name}_FILE names a file that cannot be read." >&2
		exit 78
	fi
	value=$(cat "$file")
	export "$name=$value"
	unset "${name}_FILE"
done

exec "$@"
