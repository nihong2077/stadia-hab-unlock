@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
rem Hand a Stadia controller in SDP mode to a tiny Linux VM that writes the
rem 2047-byte payload and powers itself off. No Python needed.
rem
rem   unlock.bat          unlock for real
rem   unlock.bat /dry     boot the VM without passing the device through

set "VM=stadia-hab-unlock"
set "DRY=0"
if /i "%~1"=="/dry" set "DRY=1"
if /i "%~1"=="--dry-run" set "DRY=1"

if not defined VBOXMANAGE set "VBOXMANAGE=%ProgramFiles%\Oracle\VirtualBox\VBoxManage.exe"
if not exist "%VBOXMANAGE%" (
  echo [x] VBoxManage not found. Install VirtualBox first, or set VBOXMANAGE.
  pause
  exit /b 1
)

rem unlock.iso lives in ..\dist\ or next to this script.
set "ISO="
for %%p in ("%~dp0..\dist\unlock.iso" "%~dp0unlock.iso") do (
  if not defined ISO if exist %%p set "ISO=%%~fp"
)
if not defined ISO (
  echo [x] unlock.iso not found. Build it with: python build\build_iso.py
  pause
  exit /b 1
)

set "LOG=%TEMP%\stadia-unlock.log"
set "USB=%TEMP%\stadia-usbhost.txt"
if exist "%LOG%" del /q "%LOG%"

echo [*] VirtualBox: %VBOXMANAGE%
echo [*] image:      %ISO%

if "%DRY%"=="1" goto run

"%VBOXMANAGE%" list usbhost > "%USB%" 2>nul

rem A controller whose fuse is already blown shows up as FR Blank; nothing to do.
findstr /i "FR Blank" "%USB%" >nul
if not errorlevel 1 (
  echo [ok] this controller is already unlocked ^(FR Blank^), nothing to do.
  pause
  exit /b 0
)

rem SDP mode = VID 1FC9 PID 0135, product "SP Blank RT Family".
set "SDP=0"
findstr /i /c:"0x1fc9" "%USB%" >nul && findstr /i /c:"0x0135" "%USB%" >nul && set "SDP=1"
if "%SDP%"=="0" (
  echo [x] no 1fc9:0135 device.
  echo     Hold the Options button ^(three dots on the left^) while plugging in the
  echo     USB cable, until Windows lists "SP Blank RT Family".
  pause
  exit /b 1
)

:run
echo [*] creating the VM...
"%VBOXMANAGE%" controlvm "%VM%" poweroff >nul 2>&1
"%VBOXMANAGE%" unregistervm "%VM%" --delete >nul 2>&1
"%VBOXMANAGE%" createvm --name "%VM%" --ostype Linux26_64 --register >nul || goto fail
"%VBOXMANAGE%" modifyvm "%VM%" --memory 256 --cpus 1 --nic1 none --audio-driver none --usb on --boot1 dvd --boot2 none --boot3 none --boot4 none >nul || goto fail
rem USB 2.0 needs the Extension Pack; the controller is full-speed, so 1.1 is fine.
"%VBOXMANAGE%" modifyvm "%VM%" --usbehci on >nul 2>&1
"%VBOXMANAGE%" modifyvm "%VM%" --uart1 0x3F8 4 --uartmode1 file "%LOG%" >nul || goto fail
"%VBOXMANAGE%" storagectl "%VM%" --name IDE --add ide --controller PIIX4 >nul || goto fail
"%VBOXMANAGE%" storageattach "%VM%" --storagectl IDE --port 1 --device 0 --type dvddrive --medium "%ISO%" >nul || goto fail
if "%DRY%"=="0" "%VBOXMANAGE%" usbfilter add 0 --target "%VM%" --name "NXP SDP" --vendorid 1FC9 --productid 0135 >nul || goto fail

echo [*] booting; the VM writes the payload and powers off by itself...
"%VBOXMANAGE%" startvm "%VM%" --type headless >nul || goto fail

set /a WAIT=0
:wait
"%SystemRoot%\System32\timeout.exe" /t 2 /nobreak >nul
set /a WAIT+=2
if "%DRY%"=="1" (
  if exist "%LOG%" findstr /i "\[unlock\] start" "%LOG%" >nul && goto done
)
"%VBOXMANAGE%" list runningvms | findstr /i "%VM%" >nul
if errorlevel 1 goto done
if !WAIT! GEQ 180 (
  echo [x] still running after 180s, forcing it off
  goto cleanup
)
goto wait

:done
echo.
echo [*] VM finished. Inside the VM:
echo ---------------------------------------------
if exist "%LOG%" findstr /i "unlock" "%LOG%"
echo ---------------------------------------------

if "%DRY%"=="1" (
  findstr /i "start" "%LOG%" >nul && (
    echo [ok] dry run: the image booted and started the unlock script.
  ) || (
    echo [x] the VM booted but never reached the unlock script.
  )
  goto cleanup
)

"%VBOXMANAGE%" list usbhost | findstr /i "FR Blank" >nul
if not errorlevel 1 (
  echo [ok] unlocked: the controller now reports "FR Blank RT Family".
) else (
  echo [x] still not FR Blank. See the log above:
  echo     "written to" present  = payload went in but the fuse did not blow, run again
  echo     "written to" absent   = the VM never got the device
  echo     "timeout, no ... hidraw" = the controller was not in SDP mode
)

:cleanup
"%VBOXMANAGE%" controlvm "%VM%" poweroff >nul 2>&1
"%VBOXMANAGE%" unregistervm "%VM%" --delete >nul 2>&1
pause
exit /b 0

:fail
echo [x] VBoxManage failed, see the message above.
"%VBOXMANAGE%" controlvm "%VM%" poweroff >nul 2>&1
"%VBOXMANAGE%" unregistervm "%VM%" --delete >nul 2>&1
pause
exit /b 1
