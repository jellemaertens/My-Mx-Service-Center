# Maakt één zelfstandig HTML-bestand (BOSS-Service.html) met alle CSS, JavaScript en het logo erin.
# Dat bestand open je gewoon met een dubbelklik in Edge of Chrome; er is geen webserver nodig.
# Gebruik: powershell -ExecutionPolicy Bypass -File build-single.ps1
param([string]$Out = (Join-Path (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)) 'BOSS-Service.html'))
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$utf8 = New-Object System.Text.UTF8Encoding($false)
$read = { param($p) [IO.File]::ReadAllText((Join-Path $root $p), $utf8) }

$logo = 'data:image/png;base64,' + [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'assets\boss-logo-wit.png')))
$icon = 'data:image/svg+xml;base64,' + [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'icons\icon.svg')))
$icon192 = 'data:image/png;base64,' + [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root 'icons\icon-192.png')))

$html = & $read 'index.html'
$css = & $read 'css\app.css'
$scripts = 'util', 'db', 'sync', 'signature', 'fotos', 'print', 'import', 'werkbon', 'insights', 'mail', 'extern', 'tijdlijn', 'xlsx', 'klantinfo', 'opvolging', 'klanten', 'app' | ForEach-Object {
  $js = & $read "js\$_.js"
  if ($js -match '</script') { throw "js/$_.js bevat '</script'" }
  "<script>/* js/$_.js */`n$js`n</script>"
}
# HA Dispenser Insights (page Dispensers) as base64: it is shown in an iframe via srcdoc
$insights = Join-Path $root 'insights\insights.html'
if (Test-Path $insights) { $scripts = @("<script>window.INSIGHTS_B64 = '" + [Convert]::ToBase64String([IO.File]::ReadAllBytes($insights)) + "';</script>") + $scripts }

# Manifest en service worker horen bij de webversie; in één bestand van schijf werken ze niet
# Only literal replacements: the CSS and JavaScript contain "$" characters that a regex replacement would change
$html = $html.Replace('<link rel="manifest" href="manifest.webmanifest">', '')
$html = $html.Replace('href="icons/icon.svg"', "href=`"$icon`"")
$html = $html.Replace('href="icons/icon-192.png"', "href=`"$icon192`"")
$html = $html.Replace('<link rel="stylesheet" href="css/app.css">', "<style>`n" + $css + "`n</style>")
$start = $html.IndexOf('<script src="js/util.js"></script>')
$endTag = '<script src="js/app.js"></script>'
$end = $html.IndexOf($endTag)
if ($start -lt 0 -or $end -lt 0) { throw 'Scripttags niet gevonden in index.html' }
$html = $html.Substring(0, $start) + ($scripts -join "`n") + $html.Substring($end + $endTag.Length)
$html = $html.Replace('assets/boss-logo-wit.png', $logo)

[IO.File]::WriteAllText($Out, $html, $utf8)
Write-Host "Gemaakt: $Out ($([math]::Round((Get-Item $Out).Length / 1KB)) kB)"
