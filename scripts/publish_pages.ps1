# Publish Hit Counter to GitHub Pages: github.com/markandrewjenkins/hit-counter
#   -> https://markandrewjenkins.github.io/hit-counter/
#
# The site is web\ as it stands: page, scripts, fonts, Butterchurn and the latest crawl's data. Each publish
# replaces the gh-pages branch with one fresh commit, so the large data file never piles up in the repo's
# history. -Source also pushes the code (crawler, scripts, web without data, README) to the main branch.
#
# One-time setup on GitHub (Mark does this, signed in): create the empty public repo "hit-counter", then
# Settings > Pages > Build and deployment > Deploy from a branch > gh-pages, / (root).
# After that, `scripts\crawl_daily.ps1` publishes after each successful crawl if data\publish-pages.on exists.
#
# usage: powershell -ExecutionPolicy Bypass -File scripts\publish_pages.ps1 [-Source] [-Repo owner/name]
param([switch]$Source, [string]$Repo = 'markandrewjenkins/hit-counter')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$url = "https://github.com/$Repo.git"

function Push-Snapshot([string]$dir, [string]$branch, [string]$message) {
    Push-Location $dir
    try {
        git init -q -b $branch
        # Author for these throwaway repos only: GitHub's no-reply address, so no personal email goes public.
        $owner = $Repo.Split('/')[0]
        git config user.name $owner
        git config user.email "$owner@users.noreply.github.com"
        git config core.autocrlf false
        git add -A
        git commit -q -m $message
        if ($LASTEXITCODE -ne 0) { throw "git commit failed in $dir" }
        git push -q --force $url "${branch}:${branch}"
        if ($LASTEXITCODE -ne 0) { throw "git push to $url ($branch) failed: does the repo exist, and can this PC push to it?" }
    } finally { Pop-Location }
}

$data = Join-Path $root 'web\data\dashboard.json'
if (-not (Test-Path $data)) { throw "No crawl data yet: run python -m crawler.run first." }
$mb = (Get-Item $data).Length / 1MB
if ($mb -gt 95) { throw ("dashboard.json is {0:N0} MB; GitHub refuses files over 100 MB. Lower --artists or raise --min-streams." -f $mb) }

# ---- the site (gh-pages)
$site = Join-Path $root 'publish\site'
if (Test-Path $site) { Remove-Item -Recurse -Force $site }
New-Item -ItemType Directory -Force $site | Out-Null
Copy-Item -Recurse -Force (Join-Path $root 'web\*') $site
New-Item -ItemType File -Force (Join-Path $site '.nojekyll') | Out-Null   # serve files as they are, no Jekyll build
$stamp = Get-Date -Format 'yyyy-MM-dd HH:mm'
Push-Snapshot $site 'gh-pages' "Hit Counter site and data, $stamp"
"Published the site ({0:N1} MB of data) to $url (gh-pages)" -f $mb

# ---- the code (main), on request
if ($Source) {
    $src = Join-Path $root 'publish\source'
    if (Test-Path $src) { Remove-Item -Recurse -Force $src }
    New-Item -ItemType Directory -Force $src | Out-Null
    foreach ($item in 'crawler', 'scripts', 'web', 'README.md', 'serve.py') {
        Copy-Item -Recurse -Force (Join-Path $root $item) $src
    }
    Remove-Item -Recurse -Force (Join-Path $src 'web\data') -ErrorAction SilentlyContinue
    Get-ChildItem $src -Recurse -Directory -Filter '__pycache__' | Remove-Item -Recurse -Force
    "data/`npublish/`n__pycache__/`nweb/data/`n" | Out-File (Join-Path $src '.gitignore') -Encoding ascii
    Push-Snapshot $src 'main' "Hit Counter source, $stamp"
    "Published the source to $url (main)"
}
