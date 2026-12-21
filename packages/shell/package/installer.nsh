; WinGet runs this installer with `--winget`, but its upgrades are not the
; only installs that follow: the app's own updates run it without the
; switch.  So the switch is kept in the registry, under the names the
; old Arroxy's installer used, which its WinGet installs already hold;
; every install then drops `installed-by-winget` beside the exe while it
; says so, since the app reads only that file (`@arroxy/os/installKind`)
; and an install starts from an emptied folder.
!define WINGET_KEY "Software\Arroxy"
!define WINGET_VALUE "InstallSource"

; Start at login: the Run value the app writes (`loginItem.ts`), named by
; its id.  Every uninstall takes it away, an update's too: old Arroxy's
; installer, which a user runs to go back to it, installs into this one's
; folder and runs this uninstaller as an update does, and the value would
; then start old Arroxy at every login.  An update keeps it beside
; WinGet's switch until its own install writes it back, since the app
; writes it again only once it starts.
!define LOGIN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define LOGIN_KEPT "StartAtLogin"

!macro customInstall
  Push $R0
  Push $R1
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "--winget" $R1
  ${ifNot} ${Errors}
    WriteRegStr HKCU "${WINGET_KEY}" "${WINGET_VALUE}" "winget"
  ${endIf}
  ClearErrors
  ReadRegStr $R0 HKCU "${WINGET_KEY}" "${WINGET_VALUE}"
  ${if} $R0 == "winget"
    FileOpen $R1 "$INSTDIR\installed-by-winget" w
    FileClose $R1
  ${endIf}
  ClearErrors
  ReadRegStr $R0 HKCU "${WINGET_KEY}" "${LOGIN_KEPT}"
  ${ifNot} ${Errors}
    WriteRegStr HKCU "${LOGIN_KEY}" "${APP_ID}" $R0
    DeleteRegValue HKCU "${WINGET_KEY}" "${LOGIN_KEPT}"
  ${endIf}
  ClearErrors
  ; The `arroxy` command, as the app's start puts it on the PATH
  ; (`command.ts`), so an agent finds it before the app ever opens.
  System::Call 'Kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", t "1")'
  nsExec::Exec `"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "$INSTDIR\resources\app\dist\install.js"`
  Pop $R0
  DetailPrint "Adding the arroxy command: $R0"
  System::Call 'Kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", n)'
  Pop $R1
  Pop $R0
!macroend

; The app's own `arroxy` command lives in the user's data
; folder, not the install folder, and its folder is on the user's PATH: an
; uninstall takes both away by running the app's own code (`command.ts`,
; `retireCommand`) on the app's binary as Node, so the folder and the PATH
; rule exist once.  It also forgets that WinGet installed the app, so a
; later install by hand isn't WinGet's; the marker goes with $INSTDIR.  An
; update runs the old uninstaller too, and keeps all of it.  Downloads and
; settings stay.
!macro customUnInstall
  ${if} ${isUpdated}
    ClearErrors
    ReadRegStr $0 HKCU "${LOGIN_KEY}" "${APP_ID}"
    ${ifNot} ${Errors}
      WriteRegStr HKCU "${WINGET_KEY}" "${LOGIN_KEPT}" $0
    ${endIf}
    ClearErrors
  ${else}
    System::Call 'Kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", t "1")'
    nsExec::Exec `"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "$INSTDIR\resources\app\dist\uninstall.js"`
    Pop $0
    DetailPrint "Removing the arroxy command: $0"
    System::Call 'Kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", n)'
    DeleteRegValue HKCU "${WINGET_KEY}" "${WINGET_VALUE}"
    DeleteRegValue HKCU "${WINGET_KEY}" "${LOGIN_KEPT}"
    DeleteRegKey /ifempty HKCU "${WINGET_KEY}"
  ${endIf}
  DeleteRegValue HKCU "${LOGIN_KEY}" "${APP_ID}"
!macroend
