#!/usr/bin/env bash
# Package the products of publish-catalog-pair.sh on the machine running the seats.
set -euo pipefail
artifacts=$(realpath "${1:?supply the matched build artifact directory}")
base=${2:?supply the common local runtime image by digest}
revision=${3:?supply the baseline Git revision}
name=${4:?supply a unique local test image repository}
[[ $base =~ @sha256:[0-9a-f]{64}$ && $revision =~ ^[0-9a-f]{40}$ ]]
docker image inspect "$base" >/dev/null
candidate=$(tar -xOzf "$artifacts/candidate-server.tgz" ./Honua.Geoprocessing.dll | sha256sum)
baseline=$(sha256sum "$artifacts/baseline-Honua.Geoprocessing.dll")
[[ ${candidate%% *} != "${baseline%% *}" ]]
for variant in runtime candidate baseline; do
  if docker image inspect "$name:$variant" >/dev/null 2>&1; then
    echo 'A target tag already exists. Supply a new local image repository.' >&2
    exit 1
  fi
done

docker tag "$base" "$name:runtime"
trap 'docker image rm "$name:runtime" >/dev/null' EXIT
docker build --network=none --pull=false --build-arg "BASE=$name:runtime" --build-arg "REVISION=$revision" \
  -t "$name:candidate" -f - "$artifacts" <<'DOCKER'
ARG BASE=scratch
FROM ${BASE}
ARG REVISION
LABEL org.opencontainers.image.revision=$REVISION honua.eval.catalog="candidate" honua.runtime.compilation="managed-self-contained"
ADD candidate-server.tgz /app/
DOCKER
docker build --network=none --pull=false --build-arg "CANDIDATE=$name:candidate" \
  -t "$name:baseline" -f - "$artifacts" <<'DOCKER'
ARG CANDIDATE=scratch
FROM ${CANDIDATE}
LABEL honua.eval.catalog="baseline"
COPY --chmod=0644 baseline-Honua.Geoprocessing.dll /app/Honua.Geoprocessing.dll
DOCKER
docker image inspect "$name:candidate" "$name:baseline" --format '{{.Id}}'
