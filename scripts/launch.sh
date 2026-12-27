#!/bin/sh
# Only for a new, dedicated server. The prepare step is offline. Launch downloads build dependencies and images.
set -eu
umask 077
export LC_ALL=C
settings=.env.live
fail() { printf '%s\n' "$1" >&2; exit 1; }
validate() {
  case "$1" in ''|*[!a-z0-9.-]*|.*|*.|*..*|-*|*-|*.-*|*-.*) fail 'Use a bare, lowercase DNS name, not a link or IP address.';; esac
  case "$1" in *.*) ;; *) fail 'Use the full host name.';; esac
  suffix=${1##*.}
  case "$suffix" in [a-z][a-z]*) ;; *) fail 'Use a DNS name, not an IP address.';; esac
  [ "${#1}" -le 253 ] || fail 'Host name is too long.'
  rest=$1
  while :; do
    part=${rest%%.*}
    [ "${#part}" -le 63 ] || fail 'Host name label is too long.'
    case "$rest" in *.*) rest=${rest#*.};; *) break;; esac
  done
  case "$2" in ''|*[!A-Za-z0-9_+/-]*|*//*|*/) fail 'Choose an IANA time zone.';; esac
  case "$2" in UTC|America/*|Pacific/*|Asia/*|Atlantic/*|Indian/*|Europe/*|Africa/*|Australia/*|Antarctica/*|Arctic/*|Etc/*) ;; *) fail 'Choose a region/city time zone or UTC.';; esac
  [ -f "/usr/share/zoneinfo/$2" ] || fail 'Time zone not found. Install current tzdata and check the name.'
}
prepare() {
  [ ! -e "$settings" ] && [ ! -L "$settings" ] || fail 'This folder already has settings. Use start to resume. Do not delete your existing keys.'
  validate "$1" "$2"
  command -v openssl >/dev/null || fail 'Install OpenSSL first.'
  database=$(openssl rand -hex 32)
  setup=$(openssl rand -hex 32)
  factor=$(openssl rand -base64 32 | tr '/+' '_-' | tr -d '=\n')
  project=$(openssl rand -hex 8)
  [ "${#database}" = 64 ] && [ "${#setup}" = 64 ] && [ "${#factor}" = 43 ] && [ "${#project}" = 16 ] || fail 'Key creation failed.'
  tmp=$(mktemp .env.live.XXXXXXXX)
  trap 'rm -f "$tmp"' EXIT
  {
    printf 'PW_PROJECT=pw-%s\nPW_HOST=%s\nNEXT_PUBLIC_TIME_ZONE=%s\n' "$project" "$1" "$2"
    printf 'POSTGRES_PASSWORD=%s\nSETUP_TOKEN=%s\nADMIN_MFA_REQUIRED=1\nADMIN_MFA_ENCRYPTION_KEY=%s\n' "$database" "$setup" "$factor"
    printf 'EMAIL_PROVIDER=console\n'
  } > "$tmp"
  ln "$tmp" "$settings" || fail 'Could not safely create .env.live.'
  rm -f "$tmp"
  trap - EXIT
  printf '%s\n' 'Created private .env.live. Back it up securely with the database. Never share this folder.'
}
load() {
  [ -f "$settings" ] && [ ! -L "$settings" ] || fail 'Run the launch command from your extracted folder first.'
  host= zone= project= token=
  # Do not source an environment file as shell code.
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      PW_HOST=*) host=${line#*=};; NEXT_PUBLIC_TIME_ZONE=*) zone=${line#*=};;
      PW_PROJECT=*) project=${line#*=};; SETUP_TOKEN=*) token=${line#*=};;
    esac
  done < "$settings"
  validate "$host" "$zone"
  case "$project" in pw-*) ;; *) fail 'Missing project name. Restore the original .env.live.';; esac
  case "${project#pw-}" in ''|*[!0-9a-f]*) fail 'Invalid project name.';; esac
  [ "${#project}" -eq 19 ] || fail 'Incomplete project name.'
}
stack() {
  # Do not inherit unrelated provider, database, public or Compose variables.
  env -i PATH="$PATH" HOME="$HOME" docker compose -p "$project" --env-file "$settings" -f compose.yaml -f compose.live.yaml "$@"
}
case "${1:-}" in
  launch|prepare)
    [ "$#" -eq 3 ] || fail 'Usage: sh scripts/launch.sh launch HOST TIME_ZONE'
    if [ "$1" = launch ]; then
      [ -f compose.live.yaml ] && [ -f Dockerfile ] || fail 'Run from the extracted PollWatcher folder.'
      docker compose version >/dev/null 2>&1 || fail 'Install Docker with Compose 2.24.4 or later.'
    fi
    prepare "$2" "$3"
    [ "$1" = launch ] || exit 0;;
  start|finish|token|check) [ "$#" -eq 1 ] || fail 'Unexpected arguments.';;
  *) fail 'Open START-HERE.html for the launch command. Existing site: start, check, token or finish.';;
esac
load
if [ "$1" = token ]; then
  [ -t 1 ] || fail 'Display the token in a private interactive terminal only.'
  [ -n "$token" ] || fail 'Setup token already removed.'
  printf '%s\n' "$token"
  exit 0
fi
stack config --quiet || fail 'Compose could not validate this project. Check Compose version and .env.live.'
case "$1" in
  check) printf '%s\n' 'Configuration is valid. This does not check Docker health, DNS or HTTPS.';;
  finish)
    status=$(stack exec -T db psql -X -Atq -U pollwatcher -d pollwatcher -c 'select bootstrap from drizzle.pollwatcher_installation where singleton')
    [ "$status" = complete ] || fail 'Finish the browser claim before removing the token.'
    tmp=$(mktemp .env.live.XXXXXXXX)
    trap 'rm -f "$tmp"' EXIT
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in SETUP_TOKEN=*) ;; *) printf '%s\n' "$line";; esac
    done < "$settings" > "$tmp"
    mv "$tmp" "$settings"
    trap - EXIT
    stack up -d --no-deps app
    printf '%s\n' 'Setup token removed. Check /admin/health after the restart.';;
  *)
    stack up -d --build
    printf 'After DNS and HTTPS are ready, open https://%s/install\n' "$host"
    if [ -n "$token" ]; then
      printf '%s\n' 'Show your one-time code privately: sh scripts/launch.sh token' 'After sign-in and authenticator setup: sh scripts/launch.sh finish'
    fi;;
esac
