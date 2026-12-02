<#
    One-click launcher for stadia-hab-unlock.

    It finds VirtualBox and the image, waits for the controller to appear in
    SDP mode, warns about the antivirus USB filter that makes VirtualBox hang,
    boots the throwaway VM, reports the result and always cleans up.

    You still have to do one physical thing: hold the Options button (the three
    dots on the left) while plugging the controller in. Nothing can fake that.
#>
[CmdletBinding()]
param(
    [switch]$DryRun,
    [int]$Wait = 150,
    [string]$IsoPath,
    [string]$VBoxManagePath
)

# Native tools write to stderr all the time; only cmdlets that opt in (-ErrorAction
# Stop) should be able to abort the run.
$ErrorActionPreference = 'Continue'

$VM      = 'stadia-hab-unlock'
$USBKEY  = 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{36fc9e60-c465-11cf-8056-444553540000}'
$DEFAULT_FILTERS = @('usbstor', 'usbccgp', 'UASPStor', 'usbhub', 'usbhub3')

function Say([string]$Text, [string]$Color = 'Gray') {
    if ([string]::IsNullOrEmpty($Text)) {
        Write-Host ''
    } else {
        Write-Host $Text -ForegroundColor $Color
    }
}

function Fail([string]$Text) {
    Say "[x] $Text" 'Red'
}

