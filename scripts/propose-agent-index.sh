#!/usr/bin/env bash
# Open a pull request with the agent index generated in this checkout.
# The hygiene check of the organisation accepts trunk-owned files only on this branch name, from this
# app, with this commit subject directly on the newest trunk.
# GH_TOKEN belongs to the app. READ_TOKEN reads the checks of open pull requests, which the app may not.
set -euo pipefail

# A function is read whole before it runs, so the checkout below cannot change it.
propose() {
  remote="https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"
  branch="automation/derived-artifacts-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
  title="chore(evidence): regenerate derived artifacts"
  generated="$(mktemp)"
  cp llms.txt "${generated}"

  # Trunk may have moved while the packages were built.
  git fetch --quiet --depth=1 "${remote}" trunk
  git checkout --quiet --force -B "${branch}" FETCH_HEAD
  cp "${generated}" llms.txt
  git add -- llms.txt
  git rm --quiet --ignore-unmatch llms-full.txt api-report/stable-api.json
  if git diff --cached --quiet; then
    echo "The committed agent index is up to date."
    return
  fi

  proposals="$(GH_TOKEN="${READ_TOKEN}" gh pr list --repo "${GITHUB_REPOSITORY}" --state open --base trunk --limit 200 \
    --json number,headRefName,author,statusCheckRollup \
    --jq '.[] | select(.author.login == "app/honua-io-bot" and (.headRefName | startswith("automation/derived-artifacts-")))
      | "\(.number) \(.headRefName) \(any(.statusCheckRollup[]?; .conclusion == "FAILURE" and ((.name // "") | endswith("Repository hygiene"))))"')"
  while read -r number head has_failed; do
    [[ -n "${number}" ]] || continue
    git fetch --quiet --depth=1 "${remote}" "${head}"
    if [[ "${has_failed}" == "false" ]] && git diff --quiet --cached FETCH_HEAD -- llms.txt llms-full.txt api-report/stable-api.json; then
      echo "Pull request ${number} already has this index."
      gh pr merge "${number}" --repo "${GITHUB_REPOSITORY}" --auto --merge
      return
    fi
    gh pr close "${number}" --repo "${GITHUB_REPOSITORY}" --delete-branch
  done <<<"${proposals}"

  git config user.name "honua-io-bot[bot]"
  git config user.email "321210756+honua-io-bot[bot]@users.noreply.github.com"
  source_revision="$(git rev-parse HEAD)"
  git commit --quiet -m "${title} for ${source_revision}"
  git push --quiet "${remote}" "${branch}"
  gh pr create --repo "${GITHUB_REPOSITORY}" --base trunk --head "${branch}" --title "${title}" \
    --body "The agent index, generated from the packages at ${GITHUB_SHA}."
  gh pr merge "${branch}" --repo "${GITHUB_REPOSITORY}" --auto --merge
}

propose
