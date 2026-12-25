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

; What the installer and the uninstaller do about a running Arroxy, before
; they touch a file: an update or a silent run ends it, any other asks first.
; electron-builder calls this in place of its own check (app-builder-lib
; 26.18.0, `allowOnlyOneInstallerInstance.nsh`).  Why not that one, which asks
; PowerShell:
; - Where PowerShell can't use its saved list of modules, it reads them all
;   for each question.  An update asks six, which took over a minute and a
;   half on a PC with some 150 added modules.
; - In a folder whose name holds an apostrophe, as one of a user named O'Brien
;   does, it finds no process.
; - It doesn't count a process that runs alone, as an agent's `arroxy mcp`
;   does once the app has quit.
!macro customCheckAppRunning
  ; $R5: whether to end what is found; $R6: the looks, half a second apart,
  ; that found something, before $R5 is set or since; $R7: how many processes
  ; the last look found.
  StrCpy $R5 0
  StrCpy $R6 0
  ${do}
    !insertmacro countRunningFromFolder $R5 $R7
    ${if} $R7 = 0
      ${exitDo}
    ${endIf}
    IntOp $R6 $R6 + 1
    ${if} $R5 = 0
      ${if} ${isUpdated}
        ; The app that started this update still ends by itself, saving what
        ; its pages keep.
        ${if} $R6 <= 10
          Sleep 500
          ${continue}
        ${endIf}
      ${else}
        MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK +2
        Quit
      ${endIf}
      DetailPrint "$(appClosing)"
      StrCpy $R5 1
      StrCpy $R6 0
      ${continue}
    ${endIf}
    ${if} $R6 > 20
      ; Told to end, one is still there ten seconds on.
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY +2
      Quit
      StrCpy $R6 0
    ${endIf}
    Sleep 500
  ${loop}
!macroend

; Sets COUNT to how many processes run a program from inside $INSTDIR, and
; ends each where END is 1.  Not counted:
; - this process;
; - the uninstaller, which starts a copy of itself elsewhere and ends, its
;   exit code read by whoever ran it;
; - one this user may not end, such as an administrator's or another user's:
;   the install goes on beside it, and where it holds a file, the uninstaller
;   puts everything back and says so;
; - one Windows knows by another path than $INSTDIR's, as through a junction.
!macro countRunningFromFolder END COUNT
  StrCpy ${COUNT} 0
  StrLen $R0 "$INSTDIR\"
  System::Call 'kernel32::GetCurrentProcessId() i .R1'
  ; Room for 16,384 PIDs of 4 bytes; $R3 becomes the bytes filled.
  System::Alloc 65536
  Pop $R2
  System::Call 'kernel32::K32EnumProcesses(p R2, i 65536, *i .R3)'
  ${while} $R3 >= 4
    IntOp $R3 $R3 - 4
    IntPtrOp $R4 $R2 + $R3
    System::Call '*$R4(i .R4)'
    ${if} $R4 <> $R1
      ; PROCESS_QUERY_LIMITED_INFORMATION and PROCESS_TERMINATE.  The handle
      ; stays open until the end, so the PID can't pass to another process.
      System::Call 'kernel32::OpenProcess(i 0x1001, i 0, i R4) p .R8'
      ${if} $R8 P<> 0
        StrCpy $R9 ""
        System::Call 'kernel32::QueryFullProcessImageNameW(p R8, i 0, w .R9, *i ${NSIS_MAX_STRLEN})'
        ${if} $R9 != "$INSTDIR\${UNINSTALL_FILENAME}"
          StrCpy $R9 $R9 $R0
          ${if} $R9 == "$INSTDIR\"
            IntOp ${COUNT} ${COUNT} + 1
            ${if} ${END} = 1
              System::Call 'kernel32::TerminateProcess(p R8, i 1)'
            ${endIf}
          ${endIf}
        ${endIf}
        System::Call 'kernel32::CloseHandle(p R8)'
      ${endIf}
    ${endIf}
  ${endWhile}
  System::Free $R2
!macroend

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
