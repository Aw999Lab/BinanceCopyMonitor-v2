; Migrate legacy Windows installs that used productName = "Binance" (<= v0.5.16)
; to "BCM Terminal" while strictly preserving %APPDATA%\com.bcm.terminal and
; %LOCALAPPDATA%\com.bcm.terminal user data, SQLite DB, and DPAPI secrets.
Var LegacyBinanceInstallDir
Var LegacyBinanceHklmDir
Var LegacyShortcutMatches
Var LegacyNormalizedInstDir
Var LegacyNormalizedDataDir
Var LegacyProtectedMatch
Var LegacyValidatedDir
Var LegacyCandDir
Var LegacyCandLen
Var LegacyNormLen
Var LegacyScanIdx
Var LegacyNextIdx
Var LegacyScanCh
Var LegacyScanTwo
Var LegacyScanThree
Var LegacyScanFour
Var LegacyRootClean
Var LegacyRootPrefix
Var LegacyRootLen
Var LegacyCandPrefix

!macro _NormalizeWinDirPath _inPath _outPath
  StrCpy ${_outPath} "${_inPath}"
  ${Do}
    StrLen $LegacyNormLen ${_outPath}
    ${If} $LegacyNormLen <= 3
      ${ExitDo}
    ${EndIf}
    StrCpy $LegacyScanCh ${_outPath} "" -1
    ${If} $LegacyScanCh != "\"
      ${ExitDo}
    ${EndIf}
    StrCpy ${_outPath} ${_outPath} -1
  ${Loop}
!macroend

!macro _CheckPathHasPrefix _cand _candLen _rootRaw _outMatched
  StrCpy ${_outMatched} ""
  ${If} "${_rootRaw}" != ""
    !insertmacro _NormalizeWinDirPath "${_rootRaw}" $LegacyRootClean
    StrLen $LegacyRootLen $LegacyRootClean
    ${If} $LegacyRootLen > 3
      StrCpy $LegacyRootPrefix "$LegacyRootClean\"
      StrLen $LegacyRootLen $LegacyRootPrefix
      ${If} ${_candLen} > $LegacyRootLen
        StrCpy $LegacyCandPrefix ${_cand} $LegacyRootLen
        ${If} $LegacyCandPrefix == $LegacyRootPrefix
          StrCpy ${_outMatched} ${_cand}
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro _ValidateLegacyInstallDir _rawDir _outValidDir
  !insertmacro _NormalizeWinDirPath "${_rawDir}" $LegacyCandDir
  StrCpy ${_outValidDir} ""
  StrLen $LegacyCandLen $LegacyCandDir

  ; Require an absolute drive path (e.g. %LOCALAPPDATA%\Binance) and reject UNC/relative paths
  ${If} $LegacyCandLen >= 4
    StrCpy $LegacyScanCh $LegacyCandDir 1 0
    StrCpy $LegacyScanTwo $LegacyCandDir 2 1
    ${If} $LegacyScanTwo == ":\"
    ${AndIf} $LegacyScanCh != ":"
    ${AndIf} $LegacyScanCh != "\"
    ${AndIf} $LegacyScanCh != "/"
    ${AndIf} $LegacyScanCh != "."
    ${AndIf} $LegacyScanCh != " "
      StrCpy $LegacyScanCh $LegacyCandDir "" -1
      ${If} $LegacyScanCh != " "
      ${AndIf} $LegacyScanCh != "."
        StrCpy $LegacyScanIdx 0
        ${Do}
          ${If} $LegacyScanIdx >= $LegacyCandLen
            ${ExitDo}
          ${EndIf}
          StrCpy $LegacyScanCh $LegacyCandDir 1 $LegacyScanIdx
          ${If} $LegacyScanCh == "/"
          ${OrIf} $LegacyScanCh == "*"
          ${OrIf} $LegacyScanCh == "?"
          ${OrIf} $LegacyScanCh == '"'
          ${OrIf} $LegacyScanCh == "<"
          ${OrIf} $LegacyScanCh == ">"
          ${OrIf} $LegacyScanCh == "|"
            StrCpy $LegacyCandDir ""
            ${ExitDo}
          ${EndIf}
          ${If} $LegacyScanCh == ":"
          ${AndIf} $LegacyScanIdx <> 1
            StrCpy $LegacyCandDir ""
            ${ExitDo}
          ${EndIf}
          ${If} $LegacyScanCh == "\"
            StrCpy $LegacyScanTwo $LegacyCandDir 2 $LegacyScanIdx
            ${If} $LegacyScanTwo == "\\"
              StrCpy $LegacyCandDir ""
              ${ExitDo}
            ${EndIf}
            StrCpy $LegacyScanThree $LegacyCandDir 3 $LegacyScanIdx
            ${If} $LegacyScanThree == "\.\"
              StrCpy $LegacyCandDir ""
              ${ExitDo}
            ${EndIf}
            StrCpy $LegacyScanFour $LegacyCandDir 4 $LegacyScanIdx
            ${If} $LegacyScanFour == "\..\"
              StrCpy $LegacyCandDir ""
              ${ExitDo}
            ${EndIf}
            IntOp $LegacyNextIdx $LegacyScanIdx + 2
            ${If} $LegacyScanTwo == "\."
            ${AndIf} $LegacyNextIdx = $LegacyCandLen
              StrCpy $LegacyCandDir ""
              ${ExitDo}
            ${EndIf}
            IntOp $LegacyNextIdx $LegacyScanIdx + 3
            ${If} $LegacyScanThree == "\.."
            ${AndIf} $LegacyNextIdx = $LegacyCandLen
              StrCpy $LegacyCandDir ""
              ${ExitDo}
            ${EndIf}
          ${EndIf}
          IntOp $LegacyScanIdx $LegacyScanIdx + 1
        ${Loop}

        ${If} $LegacyCandDir != ""
          !insertmacro _NormalizeWinDirPath "$INSTDIR" $LegacyNormalizedInstDir
          !insertmacro _NormalizeWinDirPath "$LOCALAPPDATA\com.bcm.terminal" $LegacyNormalizedDataDir
          ${If} $LegacyCandDir != $LegacyNormalizedInstDir
          ${AndIf} $LegacyCandDir != $LegacyNormalizedDataDir
            !insertmacro _CheckPathHasPrefix $LegacyCandDir $LegacyCandLen "$INSTDIR" $LegacyProtectedMatch
            ${If} $LegacyProtectedMatch == ""
              !insertmacro _CheckPathHasPrefix $LegacyCandDir $LegacyCandLen "$LOCALAPPDATA\com.bcm.terminal" $LegacyProtectedMatch
              ${If} $LegacyProtectedMatch == ""
                !insertmacro _CheckPathHasPrefix $LegacyCandDir $LegacyCandLen "$LOCALAPPDATA" ${_outValidDir}
                ${If} ${_outValidDir} == ""
                  !insertmacro _CheckPathHasPrefix $LegacyCandDir $LegacyCandLen "$PROGRAMFILES" ${_outValidDir}
                ${EndIf}
                ${If} ${_outValidDir} == ""
                  !insertmacro _CheckPathHasPrefix $LegacyCandDir $LegacyCandLen "$PROGRAMFILES64" ${_outValidDir}
                ${EndIf}
              ${EndIf}
            ${EndIf}
          ${EndIf}
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  StrCpy $LegacyBinanceInstallDir ""
  ReadRegStr $LegacyBinanceInstallDir SHCTX "Software\bcm\Binance" ""
  ${If} $LegacyBinanceInstallDir == ""
    ReadRegStr $LegacyBinanceInstallDir HKCU "Software\bcm\Binance" ""
  ${EndIf}
  ${If} $LegacyBinanceInstallDir == ""
    ReadRegStr $LegacyBinanceInstallDir HKLM "Software\bcm\Binance" ""
  ${EndIf}
  !insertmacro _ValidateLegacyInstallDir "$LegacyBinanceInstallDir" $LegacyBinanceInstallDir
  ${If} $LegacyBinanceInstallDir != ""
  ${AndIf} ${FileExists} "$LegacyBinanceInstallDir\${MAINBINARYNAME}.exe"
    !insertmacro CheckIfAppIsRunning "$LegacyBinanceInstallDir\${MAINBINARYNAME}.exe" "Binance"
  ${EndIf}
  ; Also check HKLM separately in case SHCTX/HKCU matched a stale path while HKLM holds a running legacy install
  StrCpy $LegacyBinanceHklmDir ""
  ReadRegStr $LegacyBinanceHklmDir HKLM "Software\bcm\Binance" ""
  !insertmacro _ValidateLegacyInstallDir "$LegacyBinanceHklmDir" $LegacyBinanceHklmDir
  ${If} $LegacyBinanceHklmDir != ""
  ${AndIf} $LegacyBinanceHklmDir != $LegacyBinanceInstallDir
  ${AndIf} ${FileExists} "$LegacyBinanceHklmDir\${MAINBINARYNAME}.exe"
    !insertmacro CheckIfAppIsRunning "$LegacyBinanceHklmDir\${MAINBINARYNAME}.exe" "Binance"
  ${EndIf}
