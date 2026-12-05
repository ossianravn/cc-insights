param([string]$PluginDir, [string]$ClaudeExecutable = 'claude')

$ErrorActionPreference = 'Stop'
$probeUtf8 = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = $probeUtf8
[Console]::InputEncoding = $probeUtf8
[Console]::OutputEncoding = $probeUtf8

$probeRoot = Split-Path -Parent $PSScriptRoot
$loadedPlugin = if ($PluginDir) { (Resolve-Path -LiteralPath $PluginDir).Path } else { $probeRoot }
$sessionId = [Guid]::NewGuid().ToString()
$common = @(
  '--plugin-dir', $loadedPlugin, '--setting-sources', 'project',
  '--strict-mcp-config', '--permission-mode', 'default', '--no-chrome',
  '--model', 'sonnet', '--tools', 'Read,Agent', '--allowedTools', 'Read,Agent',
  '--max-budget-usd', '0.40',
  '--system-prompt', 'You are running a local tool-call probe. Use only the requested probe files and tools. Do not edit files or use network tools.'
)

Push-Location -LiteralPath $probeRoot
try {
  $probeStatus = & $ClaudeExecutable @common --no-session-persistence -p '/insights-probe'
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  $probeText = $probeStatus -join "`n"
  if ($probeText -notmatch '"totals"' -or $probeText -notmatch '"committedObservations":\s*[1-9][0-9]*') {
    throw 'Insights did not load and acknowledge the collector startup write.'
  }
  Write-Output "Probe session: $sessionId"
  & $ClaudeExecutable @common --session-id $sessionId --name 'Insights terminal probe' --effort low -p 'Use Read on probes/does-not-exist.txt, which is intentionally missing. After receiving the tool result, use Read on probes/fixture.txt. Then use one foreground Agent to independently read probes/fixture.txt and verify the marker. Only after these steps, answer with the marker.'
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  & $ClaudeExecutable @common --resume $sessionId --effort high -p 'Reply with the marker from the previous turn. Do not call any tools.'
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  & node 'helper/main.mts' report $sessionId
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Pop-Location
}
