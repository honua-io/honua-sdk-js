#!/usr/bin/env bash
# Shared lifecycle helpers for isolated candidate honua-server deployment scripts.

teardown() {
  docker rm -f "$server_container" "$pg_container" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  rm -rf "$work"
}

handle_candidate_command() {
  local command="$1"
  local script_name="$2"
  case "$command" in
    logs)
      docker logs "$server_container" 2>&1 || true
      exit 0
      ;;
    down)
      teardown
      exit 0
      ;;
    up) ;;
    *)
      echo "usage: ${script_name} up|logs|down" >&2
      exit 2
      ;;
  esac
}

wait_ready() {
  for _ in $(seq 1 60); do
    if [ "$(curl -s -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${port}/healthz/ready")" = "200" ]; then
      return 0
    fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$server_container" 2>/dev/null)" != "true" ]; then
      echo "the candidate container exited before becoming ready" >&2
      docker logs "$server_container" 2>&1 | tail -40 >&2 || true
      return 1
    fi
    sleep 3
  done
  echo "the candidate did not become ready" >&2
  docker logs "$server_container" 2>&1 | tail -40 >&2 || true
  return 1
}
