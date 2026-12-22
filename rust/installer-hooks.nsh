; Moves people from the Electron version (up to v1.0.11) to this one.

!define OLD_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\4d28c716-e626-5d8e-a785-3b52f5cef490"

; Removes the old program before the new shortcuts are made (they share the same
; name). The person's list and settings are kept: DigoPLAY imports them.
!macro NSIS_HOOK_PREINSTALL
  Push $R1
  Push $R2
  ReadRegStr $R1 HKCU "${OLD_KEY}" "UninstallString"
  ${If} $R1 != ""
    ; "C:\...\Uninstall DigoPLAY.exe" /currentuser -> path between the quotes
    StrCpy $R1 $R1 "" 1
    ${StrLoc} $R2 $R1 '"' ">"
    StrCpy $R1 $R1 $R2
    ${If} ${FileExists} "$R1"
      ${GetParent} "$R1" $R2
      InitPluginsDir
      ; Runs from a copy so that it can delete itself and we can wait for it
      CopyFiles /SILENT "$R1" "$PLUGINSDIR\digoplay-antigo.exe"
      ExecWait '"$PLUGINSDIR\digoplay-antigo.exe" /S /KEEP_APP_DATA /currentuser _?=$R2'
    ${EndIf}
  ${EndIf}
  Pop $R2
  Pop $R1
  SetOutPath $INSTDIR
!macroend

; The old version's updater asks to open the app with --force-run
!macro NSIS_HOOK_POSTINSTALL
  Push $R1
  Push $R2
  ${GetParameters} $R1
  ClearErrors
  ${GetOptions} $R1 "--force-run" $R2
  ${IfNot} ${Errors}
    nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" ""
  ${EndIf}
  ClearErrors
  Pop $R2
  Pop $R1
!macroend
