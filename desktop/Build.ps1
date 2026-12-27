# Run from any directory. Writes generated files under desktop/ only.
# -Share also makes desktop\share\Irontide-Windows-*.zip, the downloads for ARM and for Intel or AMD computers.
[CmdletBinding()]
param(
    [string]$Godot = "$PSScriptRoot\.tools\godot\Godot_v4.8-stable_windows_arm64_console.exe",
    [string]$Node = "$PSScriptRoot\.tools\node\node.exe",
    [string]$Template = "$PSScriptRoot\.tools\windows_release_arm64.exe",
    [string]$TemplateX64 = "$PSScriptRoot\.tools\windows_release_x86_64.exe",
    [switch]$Share,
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
# Check the processor that a program is for, from its file header.
function Assert-IrontideMachine {
    param([string]$File, [int]$Machine = 0xaa64)
    $pe = [IO.BinaryReader]::new([IO.File]::OpenRead($File))
    try {
        $pe.BaseStream.Position = 60
        $pe.BaseStream.Position = $pe.ReadInt32() + 4
        if ($pe.ReadUInt16() -ne $Machine) { throw ('Expected a binary for machine 0x{0:x} at {1}' -f $Machine, $File) }
    } finally {
        $pe.Dispose()
    }
}
# The game data is inside the program. Without it the program is only the size of its template.
function Assert-IrontidePacked {
    param([string]$File, [string]$From)
    if ((Get-Item -LiteralPath $File).Length -lt (Get-Item -LiteralPath $From).Length + 100MB) { throw "Missing game data in $File" }
}
Assert-IrontideMachine $Template
if ($Share) { Assert-IrontideMachine $TemplateX64 0x8664 }
Push-Location $PSScriptRoot
try {
    $output = if ($Stage) { 'build-next' } else { 'build' }
    if (Get-Process -Name Irontide -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$PSScriptRoot\$output\Irontide.exe" }) {
        throw 'The target is running. Export to the other folder using -Stage or omit -Stage.'
    }
    foreach ($dir in @($output, 'captures', '.tools') + @(if ($Share) { 'share', 'share\x64' })) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        if (-not (Test-Path -LiteralPath "$dir\.gdignore")) {
            New-Item -ItemType File -Path "$dir\.gdignore" | Out-Null
        }
    }
    if ($Share -and $TemplateX64 -ne "$PSScriptRoot\.tools\windows_release_x86_64.exe") {
        Copy-Item -LiteralPath $TemplateX64 -Destination '.tools\windows_release_x86_64.exe'
    }
    if ($Template -ne "$PSScriptRoot\.tools\windows_release_arm64.exe") {
        Copy-Item -LiteralPath $Template -Destination '.tools\windows_release_arm64.exe'
    }
    $sharpPack = @('data\world\sharp.bin', 'data\world\sharp.json')
    if (-not $SkipBake) {
        if (-not (Test-Path -LiteralPath '..\node_modules\three')) {
            throw 'Run npm ci from the repository root first.'
        }
        if (-not (Test-Path -LiteralPath '.tools\node_modules\playwright-core\index.mjs')) {
            throw 'Install playwright-core in desktop/.tools as described in desktop/README.md. It is used to bake the web artwork.'
        }
        # A pack of sharper textures fits only the level it was made from, so it must not outlive that level.
        Remove-Item -LiteralPath $sharpPack -ErrorAction SilentlyContinue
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
    if (Test-Path -LiteralPath '.tools\originals') {
        # Sharper textures for High and Ultra. tools/originals.mjs fetches their sources.
        # -SkipBake keeps a finished pack, but makes one that is missing or was interrupted.
        if (@($sharpPack | Where-Object { Test-Path -LiteralPath $_ }).Count -lt $sharpPack.Count) {
            Invoke-IrontideCommand $Godot ($baseArgs + @('--script','res://tools/sharpen.gd'))
        }
    } else {
        Remove-Item -LiteralPath $sharpPack -ErrorAction SilentlyContinue
    }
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
    Assert-IrontideMachine "$PSScriptRoot\$output\Irontide.exe"
    Assert-IrontidePacked "$output\Irontide.exe" $Template
    # Left by builds that kept the data in a second file.
    Remove-Item -LiteralPath "$output\Irontide.pck" -ErrorAction SilentlyContinue
    Copy-Item -LiteralPath '..\docs\credits' -Destination $output -Recurse -Force
    Invoke-IrontideCommand $Godot ($baseArgs + @('--script','res://tools/notices.gd','--',$output))
    if ($Share) {
        Invoke-IrontideCommand $Godot ($baseArgs + @('--export-release','Windows x64','share/x64/Irontide.exe'))
        Assert-IrontideMachine "$PSScriptRoot\share\x64\Irontide.exe" 0x8664
        Assert-IrontidePacked 'share\x64\Irontide.exe' $TemplateX64
        # The licences of the art and of Godot go along with every copy.
        Compress-Archive -Force -Path "$output\Irontide.exe","$output\credits" -DestinationPath 'share\Irontide-Windows-ARM64.zip'
        Compress-Archive -Force -Path 'share\x64\Irontide.exe',"$output\credits" -DestinationPath 'share\Irontide-Windows-x64.zip'
    }
    Write-Host "Ready: $PSScriptRoot\$output\Irontide.exe"
} finally {
    Pop-Location
}
