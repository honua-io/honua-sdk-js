#!/usr/bin/env bash
# Open a pull request with the agent index generated in this checkout.
# The hygiene check of the organisation accepts trunk-owned files only on this branch name, from this
# app, with this commit subject directly on trunk.
set -euo pipefail

git add -- llms.txt
if git diff --cached --quiet; then
  echo "The committed agent index is up to date."
  exit 0
fi

branch="automation/derived-artifacts-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
title="chore(evidence): regenerate derived artifacts"
git config user.name "honua-io-bot[bot]"
git config user.email "321210756+honua-io-bot[bot]@users.noreply.github.com"
git checkout --quiet -b "${branch}"
git commit --quiet -m "${title} for ${GITHUB_SHA}"
git push --quiet "https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git" "${branch}"

# An earlier one no longer starts at the head of trunk, which the hygiene check requires.
gh pr list --repo "${GITHUB_REPOSITORY}" --state open --base trunk --json number,headRefName,author \
  --jq '.[] | select(.author.login == "app/honua-io-bot" and (.headRefName | startswith("automation/derived-artifacts-"))) | .number' |
  while read -r number; do
    gh pr close "${number}" --repo "${GITHUB_REPOSITORY}" --delete-branch
  done

gh pr create --repo "${GITHUB_REPOSITORY}" --base trunk --head "${branch}" --title "${title}" \
  --body "The agent index, generated from the packages at ${GITHUB_SHA}."
gh pr merge "${branch}" --repo "${GITHUB_REPOSITORY}" --auto --merge
