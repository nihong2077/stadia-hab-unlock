<#
    stadia-hab-unlock — 启动器 / launcher

    检查环境、等待手柄进入 SDP 模式、启动一次性虚拟机写入载荷、报告结果并清理。
    Checks the environment, waits for the controller in SDP mode, boots a
    throwaway VM to write the payload, reports the result and cleans up.
#>
[CmdletBinding()]
param(
    [switch]$DryRun,
    [int]$Wait = 150,
    [string]$IsoPath,
    [string]$VBoxManagePath
)

# Native tools write to stderr constantly; only cmdlets that opt in
# (-ErrorAction Stop) should be able to abort the run.
$ErrorActionPreference = 'Continue'

$VM     = 'stadia-hab-unlock'
$USBKEY = 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{36fc9e60-c465-11cf-8056-444553540000}'
$BENIGN = @('usbstor', 'usbccgp', 'UASPStor', 'usbhub', 'usbhub3')
$RULE   = ([string][char]0x2500) * 66

# Dry runs skip the "wait for the controller" stage, so the step count differs.
if ($DryRun) {
    $N1 = '1 / 3'; $N3 = '2 / 3'; $N4 = '3 / 3'
} else {
    $N1 = '1 / 4'; $N3 = '3 / 4'; $N4 = '4 / 4'
}

# ------------------------------------------------------------------ output ---
function Rule { Write-Host $RULE -ForegroundColor DarkGray }

function Pair([string]$zh, [string]$en, [string]$indent = '  ', [string]$color = 'Gray') {
    Write-Host ($indent + $zh) -ForegroundColor $color
    Write-Host ($indent + $en) -ForegroundColor DarkGray
}

function Section([string]$zh, [string]$en) {
    Write-Host ''
    Write-Host ('  ' + $zh) -ForegroundColor Cyan
    Write-Host ('  ' + $en) -ForegroundColor DarkCyan
}

function Info([string]$label, [string]$value) {
    Write-Host ('    ' + $label + '  ') -NoNewline -ForegroundColor Gray
    Write-Host $value -ForegroundColor DarkGray
}

function OK([string]$zh, [string]$en) {
    Write-Host ('    [ok] ' + $zh) -ForegroundColor Green
    Write-Host ('         ' + $en) -ForegroundColor DarkGray
}

function Warn([string]$zh, [string]$en) {
    Write-Host ('    [!!] ' + $zh) -ForegroundColor Yellow
    Write-Host ('         ' + $en) -ForegroundColor DarkGray
}

function Err([string]$zh, [string]$en) {
    Write-Host ('    [xx] ' + $zh) -ForegroundColor Red
    Write-Host ('         ' + $en) -ForegroundColor DarkGray
}

function Note([string]$zh, [string]$en) {
    Write-Host ('         ' + $zh) -ForegroundColor DarkGray
    Write-Host ('         ' + $en) -ForegroundColor DarkGray
}

# ------------------------------------------------------------- environment ---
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
            return @{ State = $state; Name = $name; Dev = $dev }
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

# ------------------------------------------------------------------ header ---
Write-Host ''
Rule
Write-Host '  STADIA HAB 解锁' -ForegroundColor White
Write-Host '  STADIA HAB UNLOCK' -ForegroundColor DarkGray
Rule
Write-Host '  Google Stadia 手柄 · NXP 安全启动' -ForegroundColor DarkGray
Write-Host '  Google Stadia controller · NXP secure boot' -ForegroundColor DarkGray
if ($DryRun) {
    Write-Host ''
    Warn '演练模式：只启动虚拟机，不接管设备' 'DRY RUN: boot the VM, never touch the controller'
}

# ------------------------------------------------------------- step 1 / 4 ---
Section ($N1 + '   环境检查') 'Environment'

