#!/usr/bin/env bash
set -euo pipefail
cd /opt/boke
exec 9>.publish.lock
flock -n 9 || exit 0
repo=ayylpk/boke
fetch() { curl --proto '=https' --proto-redir '=https' -fsSL --max-time 35 --retry 1 "$@"; }
commit=$(fetch "https://api.github.com/repos/$repo/commits/published" -H "Accept: application/vnd.github.sha")
[[ "$commit" =~ ^[a-f0-9]{40}$ ]]
if [[ -f .published && "$(<.published)" == "$commit" ]]; then exit 0; fi
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
fetch "https://codeload.github.com/$repo/tar.gz/$commit" -o "$tmp/site.tar.gz"
mkdir "$tmp/dist"
tar xzf "$tmp/site.tar.gz" --strip-components=1 --no-same-owner -C "$tmp/dist"
test -s "$tmp/dist/index.html"
test -s "$tmp/dist/knowledge.html"
test -z "$(find "$tmp/dist" ! -type d ! -type f -print -quit)"
revision=$(<"$tmp/dist/revision.txt")
[[ "$revision" =~ ^[a-f0-9]{40}$ ]]
image="boke:site-$commit"
old=$(sed -n 's/^BLOG_IMAGE=//p' .env)
[[ "$old" =~ ^boke:[a-zA-Z0-9._-]+$ ]]
chmod -R a+rX "$tmp/dist"
chmod 705 "$tmp/dist"
docker build --pull=false -f Dockerfile.site -t "$image" "$tmp/dist"
activate() {
  BLOG_IMAGE="$1" docker compose up -d --no-build --pull never --wait --wait-timeout 60 blog
}
if activate "$image" && [[ "$(curl -fsS --max-time 5 http://127.0.0.1:8766/revision.txt)" == "$revision" ]]; then
  sed -i "s/^BLOG_IMAGE=.*/BLOG_IMAGE=$image/" .env
  if [[ -f .previous-image ]]; then
    previous=$(<.previous-image)
    if [[ "$previous" =~ ^boke:site-[a-f0-9]{40}$ && "$previous" != "$image" && "$previous" != "$old" ]]; then
      docker image rm "$previous" || true
    fi
  fi
  echo "$old" > .previous-image
  echo "$commit" > .published
  echo "Published $revision (previous image $old)"
else
  echo "Deployment failed, reverting to $old" >&2
  activate "$old"
  exit 1
fi
