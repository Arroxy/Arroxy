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

; What the app opens, which it registers once the person asks for it
; (`opener.ts`, REGISTERED): an uninstall takes it away, so no app that is
; gone stands in Windows' Default apps.  An update keeps it, and so does old
; Arroxy's installer, which runs this as an update does: what was chosen then
; opens old Arroxy, which does nothing with it, until an uninstall.
!macro forgetWhatItOpens
  ; The kind itself goes only where the app registered, and while it holds
  ; nothing but its name, as the app made it: another app that opens magnet
  ; links keeps what it has in there.
  ReadRegStr $0 HKCU "Software\Classes\Arroxy.Magnet" ""
  ${if} $0 != ""
    EnumRegKey $0 HKCU "Software\Classes\magnet" 0
    ${if} $0 == ""
      EnumRegValue $0 HKCU "Software\Classes\magnet" 1
      ${if} $0 == ""
        ReadRegStr $0 HKCU "Software\Classes\magnet" ""
        ${if} $0 == ""
          DeleteRegKey HKCU "Software\Classes\magnet"
        ${endIf}
      ${endIf}
    ${endIf}
  ${endIf}
  DeleteRegValue HKCU "Software\RegisteredApplications" "Arroxy"
  DeleteRegKey HKCU "Software\Arroxy\Capabilities"
  DeleteRegKey HKCU "Software\Classes\Arroxy.Magnet"
  DeleteRegKey HKCU "Software\Classes\Arroxy.Torrent"
  ClearErrors
!macroend

; Ends the install, touching nothing, where a drive lacks the room for it,
; and says how much it needs.  Without this the old Arroxy is removed first,
; and the copy that then fails is taken for a running Arroxy
; (app-builder-lib 26.18.0, `extractAppPackage.nsh`: `appCannotBeClosed`).
; - The temporary folder's drive takes the packed app and the unpacked one,
;   and, where it is the user's own drive as it mostly is, the copy of the
;   installer kept for the next update (`APP_INSTALLER_STORE_FILE`).
; - The install folder's takes the app.  The room the one it replaces takes
;   isn't counted on: an update used 240 MB more than the sum with it, probably
;   since Windows frees a program that has just run a little late.
; The words are Windows' and NSIS's own, so they come in the user's language.
; An update the app started has closed it, so that one opens again, and the
; words show though the update is silent (`preInit` closes them for the next
; try); any other silent install, such as WinGet's, only ends with Windows'
; code for a full disk.
!define ERROR_DISK_FULL 112
!macro endWithoutRoom
  ; $R0: the MB the temporary folder's drive needs; $R1: the install
  ; folder's; $R2 and $R3: those drives; $R8: what to say, empty with room.
  ; ($R9 is what `isUpdated` and `isForceRun` write to.)
  StrCpy $R8 ""
  ; The 16 are for what a drive adds by rounding each file up.
  IntOp $R1 ${ESTIMATED_SIZE} / 1024
  IntOp $R1 $R1 + 16
  FileOpen $R4 "$EXEPATH" r
  FileSeek $R4 0 END $R0
  FileClose $R4
  IntOp $R0 $R0 / 524288
  IntOp $R0 $R0 + $R1
  System::Call 'kernel32::GetVolumePathNameW(w "$TEMP", w .R2, i ${NSIS_MAX_STRLEN})'
  System::Call 'kernel32::GetVolumePathNameW(w "$INSTDIR", w .R3, i ${NSIS_MAX_STRLEN})'
  ${if} $R2 == $R3
    IntOp $R0 $R0 + $R1
    StrCpy $R1 0
  ${endIf}
  !insertmacro sayRoomMissing $R2 $R0
  !insertmacro sayRoomMissing $R3 $R1
  ClearErrors
  ${if} $R8 != ""
    System::Call 'kernel32::FormatMessageW(i 0x12FF, p 0, i ${ERROR_DISK_FULL}, i 0, w .R4, i ${NSIS_MAX_STRLEN}, p 0)'
    SetErrorLevel ${ERROR_DISK_FULL}
    ${if} ${isForceRun}
      ${if} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        ${StdUtils.ExecShellAsUser} $R5 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "open" ""
      ${endIf}
      MessageBox MB_OK|MB_ICONEXCLAMATION|MB_TOPMOST|MB_SETFOREGROUND "$R4$R8"
    ${else}
      MessageBox MB_OK|MB_ICONEXCLAMATION "$R4$R8" /SD IDOK
    ${endIf}
    Quit
  ${endIf}
!macroend

; Adds to $R8 what DRIVE needs and has, where it has less than NEED MB.  One
; that doesn't say what it has is taken to have enough.
!macro sayRoomMissing DRIVE NEED
  System::Call 'kernel32::GetDiskFreeSpaceExW(w "${DRIVE}", *l .R4, p 0, p 0) i .R5'
  ${if} $R5 <> 0
    System::Int64Op $R4 / 1048576
    Pop $R4
    ${if} $R4 < ${NEED}
      StrCpy $R8 "$R8$\n$\n${DRIVE}$\n$(^SpaceRequired)${NEED}$(^Mega)$(^Byte)$\n$(^SpaceAvailable)$R4$(^Mega)$(^Byte)"
    ${endIf}
  ${endIf}
!macroend

; Runs first of all.  An installer whose message about room is still open keeps
; any other from starting (app-builder-lib 26.18.0,
; `allowOnlyOneInstallerInstance.nsh`), and an update the person starts again
; then ends at once, with its app closed for it: this closes that message and
; waits for its installer to end, ten seconds at most.
!ifndef BUILD_UNINSTALLER
  !macro preInit
    ${if} ${isForceRun}
      StrCpy $R0 40
      ${doWhile} $R0 > 0
        ; SYNCHRONIZE.
        System::Call 'kernel32::OpenMutexW(i 0x100000, i 0, w "${APP_GUID}") p .R1'
        ${if} $R1 P= 0
          ${exitDo}
        ${endIf}
        System::Call 'kernel32::CloseHandle(p R1)'
        FindWindow $R1 "#32770" "$(^SetupCaption)"
        ; A message's text, which the installer's own window doesn't have.
        GetDlgItem $R2 $R1 65535
        ${if} $R2 P<> 0
          SendMessage $R1 ${WM_CLOSE} 0 0 /TIMEOUT=2000
        ${endIf}
        IntOp $R0 $R0 - 1
        Sleep 250
      ${loop}
    ${endIf}
  !macroend
!endif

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
  ${if} ${isUpdated}
    ; The app that started this update still ends by itself, saving what its
    ; pages keep.
    ${do}
      !insertmacro countRunningFromFolder $R5 $R7
      ${if} $R7 = 0
      ${orIf} $R6 = 10
        ${exitDo}
      ${endIf}
      IntOp $R6 $R6 + 1
      Sleep 500
    ${loop}
    StrCpy $R6 0
  ${endIf}
  ; Before anything is asked or ended, but once the app an update started from
  ; had time to end, so that it can be opened again.
  !ifndef BUILD_UNINSTALLER
    !insertmacro endWithoutRoom
    StrCpy $R5 0
    StrCpy $R6 0
  !endif
  ${do}
    !insertmacro countRunningFromFolder $R5 $R7
    ${if} $R7 = 0
      ${exitDo}
    ${endIf}
    IntOp $R6 $R6 + 1
    ${if} $R5 = 0
      ${ifNot} ${isUpdated}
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
    !insertmacro forgetWhatItOpens
    DeleteRegKey /ifempty HKCU "${WINGET_KEY}"
  ${endIf}
  DeleteRegValue HKCU "${LOGIN_KEY}" "${APP_ID}"
!macroend