$vbox = Find-VBoxManage
if (-not $vbox) {
    Err '没有找到 VirtualBox' 'VirtualBox was not found.'
    Note '请先从 https://www.virtualbox.org 安装 7.x，再运行本程序' `
         'Install VirtualBox 7.x from https://www.virtualbox.org, then run this again.'
    Write-Host ''
    exit 2
}
Info 'VirtualBox' $vbox

if (-not $IsoPath) { $IsoPath = Find-Image 'unlock.iso' }
if (-not $IsoPath -or -not (Test-Path $IsoPath)) {
    Err '没有找到 unlock.iso' 'unlock.iso was not found.'
    Note '把它放在本程序同一目录，或上一层的 dist\ 目录' `
         'Put it next to this script, or in the dist\ folder above it.'
    Note '也可以从 Releases 页面下载，或自行构建：python build\build_iso.py' `
         'Or download it from Releases / build it: python build\build_iso.py'
    Write-Host ''
    exit 2
}
$isoSize = [math]::Round((Get-Item $IsoPath).Length / 1MB, 1)
Info '镜像 image' ("{0}  ({1} MB)" -f $IsoPath, $isoSize)

$log = Join-Path $env:TEMP 'stadia-unlock.log'
if (Test-Path $log) { Remove-Item $log -Force }

# USB class filters are only relevant when a device is actually passed through.
$suspicious = @()
if (-not $DryRun) {
    $suspicious = @(Get-UsbClassFilters | Where-Object { $_ -and ($BENIGN -notcontains $_) })
}

if ($suspicious.Count -gt 0) {
    Write-Host ''
    Warn '检测到第三方 USB 过滤驱动' 'A third-party USB filter driver is installed'
    Info '驱动 driver' ($suspicious -join ', ')
    Note '它会在 VirtualBox 接管设备时阻止交接，导致虚拟机里看不到手柄' `
         'It blocks VirtualBox from detaching the device, so the guest never sees it.'
    Note '特征：设备列表里这台没有 Product 行' `
         'Symptom: this device has no "Product:" line in list usbhost.'
    Note '请在杀毒软件里关闭「设备管控 / USB 设备监控」，或把 1FC9:0135 加入信任' `
         'Turn off "device control / USB monitoring" in your antivirus, or trust 1FC9:0135.'
    Note '仅退出托盘图标无效，内核驱动仍在运行' `
         'Exiting the tray icon is not enough - the kernel driver keeps running.'
    Write-Host ''
    Write-Host '         ' -NoNewline
    Write-Host '处理后按回车继续 / press Enter once done: ' -NoNewline -ForegroundColor Gray
    try { Read-Host | Out-Null } catch { Write-Host '' }
} else {
    OK '环境就绪' 'environment ready'
}

# ------------------------------------------------------------- step 2 / 4 ---
if (-not $DryRun) {
    Section '2 / 4   等待设备' 'Waiting for the controller'
    Pair '请按住 ⋯（手柄左侧三个点），再插入 USB-C 线' `
         'Hold ⋯ (the three dots on the left) while plugging the cable in' '    ' 'White'
    Write-Host ''

    $deadline = (Get-Date).AddSeconds($Wait)
    $tick = 0
    $blockedSince = $null
    $state = @{ State = 'NONE' }

    while ((Get-Date) -lt $deadline) {
        $state = Get-ControllerState $vbox
        if ($state.State -eq 'OK') { break }

        if ($state.State -eq 'BLOCKED') {
            if ($null -eq $blockedSince) {
                Warn '设备已插入，但 VirtualBox 读不到它的描述符' `
                     'The device is plugged in, but VirtualBox cannot read its descriptors'
                Note '这通常是杀毒软件拦住了，不是手柄的问题' `
                     'Usually the antivirus, not the controller.'
                Note '请关闭该功能后拔出重插；此处再等 30 秒' `
                     'Turn it off, then unplug and replug. Waiting 30s.'
                Write-Host ''
                $blockedSince = Get-Date
            } elseif (((Get-Date) - $blockedSince).TotalSeconds -gt 30) {
                break
            }
        } else {
            $blockedSince = $null
            if (($tick % 20) -eq 0) {
                $left = [int]($deadline - (Get-Date)).TotalSeconds
                Write-Host ("         等待中 / waiting ... {0}s" -f $left) -ForegroundColor DarkGray
            }
        }

        $tick++
        Start-Sleep -Milliseconds 1500
    }

    if ($state.State -ne 'OK') {
        Write-Host ''
        if ($state.State -eq 'BLOCKED') {
            Err '设备在位，但 VirtualBox 无法接管' 'The controller is there, but VirtualBox cannot open it'
            Note '先关闭杀毒软件的设备管控，再拔出重插' `
                 'Turn off the antivirus device control, then unplug and replug.'
        } else {
            Err '没有出现 1FC9:0135 设备' 'No 1fc9:0135 device appeared'
            Note '要在插入的瞬间按住 ⋯，而不是插好之后再按' `
                 'Hold ⋯ while plugging in, not after the cable is already in.'
            Note '设备管理器里应显示 SP Blank RT Family' `
                 'Device Manager should list "SP Blank RT Family".'
        }
        Note '未写入任何数据，熔丝未被改动' 'Nothing was written; the fuse is untouched.'
        Write-Host ''
        exit 1
    }

    if ($state.Dev -eq 'FR') {
        OK ('设备已解锁：' + $state.Name) ('already unlocked: ' + $state.Name)
        Note 'FIELD_RETURN 熔丝不可逆，没有可做的操作' `
             'The FIELD_RETURN fuse is one-way; there is nothing left to do.'
        Note '未启动虚拟机，未写入任何数据' 'No VM was started, nothing was written.'
        Write-Host ''
        exit 0
    }

    OK ('已找到设备：' + $state.Name) ('found: ' + $state.Name)
    Info '模式 mode' 'SDP (1FC9:0135)'
}

# ------------------------------------------------------------- step 3 / 4 ---
if ($DryRun) {
    Section ($N3 + '   运行虚拟机（演练）') 'Running the VM (dry run)'
} else {
    Section ($N3 + '   运行虚拟机') 'Running the VM'
}

Pair '写入完成后虚拟机会自动关机' 'The VM writes the payload, then powers itself off' '    ' 'Gray'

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
$failed = $null
foreach ($s in $steps) {
    & $vbox @s 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { $failed = ($s -join ' '); break }
}
if ($failed) {
    Err '创建虚拟机失败' 'VBoxManage could not create the VM'
    Note $failed $failed
    Remove-OurVM $vbox
    Write-Host ''
    exit 3
}

# USB 2.0 needs the Extension Pack and is not required here.
& $vbox modifyvm $VM --usbehci on 2>&1 | Out-Null
if (-not $DryRun) {
    & $vbox usbfilter add 0 --target $VM --name 'NXP SDP' --vendorid 1FC9 --productid 0135 2>&1 | Out-Null
}

& $vbox startvm $VM --type headless 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
    Err '虚拟机启动失败' 'VirtualBox refused to start the VM'
    Remove-OurVM $vbox
    Write-Host ''
    exit 3
}

$started = Get-Date
while ($true) {
    $running = & $vbox list runningvms 2>$null | Select-String -SimpleMatch $VM
    if ($DryRun) {
        if ((Test-Path $log) -and (Select-String -Path $log -Pattern '\[unlock\] start' -Quiet)) { break }
    }
    if (-not $running) { break }
    if (((Get-Date) - $started).TotalSeconds -gt 240) {
        Warn '超过 240 秒仍未结束，强制关闭' 'Still running after 240s, forcing it off'
        break
    }
    Start-Sleep -Milliseconds 1200
}

Remove-OurVM $vbox

# ------------------------------------------------------------- step 4 / 4 ---
Write-Host ''
Write-Host '    虚拟机串口输出 / serial output from the guest' -ForegroundColor DarkGray

$logText = ''
if (Test-Path $log) {
    $logText = (Get-Content $log -Raw) -replace "`r", ''
    $lines = @($logText -split "`n" | Where-Object { $_ -match '\[unlock\]' })
    if ($lines.Count -gt 0) {
        foreach ($line in $lines) { Write-Host ('      ' + $line.Trim()) -ForegroundColor DarkGray }
    } else {
        Write-Host '      (没有任何输出 / no output)' -ForegroundColor DarkGray
    }
} else {
    Write-Host '      (没有任何输出 / no output)' -ForegroundColor DarkGray
}

Section ($N4 + '   结果') 'Result'

if ($DryRun) {
    if ($logText -match '\[unlock\] start') {
        OK '演练通过：镜像正常启动并进入解锁脚本' 'dry run passed: the image booted and started the script'
        Note '未写入任何设备' 'Nothing was written to any device.'
        Write-Host ''
        exit 0
    }
    Err '虚拟机能启动，但没有进入解锁脚本' 'The VM booted but never reached the unlock script'
    Write-Host ''
    exit 1
}

if ($logText -match 'written to') {
    OK '载荷已写入' 'payload written to the controller'
    Start-Sleep -Seconds 2
    $after = Get-ControllerState $vbox
    if ($after.State -eq 'OK' -and $after.Dev -eq 'FR') {
        OK ('设备已解锁：' + $after.Name) ('unlocked: ' + $after.Name)
        Note '拔出后重新插入即可正常使用' 'Unplug it, then plug it back in normally.'
        Write-Host ''
        exit 0
    }
    Warn '载荷已写入，但设备未变成 FR Blank' 'The payload went in, but the device is not FR Blank yet'
    Note '重新进入 SDP 模式再运行一次' 'Put it back into SDP mode and run this again.'
    Write-Host ''
    exit 4
}

Err '虚拟机没有拿到设备' 'The VM never got the controller'
Note '"no 1fc9:0135 hidraw" 表示启动时设备不在 SDP 模式' `
     '"no 1fc9:0135 hidraw" means it was not in SDP mode when the VM started.'
Note '完全没有输出则表示 VirtualBox 未能从 Windows 接管设备' `
     'No output at all means VirtualBox could not detach it from Windows.'
Note '详见 docs/troubleshooting.md' 'See docs/troubleshooting.md.'
Write-Host ''
exit 1