!macroend

!macro _CleanLegacyBinanceDir _dir
  !insertmacro _ValidateLegacyInstallDir "${_dir}" $LegacyValidatedDir
  ${If} $LegacyValidatedDir != ""
    !insertmacro IsShortcutTarget "$DESKTOP\Binance.lnk" "$LegacyValidatedDir\${MAINBINARYNAME}.exe"
    Pop $LegacyShortcutMatches
    ${If} $LegacyShortcutMatches = 1
      !insertmacro UnpinShortcut "$DESKTOP\Binance.lnk"
      Delete "$DESKTOP\Binance.lnk"
      ${IfNot} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
        CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
        !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
      ${EndIf}
    ${EndIf}

    !insertmacro IsShortcutTarget "$SMPROGRAMS\Binance.lnk" "$LegacyValidatedDir\${MAINBINARYNAME}.exe"
    Pop $LegacyShortcutMatches
    ${If} $LegacyShortcutMatches = 1
      !insertmacro UnpinShortcut "$SMPROGRAMS\Binance.lnk"
      Delete "$SMPROGRAMS\Binance.lnk"
      ${IfNot} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
        CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
        !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
      ${EndIf}
    ${EndIf}

    Delete "$LegacyValidatedDir\${MAINBINARYNAME}.exe"
    Delete "$LegacyValidatedDir\uninstall.exe"
    RMDir "$LegacyValidatedDir"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} $LegacyBinanceInstallDir != ""
    !insertmacro _CleanLegacyBinanceDir "$LegacyBinanceInstallDir"
  ${EndIf}
  ${If} $LegacyBinanceHklmDir != ""
  ${AndIf} $LegacyBinanceHklmDir != $LegacyBinanceInstallDir
    !insertmacro _CleanLegacyBinanceDir "$LegacyBinanceHklmDir"
  ${EndIf}
  ${If} $LegacyBinanceInstallDir != ""
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Binance"
    DeleteRegKey HKCU "Software\bcm\Binance"
  ${EndIf}
  ${If} $LegacyBinanceHklmDir != ""
    DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\Binance"
    DeleteRegKey HKLM "Software\bcm\Binance"
  ${EndIf}
!macroend
