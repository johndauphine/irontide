# Run from any directory. Writes generated files under desktop/ only.
[CmdletBinding()]
param(
    [string]$Godot = "$PSScriptRoot\.tools\godot\Godot_v4.8-stable_windows_arm64_console.exe",
    [string]$Node = "$PSScriptRoot\.tools\node\node.exe",
    [string]$Template = "$PSScriptRoot\.tools\windows_release_arm64.exe",
    [switch]$Stage,
    [switch]$SkipBake,
    [switch]$Check
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $Node -PathType Leaf)) {
    $Node = (Get-Command node.exe -CommandType Application).Source
}
$Node = (Resolve-Path -LiteralPath $Node).Path
$Godot = (Resolve-Path -LiteralPath $Godot).Path
$Template = (Resolve-Path -LiteralPath $Template).Path
function Invoke-IrontideCommand {
    param([string]$Tool, [string[]]$Arguments)
    # Godot can report a script error and still return a zero exit code.
    $log = "$PSScriptRoot\.tools\last-command.log"
    # Windows PowerShell 5.1 turns a warning on stderr into a terminating error.
    $ErrorActionPreference = 'Continue'
    & $Tool @Arguments 2>&1 | ForEach-Object { "$_" } | Tee-Object -FilePath $log
    if ($LASTEXITCODE -ne 0) { throw "$Tool failed with exit code $LASTEXITCODE" }
    if (Select-String -Quiet -LiteralPath $log -Pattern '^(SCRIPT )?ERROR:|^FAIL ') {
        throw "Irontide build failed. See $log"
    }
}
function Assert-IrontideArm64 {
    param([string]$File)
    $pe = [IO.BinaryReader]::new([IO.File]::OpenRead($File))
    try {
        $pe.BaseStream.Position = 60
        $pe.BaseStream.Position = $pe.ReadInt32() + 4
        if ($pe.ReadUInt16() -ne 0xaa64) { throw "Expected an ARM64 binary at $File" }
    } finally {
        $pe.Dispose()
    }
}
Assert-IrontideArm64 $Template
Push-Location $PSScriptRoot
try {
    $output = if ($Stage) { 'build-next' } else { 'build' }
    if (Get-Process -Name Irontide -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$PSScriptRoot\$output\Irontide.exe" }) {
        throw 'The target is running. Export to the other folder using -Stage or omit -Stage.'
    }
    foreach ($dir in @($output, 'captures', '.tools')) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        if (-not (Test-Path -LiteralPath "$dir\.gdignore")) {
            New-Item -ItemType File -Path "$dir\.gdignore" | Out-Null
        }
    }
    if ($Template -ne "$PSScriptRoot\.tools\windows_release_arm64.exe") {
        Copy-Item -LiteralPath $Template -Destination '.tools\windows_release_arm64.exe'
    }
    if (-not $SkipBake) {
        if (-not (Test-Path -LiteralPath '..\node_modules\three')) {
            throw 'Run npm ci from the repository root first.'
        }
        if (-not (Test-Path -LiteralPath '.tools\node_modules\playwright-core\index.mjs')) {
            throw 'Install playwright-core in desktop/.tools as described in desktop/README.md. It is used to bake the web artwork.'
        }
        foreach ($step in @('game','interface','world','lighting','effects','surfaces','enemies','weapons','operator','textures','details','air')) {
            Invoke-IrontideCommand $Node @("tools/$step.mjs")
        }
    }
    if ($Check) {
        Invoke-IrontideCommand $Node @('tools/camera-reference.mjs')
        Invoke-IrontideCommand $Node @('tools/gamepad-reference.mjs')
        Invoke-IrontideCommand $Node @('tools/weapons.mjs','--motion-only','--reference-motion')
    }
    $baseArgs = @('--headless','--audio-driver','Dummy','--path',$PSScriptRoot,'--log-file',"$PSScriptRoot\.tools\build-engine.log")
    Invoke-IrontideCommand $Godot ($baseArgs + @('--import'))
    if ($Check) {
        foreach ($test in @('world/check.gd','tools/check-air.gd','enemies/check.gd','enemies/deaths.gd','weapons/test.gd','weapons/test_props.gd','weapons/parity.gd','tools/check-camera.gd','tools/check-gamepad.gd','operator/check.gd','operator/presentation.gd')) {
            Invoke-IrontideCommand $Godot ($baseArgs + @('--fixed-fps','60','--quit-after','3600','--script',"res://$test"))
        }
        foreach ($scenario in @('--smoke','--combat','--gamepad')) {
            Invoke-IrontideCommand $Godot ($baseArgs + @('--fixed-fps','60','--quit-after','30000','--',$scenario))
            if (-not (Select-String -Quiet -LiteralPath '.tools\last-command.log' -SimpleMatch 'IRONTIDE CHECK PASSED')) {
                throw "Irontide scenario $scenario did not complete."
            }
        }
    }
    Invoke-IrontideCommand $Godot ($baseArgs + @('--export-release','Windows ARM64',"$output/Irontide.exe"))
    Assert-IrontideArm64 "$PSScriptRoot\$output\Irontide.exe"
    if (-not (Test-Path -LiteralPath "$output\Irontide.pck")) { throw 'Missing exported game data' }
    Copy-Item -LiteralPath '..\docs\credits' -Destination $output -Recurse -Force
    Invoke-IrontideCommand $Godot ($baseArgs + @('--script','res://tools/notices.gd','--',$output))
    Write-Host "Ready: $PSScriptRoot\$output\Irontide.exe"
} finally {
    Pop-Location
}
