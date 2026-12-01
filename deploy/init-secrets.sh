#!/bin/sh
# Makes the secret files that compose.prod.yaml mounts, once, on the server.
#
#   deploy/init-secrets.sh [directory]        (default: ./secrets)
#
# Existing files are never overwritten, so it is safe to run again; delete a file by hand to
# make a new one (rotating a secret has consequences: see docs/13, "Secrets"). Files are mode 0444
# inside a directory of mode 0700: the container user reads them through the mount, and on the host
# only the owner gets as far as the directory.
#
# smtp_user is the login of the mail provider (`lettermint`); smtp_pass is left empty for the project
# API token (docs/13, "Lettermint"). mistral_api_key (required) and anthropic_api_key (optional) are
# left empty for the keys of the model providers. Nothing here is printed except the names of the files.
set -eu

dir=${1:-secrets}
umask 077
mkdir -p "$dir"
chmod 0700 "$dir"

random_hex() { openssl rand -hex "$1" | tr -d '\n'; }
random_base64() { openssl rand -base64 "$1" | tr -d '\n'; }

made=""

# make <name> <content command...>: writes the file unless it exists.
make() {
	name=$1
	shift
	if [ -e "$dir/$name" ]; then
		echo "kept     $name"
		return 0
	fi
	"$@" > "$dir/$name.tmp"
	chmod 0444 "$dir/$name.tmp"
	mv "$dir/$name.tmp" "$dir/$name"
	echo "made     $name"
	made="$made $name"
}

empty() { :; }
smtp_user() { printf 'lettermint'; }
database_url() { printf 'postgres://teach:%s@postgres:5432/teach' "$(cat "$dir/postgres_password")"; }

make postgres_password random_hex 24
make database_url database_url
make better_auth_secret random_base64 48
make mistral_api_key empty
make anthropic_api_key empty
make backup_passphrase random_base64 32
make health_token random_base64 32
make smtp_user smtp_user
make smtp_pass empty

case "$made" in
*backup_passphrase*)
	echo
	echo "Copy $dir/backup_passphrase to a password manager now: without it no backup can be read."
	;;
esac
if [ ! -s "$dir/mistral_api_key" ]; then
	echo
	echo "Put the Mistral API key into $dir/mistral_api_key before starting: the app needs it."
	echo "The Anthropic key in $dir/anthropic_api_key is optional."
fi