function Find-VBoxManage {
    if ($VBoxManagePath -and (Test-Path $VBoxManagePath)) { return $VBoxManagePath }
    $cands = @(
        (Join-Path ${env:ProgramFiles} 'Oracle\VirtualBox\VBoxManage.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'Oracle\VirtualBox\VBoxManage.exe'),
        'C:\Program Files\Oracle\VirtualBox\VBoxManage.exe'
    )
    foreach ($c in $cands) {
        if ($c -and (Test-Path $c)) { return (Resolve-Path $c).Path }
    }
    $cmd = Get-Command 'VBoxManage.exe' -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return $null
}

function Find-Image {
    param([string]$Name)
    $root = Split-Path -Parent $PSScriptRoot
    $cands = @(
        (Join-Path $PSScriptRoot $Name),
        (Join-Path $root "dist\$Name"),
        (Join-Path $root $Name),
        (Join-Path (Get-Location) $Name)
    )
    foreach ($c in $cands) {
        if ($c -and (Test-Path $c)) { return (Resolve-Path $c).Path }
    }
    return $null
}

function Get-UsbClassFilters {
    try {
        $f = (Get-ItemProperty -Path $USBKEY -ErrorAction Stop).UpperFilters
        if ($null -eq $f) { return @() }
        return @($f)
    } catch {
        return @()
    }
}

# Split `VBoxManage list usbhost` into per-device blocks and describe the controller.
function Get-ControllerState {
    param([string]$VBox)

    $raw = & $VBox list usbhost 2>$null
    if (-not $raw) { return @{ State = 'NONE' } }

    $blocks = New-Object System.Collections.ArrayList
    $cur = New-Object System.Collections.ArrayList
    foreach ($line in $raw) {
        if ([string]::IsNullOrWhiteSpace($line)) {
            if ($cur.Count -gt 0) { [void]$blocks.Add(($cur -join "`n")); $cur.Clear() }
        } else {
            [void]$cur.Add($line)
        }
    }
    if ($cur.Count -gt 0) { [void]$blocks.Add(($cur -join "`n")) }

    foreach ($b in $blocks) {
        if ($b -match 'VendorId:\s+0x1fc9' -and $b -match 'ProductId:\s+0x0135') {
            $name = ''
            if ($b -match 'Product:\s+(.+?)\s*$') { $name = $Matches[1].Trim() }
            $state = 'BLOCKED'
            if ($name) { $state = 'OK' }
            $dev = 'SP'
            if ($name -match 'FR\s*Blank') { $dev = 'FR' }
            $addr = ''
            if ($b -match 'Address:\s+(.+?)\s*$') { $addr = $Matches[1].Trim() }
            return @{ State = $state; Name = $name; Dev = $dev; Address = $addr }
        }
    }
    return @{ State = 'NONE' }
}

function Remove-OurVM {
    param([string]$VBox)
    & $VBox controlvm $VM poweroff 2>$null | Out-Null
    Start-Sleep -Milliseconds 800
    & $VBox unregistervm $VM --delete 2>$null | Out-Null
}

# ---------------------------------------------------------------- preamble ---
Say ''
Say '  Stadia HAB unlock  ' 'White'
Say '  -----------------  ' 'DarkGray'
Say ''
if ($DryRun) { Say '  mode: DRY RUN (boots the VM, does not touch the controller)' 'Yellow' }

$vbox = Find-VBoxManage
if (-not $vbox) {
    Fail 'VirtualBox was not found.'
    Say '    Install it from https://www.virtualbox.org/wiki/Downloads and run this again.' 'Gray'
    exit 2
}
Say "  VirtualBox : $vbox" 'DarkGray'

if (-not $IsoPath) { $IsoPath = Find-Image 'unlock.iso' }
if (-not $IsoPath -or -not (Test-Path $IsoPath)) {
    Fail 'unlock.iso was not found.'
    Say '    Put unlock.iso next to this script, or in the dist\ folder above it.' 'Gray'
    Say '    Download it from the Releases page, or build it: python build\build_iso.py' 'Gray'
    exit 2
}
Say "  image      : $IsoPath" 'DarkGray'

$log = Join-Path $env:TEMP 'stadia-unlock.log'
if (Test-Path $log) { Remove-Item $log -Force }

# ------------------------------------------------------- blocker detection ---
# Only matters when a device is actually being passed through.
$filters = @()
$suspicious = @()
if (-not $DryRun) {
    $filters = Get-UsbClassFilters
    $suspicious = @($filters | Where-Object { $_ -and ($DEFAULT_FILTERS -notcontains $_) })
}
if ($suspicious.Count -gt 0) {
    Say ''
    Say '  [!] A third-party USB filter driver is installed:' 'Yellow'
    Say ("      " + ($suspicious -join ', ')) 'Yellow'
    Say ''
    Say '      VirtualBox cannot detach the controller while that driver is active.' 'Gray'
    Say '      Symptom: list usbhost shows the device with NO "Product:" line, and the' 'Gray'
    Say '      guest never sees it.' 'Gray'
    Say ''
    Say '      Usually this belongs to your antivirus / endpoint protection. Look for a' 'Gray'
    Say '      "device control" or "USB device monitoring" switch, or add 1FC9:0135 to' 'Gray'
    Say '      its trusted-device list. Exiting the tray icon is NOT enough - the kernel' 'Gray'
    Say '      driver keeps running.' 'Gray'
    Say ''
    try {
        Read-Host '      Press Enter once it is off (or Enter to try anyway)' | Out-Null
    } catch {
        Say '      (no console to ask on: continuing anyway)' 'DarkGray'
    }
    Say ''
}

# ------------------------------------------------------------- wait device ---
if (-not $DryRun) {
    Say '  Waiting for the controller...' 'Cyan'
    Say '  >> Hold the Options button (the three dots on the left) and plug the' 'White'
    Say '     USB cable in now. Keep holding until Windows sees the device.' 'White'
    Say ''

    $deadline = (Get-Date).AddSeconds($Wait)
    $tick = 0
    $lastState = ''
    $blockedSince = $null
    $state = @{ State = 'NONE' }

    while ((Get-Date) -lt $deadline) {
        $state = Get-ControllerState $vbox

        if ($state.State -eq 'OK') { break }

        if ($state.State -eq 'BLOCKED') {
            if ($null -eq $blockedSince) {
                Say ''
                Say '  [~] The device is plugged in but VirtualBox cannot read its descriptors.' 'Yellow'
                Say '      That is the antivirus filter problem, not the controller.' 'Gray'
                Say '      Turn it off, then UNPLUG and REPLUG. Waiting 30s in case you are' 'Gray'
                Say '      doing that right now...' 'Gray'
                Say ''
                $blockedSince = Get-Date
            } elseif (((Get-Date) - $blockedSince).TotalSeconds -gt 30) {
                # It will not fix itself; do not sit here for another two minutes.
                break
            }
        } else {
            $blockedSince = $null
            if (($tick % 20) -eq 0) {
                $left = [int]($deadline - (Get-Date)).TotalSeconds
                Say ("      ... still waiting ({0}s left)" -f $left) 'DarkGray'
            }
        }

        $lastState = $state.State
        $tick++
        Start-Sleep -Milliseconds 1500
    }

    if ($state.State -ne 'OK') {
        Say ''
        if ($state.State -eq 'BLOCKED') {
            Fail 'The controller is there, but VirtualBox cannot open it.'
            Say '    Almost always a security suite holding the USB device class.' 'Gray'
        } else {
            Fail 'No 1fc9:0135 device appeared.'
            Say '    Hold the Options button (three dots) while plugging in, not after.' 'Gray'
            Say '    Check Windows Device Manager for "SP Blank RT Family".' 'Gray'
        }
        Say '    Nothing was written; the fuse is untouched.' 'Gray'
        exit 1
    }

    if ($state.Dev -eq 'FR') {
        Say ''
        Say ("  [ok] this controller is already unlocked ({0})." -f $state.Name) 'Green'
        Say '       The FIELD_RETURN fuse is one-way - there is nothing left to do here.' 'Gray'
        Say '       No VM was started, nothing was written.' 'Gray'
        exit 0
    }

    Say ''
    Say ("  [ok] found it: {0}" -f $state.Name) 'Green'
    Say ''
}

# ---------------------------------------------------------------- run a VM ---
Say '  Booting the VM (it writes the payload and powers itself off)...' 'Cyan'

Remove-OurVM $vbox

$steps = @(
    @('createvm', '--name', $VM, '--ostype', 'Linux26_64', '--register'),
    @('modifyvm', $VM, '--memory', '256', '--cpus', '1', '--nic1', 'none',
      '--audio-driver', 'none', '--usb', 'on', '--boot1', 'dvd',
      '--boot2', 'none', '--boot3', 'none', '--boot4', 'none'),
    @('modifyvm', $VM, '--uart1', '0x3F8', '4', '--uartmode1', 'file', $log),
    @('storagectl', $VM, '--name', 'IDE', '--add', 'ide', '--controller', 'PIIX4'),
    @('storageattach', $VM, '--storagectl', 'IDE', '--port', '1', '--device', '0',
      '--type', 'dvddrive', '--medium', $IsoPath)
)
foreach ($s in $steps) {
    & $vbox @s 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Fail ("VBoxManage failed: " + ($s -join ' '))
        Remove-OurVM $vbox
        exit 3
    }
}
# USB 2.0 needs the Extension Pack and is not required; ignore failures here.
& $vbox modifyvm $VM --usbehci on 2>&1 | Out-Null
if (-not $DryRun) {
    & $vbox usbfilter add 0 --target $VM --name 'NXP SDP' --vendorid 1FC9 --productid 0135 2>&1 | Out-Null
}

