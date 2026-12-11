; Migrate legacy Windows installs that used productName = "Binance" (<= v0.5.16)
; to "BCM Terminal" while strictly preserving %APPDATA%\com.bcm.terminal and
; %LOCALAPPDATA%\com.bcm.terminal user data, SQLite DB, and DPAPI secrets.
Var LegacyBinanceInstallDir
Var LegacyBinanceHklmDir
Var LegacyShortcutMatches

!macro NSIS_HOOK_PREINSTALL
  StrCpy $LegacyBinanceInstallDir ""
  ReadRegStr $LegacyBinanceInstallDir SHCTX "Software\bcm\Binance" ""
  ${If} $LegacyBinanceInstallDir == ""
    ReadRegStr $LegacyBinanceInstallDir HKCU "Software\bcm\Binance" ""
  ${EndIf}
  ${If} $LegacyBinanceInstallDir == ""
    ReadRegStr $LegacyBinanceInstallDir HKLM "Software\bcm\Binance" ""
  ${EndIf}
  ${If} $LegacyBinanceInstallDir != ""
  ${AndIf} $LegacyBinanceInstallDir != "$INSTDIR"
  ${AndIf} ${FileExists} "$LegacyBinanceInstallDir\${MAINBINARYNAME}.exe"
    !insertmacro CheckIfAppIsRunning "$LegacyBinanceInstallDir\${MAINBINARYNAME}.exe" "Binance"
  ${EndIf}
  ; Also check HKLM separately in case SHCTX/HKCU matched a stale path while HKLM holds a running legacy install
  StrCpy $LegacyBinanceHklmDir ""
  ReadRegStr $LegacyBinanceHklmDir HKLM "Software\bcm\Binance" ""
  ${If} $LegacyBinanceHklmDir != ""
  ${AndIf} $LegacyBinanceHklmDir != "$INSTDIR"
  ${AndIf} $LegacyBinanceHklmDir != $LegacyBinanceInstallDir
  ${AndIf} ${FileExists} "$LegacyBinanceHklmDir\${MAINBINARYNAME}.exe"
    !insertmacro CheckIfAppIsRunning "$LegacyBinanceHklmDir\${MAINBINARYNAME}.exe" "Binance"
  ${EndIf}
!macroend

!macro _CleanLegacyBinanceDir _dir
  !insertmacro IsShortcutTarget "$DESKTOP\Binance.lnk" "${_dir}\${MAINBINARYNAME}.exe"
  Pop $LegacyShortcutMatches
  ${If} $LegacyShortcutMatches = 1
    !insertmacro UnpinShortcut "$DESKTOP\Binance.lnk"
    Delete "$DESKTOP\Binance.lnk"
    ${IfNot} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
      CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
    ${EndIf}
  ${EndIf}

  !insertmacro IsShortcutTarget "$SMPROGRAMS\Binance.lnk" "${_dir}\${MAINBINARYNAME}.exe"
  Pop $LegacyShortcutMatches
  ${If} $LegacyShortcutMatches = 1
    !insertmacro UnpinShortcut "$SMPROGRAMS\Binance.lnk"
    Delete "$SMPROGRAMS\Binance.lnk"
    ${IfNot} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
      CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    ${EndIf}
  ${EndIf}

  Delete "${_dir}\${MAINBINARYNAME}.exe"
  Delete "${_dir}\uninstall.exe"
  RMDir "${_dir}"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} $LegacyBinanceInstallDir != ""
  ${AndIf} $LegacyBinanceInstallDir != "$INSTDIR"
    !insertmacro _CleanLegacyBinanceDir "$LegacyBinanceInstallDir"
  ${EndIf}
  ${If} $LegacyBinanceHklmDir != ""
  ${AndIf} $LegacyBinanceHklmDir != "$INSTDIR"
  ${AndIf} $LegacyBinanceHklmDir != $LegacyBinanceInstallDir
    !insertmacro _CleanLegacyBinanceDir "$LegacyBinanceHklmDir"
  ${EndIf}
  ${If} $LegacyBinanceInstallDir != ""
  ${AndIf} $LegacyBinanceInstallDir != "$INSTDIR"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Binance"
    DeleteRegKey HKCU "Software\bcm\Binance"
  ${EndIf}
  ${If} $LegacyBinanceHklmDir != ""
  ${AndIf} $LegacyBinanceHklmDir != "$INSTDIR"
    DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\Binance"
    DeleteRegKey HKLM "Software\bcm\Binance"
  ${EndIf}
!macroend
