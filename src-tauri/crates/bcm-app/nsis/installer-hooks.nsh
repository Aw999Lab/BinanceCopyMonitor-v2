; Migrate legacy Windows installs that used productName = "Binance" (<= v0.5.16)
; to "BCM Terminal" while strictly preserving %APPDATA%\com.bcm.terminal and
; %LOCALAPPDATA%\com.bcm.terminal user data, SQLite DB, and DPAPI secrets.
Var LegacyBinanceInstallDir
Var LegacyShortcutMatches

!macro NSIS_HOOK_PREINSTALL
  StrCpy $LegacyBinanceInstallDir ""
  ReadRegStr $LegacyBinanceInstallDir SHCTX "Software\bcm\Binance" ""
  ${If} $LegacyBinanceInstallDir != ""
  ${AndIf} $LegacyBinanceInstallDir != "$INSTDIR"
  ${AndIf} ${FileExists} "$LegacyBinanceInstallDir\${MAINBINARYNAME}.exe"
    !insertmacro CheckIfAppIsRunning "$LegacyBinanceInstallDir\${MAINBINARYNAME}.exe" "Binance"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} $LegacyBinanceInstallDir != ""
  ${AndIf} $LegacyBinanceInstallDir != "$INSTDIR"
    !insertmacro IsShortcutTarget "$DESKTOP\Binance.lnk" "$LegacyBinanceInstallDir\${MAINBINARYNAME}.exe"
    Pop $LegacyShortcutMatches
    ${If} $LegacyShortcutMatches = 1
      !insertmacro UnpinShortcut "$DESKTOP\Binance.lnk"
      Delete "$DESKTOP\Binance.lnk"
      ${IfNot} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
        CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
        !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
      ${EndIf}
    ${EndIf}

    !insertmacro IsShortcutTarget "$SMPROGRAMS\Binance.lnk" "$LegacyBinanceInstallDir\${MAINBINARYNAME}.exe"
    Pop $LegacyShortcutMatches
    ${If} $LegacyShortcutMatches = 1
      !insertmacro UnpinShortcut "$SMPROGRAMS\Binance.lnk"
      Delete "$SMPROGRAMS\Binance.lnk"
      ${IfNot} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
        CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
        !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
      ${EndIf}
    ${EndIf}

    Delete "$LegacyBinanceInstallDir\${MAINBINARYNAME}.exe"
    Delete "$LegacyBinanceInstallDir\uninstall.exe"
    RMDir "$LegacyBinanceInstallDir"

    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Binance"
    DeleteRegKey HKCU "Software\bcm\Binance"
    DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\Binance"
    DeleteRegKey HKLM "Software\bcm\Binance"
  ${EndIf}
!macroend