& $vbox startvm $VM --type headless 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
    Fail 'VirtualBox refused to start the VM.'
    Remove-OurVM $vbox
    exit 3
}

$started = Get-Date
$seen = $false
while ($true) {
    $running = & $vbox list runningvms 2>$null | Select-String -SimpleMatch $VM
    if ($DryRun) {
        if ((Test-Path $log) -and (Select-String -Path $log -Pattern '\[unlock\] start' -Quiet)) { break }
    }
    if (-not $running) { break }
    if (((Get-Date) - $started).TotalSeconds -gt 240) {
        Say '  [!] still running after 240s, forcing it off' 'Yellow'
        break
    }
    Start-Sleep -Milliseconds 1200
}

Remove-OurVM $vbox

# ------------------------------------------------------------------ report ---
Say ''
Say '  ---- what happened inside the VM ----' 'DarkGray'
$logText = ''
if (Test-Path $log) {
    $logText = (Get-Content $log -Raw) -replace "`r", ''
    foreach ($line in ($logText -split "`n")) {
        if ($line -match '\[unlock\]') { Say ("  " + $line.Trim()) 'Gray' }
    }
} else {
    Say '  (no serial output at all - the VM never booted)' 'Yellow'
}
Say '  -------------------------------------' 'DarkGray'
Say ''

if ($DryRun) {
    if ($logText -match '\[unlock\] start') {
        Say '  [ok] dry run: the image booted and started the unlock script.' 'Green'
        Say '       Nothing was written to any device.' 'Gray'
        exit 0
    }
    Fail 'The VM booted but never reached the unlock script.'
    exit 1
}

if ($logText -match 'written to') {
    Say '  [ok] the 2047-byte payload was written to the controller.' 'Green'
    Start-Sleep -Seconds 2
    $after = Get-ControllerState $vbox
    if ($after.State -eq 'OK' -and $after.Dev -eq 'FR') {
        Say ("  [ok] unlocked: the controller now reports '{0}'." -f $after.Name) 'Green'
        Say '       Unplug it, then plug it back in normally to use it.' 'Gray'
        exit 0
    }
    Say ''
    Say '  [!] The payload went in but the device still does not say "FR Blank".' 'Yellow'
    Say '      Put it back into SDP mode and run this again.' 'Gray'
    exit 4
}

Fail 'The VM never got the controller.'
Say '    "no 1fc9:0135 hidraw" -> it was not in SDP mode when the VM started.' 'Gray'
Say '    nothing at all          -> VirtualBox could not detach it from Windows.' 'Gray'
Say '    See docs/troubleshooting.md.' 'Gray'
exit 1
