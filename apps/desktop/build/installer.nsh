!include "nsDialogs.nsh"
!include "LogicLib.nsh"

!ifndef BUILD_UNINSTALLER
  Var ServerSetupDialog
  Var ChkSetupServer
  Var TxtAdminName
  Var TxtAdminEmail
  Var TxtAdminPass
  Var TxtAdminPassConfirm
  Var ChkPullModels

  Var DoSetupServer
  Var ResetExistingVal
  Var AdminNameVal
  Var AdminEmailVal
  Var AdminPassVal
  Var PullModelsVal
  Var ExistingStack
  Var SetupErrText
!endif

!macro preserveLegacyServer ROOT
  ReadRegStr $0 ${ROOT} "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $0 != ""
    ${If} ${FileExists} "$0\resources\server\.env"
    ${OrIf} ${FileExists} "$0\resources\server\secrets\master.key"
      nsExec::ExecToLog '"powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\preserve-server.ps1" -ServerDir "$0\resources\server" -MigrateOnly'
      Pop $1
      ${If} $1 != 0
        MessageBox MB_ICONSTOP|MB_OK "Could not preserve the previous server settings. Setup stopped before uninstalling. See %LOCALAPPDATA%\Quillion\server-setup.log." /SD IDOK
        Abort
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro customInit
  ; customInstall runs too late to rescue state from the previous uninstaller.
  InitPluginsDir
  File /oname=$PLUGINSDIR\preserve-server.ps1 "${PROJECT_DIR}\scripts\bootstrap-server.ps1"
  !insertmacro preserveLegacyServer HKCU
  !insertmacro preserveLegacyServer HKLM
!macroend

!macro customPageAfterChangeDir
  !ifndef BUILD_UNINSTALLER
    Page custom QuillionServerSetupPageCreate QuillionServerSetupPageLeave

    Function QuillionServerSetupPageCreate
      nsDialogs::Create 1018
      Pop $ServerSetupDialog
      ${If} $ServerSetupDialog == error
        Abort
      ${EndIf}

      !insertmacro MUI_HEADER_TEXT "Quillion Server & Admin Setup" "Configure the local Docker server and initial Administrator account."

      ${NSD_CreateCheckbox} 0 0 100% 12u "Set up Quillion Server on this PC (requires Docker Desktop running)"
      Pop $ChkSetupServer
      ${NSD_SetState} $ChkSetupServer ${BST_CHECKED}
      ${NSD_OnClick} $ChkSetupServer QuillionToggleServerFields

      ${NSD_CreateLabel} 0 18u 95u 10u "Admin Display Name:"
      Pop $0
      ${NSD_CreateText} 100u 16u 190u 13u "Workspace Admin"
      Pop $TxtAdminName

      ${NSD_CreateLabel} 0 36u 95u 10u "Admin Email:"
      Pop $0
      ${NSD_CreateText} 100u 34u 190u 13u "admin@quillion.lan"
      Pop $TxtAdminEmail

      ${NSD_CreateLabel} 0 54u 95u 10u "Admin Password:"
      Pop $0
      ${NSD_CreatePassword} 100u 52u 190u 13u ""
      Pop $TxtAdminPass

      ${NSD_CreateLabel} 0 72u 95u 10u "Confirm Password:"
      Pop $0
      ${NSD_CreatePassword} 100u 70u 190u 13u ""
      Pop $TxtAdminPassConfirm

      ${NSD_CreateLabel} 100u 85u 195u 10u "8-72 characters. Only one Admin account is permitted."
      Pop $0

      ${NSD_CreateCheckbox} 0 104u 100% 12u "Download recommended local AI models now (~2.5 GB)"
      Pop $ChkPullModels
      ${NSD_SetState} $ChkPullModels ${BST_UNCHECKED}

      ${NSD_CreateLabel} 0 122u 100% 22u "Note: Uncheck the first box if you are only installing the desktop app to connect to an existing Quillion server on your LAN."
      Pop $0

      nsDialogs::Show
    FunctionEnd

    Function QuillionToggleServerFields
      ${NSD_GetState} $ChkSetupServer $0
      ${If} $0 == ${BST_CHECKED}
        EnableWindow $TxtAdminName 1
        EnableWindow $TxtAdminEmail 1
        EnableWindow $TxtAdminPass 1
        EnableWindow $TxtAdminPassConfirm 1
        EnableWindow $ChkPullModels 1
      ${Else}
        EnableWindow $TxtAdminName 0
        EnableWindow $TxtAdminEmail 0
        EnableWindow $TxtAdminPass 0
        EnableWindow $TxtAdminPassConfirm 0
        EnableWindow $ChkPullModels 0
      ${EndIf}
    FunctionEnd

    Function QuillionServerSetupPageLeave
      StrCpy $ResetExistingVal "0"
      ReadEnvStr $3 LOCALAPPDATA
      ${If} $INSTDIR == "$3\Quillion"
      ${OrIf} $INSTDIR == "$3\Quillion\server-data"
        MessageBox MB_ICONEXCLAMATION|MB_OK "Choose a different installation folder. This folder is reserved for server data."
        Abort
      ${EndIf}
      ${NSD_GetState} $ChkSetupServer $DoSetupServer
      ${If} $DoSetupServer != ${BST_CHECKED}
        StrCpy $AdminNameVal ""
        StrCpy $AdminEmailVal ""
        StrCpy $AdminPassVal ""
        StrCpy $PullModelsVal "0"
        Return
      ${EndIf}

      nsExec::Exec '"cmd.exe" /C docker version >NUL 2>&1'
      Pop $4
      ${If} $4 != 0
        MessageBox MB_ICONEXCLAMATION|MB_OK "Docker Desktop does not appear to be running.$\r$\n$\r$\nPlease start Docker Desktop and click Next, or uncheck 'Set up Quillion Server on this PC'."
        Abort
      ${EndIf}

      ; Detect any existing Quillion Docker containers/database before installing (zero $ escaping issues)
      nsExec::Exec '"cmd.exe" /C docker volume inspect quillion_pgdata >NUL 2>&1'
      Pop $4
      ${If} $4 != 0
        nsExec::Exec '"cmd.exe" /C docker container inspect quillion-postgres >NUL 2>&1'
        Pop $4
      ${EndIf}
      StrCpy $ExistingStack $4
      ; A retained installation already has an admin. Do not reseed it.
      ReadEnvStr $3 LOCALAPPDATA
      ${If} $ExistingStack == 0
      ${AndIf} ${FileExists} "$3\Quillion\server-data\.env"
        MessageBox MB_ICONQUESTION|MB_YESNO "Reuse saved server settings and the existing database? Yes keeps the current Admin and data. No continues to fresh setup options." IDNO quillion_fresh
        StrCpy $AdminNameVal ""
        StrCpy $AdminEmailVal ""
        StrCpy $AdminPassVal ""
        StrCpy $PullModelsVal "0"
        Return
        quillion_fresh:
      ${EndIf}

      ${NSD_GetText} $TxtAdminName $AdminNameVal
      ${NSD_GetText} $TxtAdminEmail $AdminEmailVal
      ${NSD_GetText} $TxtAdminPass $AdminPassVal
      ${NSD_GetText} $TxtAdminPassConfirm $1
      ${NSD_GetState} $ChkPullModels $2
      ${If} $2 == ${BST_CHECKED}
        StrCpy $PullModelsVal "1"
      ${Else}
        StrCpy $PullModelsVal "0"
      ${EndIf}

      ${If} $AdminNameVal == ""
        MessageBox MB_ICONEXCLAMATION|MB_OK "Please enter an Admin Display Name."
        Abort
      ${EndIf}

      ${If} $AdminEmailVal == ""
        MessageBox MB_ICONEXCLAMATION|MB_OK "Please enter a valid Admin Email address."
        Abort
      ${EndIf}

      StrLen $3 $AdminPassVal
      ${If} $3 < 8
        MessageBox MB_ICONEXCLAMATION|MB_OK "Admin Password must be at least 8 characters long."
        Abort
      ${EndIf}

      ${If} $3 > 72
        MessageBox MB_ICONEXCLAMATION|MB_OK "Admin Password must be at most 72 characters long."
        Abort
      ${EndIf}

      ${If} $AdminPassVal S!= $1
        MessageBox MB_ICONEXCLAMATION|MB_OK "Admin Password and Confirm Password do not match."
        Abort
      ${EndIf}

      StrCpy $1 ""
      ${If} $ExistingStack == 0
        MessageBox MB_ICONQUESTION|MB_YESNO|MB_DEFBUTTON2 "An existing Quillion Docker server/database was detected on this PC.$\r$\n$\r$\nClick Yes to DELETE Quillion containers, volumes, documents, settings and keys and perform a fresh install.$\r$\nClick No to go back (uncheck 'Set up Quillion Server' if you want to keep the existing server)." IDYES quillion_reset_ok IDNO quillion_reset_cancel
        quillion_reset_ok:
          StrCpy $ResetExistingVal "1"
          Goto quillion_reset_done
        quillion_reset_cancel:
          Abort
        quillion_reset_done:
      ${EndIf}
    FunctionEnd
  !endif
!macroend

!macro customInstall
  ${If} $DoSetupServer == ${BST_CHECKED}
    DetailPrint "Setting up Quillion Docker server and Admin account..."
    StrCpy $5 $AdminNameVal
    StrCpy $6 $AdminEmailVal
    StrCpy $7 $AdminPassVal
    System::Call 'Kernel32::SetEnvironmentVariable(t "QUILLION_ADMIN_NAME", t r5)'
    System::Call 'Kernel32::SetEnvironmentVariable(t "QUILLION_ADMIN_EMAIL", t r6)'
    System::Call 'Kernel32::SetEnvironmentVariable(t "QUILLION_ADMIN_PASSWORD", t r7)'

    StrCpy $8 ""
    ${If} $PullModelsVal == "1"
      StrCpy $8 "$8 -PullModels"
    ${EndIf}
    ${If} $ResetExistingVal == "1"
      StrCpy $8 "$8 -ResetExisting"
    ${EndIf}

    nsExec::ExecToLog '"powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\server\bootstrap-server.ps1"$8'
    Pop $0

    ; Wipe credentials from process memory/environment immediately after bootstrap finishes
    System::Call 'Kernel32::SetEnvironmentVariable(t "QUILLION_ADMIN_NAME", i 0)'
    System::Call 'Kernel32::SetEnvironmentVariable(t "QUILLION_ADMIN_EMAIL", i 0)'
    System::Call 'Kernel32::SetEnvironmentVariable(t "QUILLION_ADMIN_PASSWORD", i 0)'
    StrCpy $AdminNameVal ""
    StrCpy $AdminEmailVal ""
    StrCpy $AdminPassVal ""
    StrCpy $5 ""
    StrCpy $6 ""
    StrCpy $7 ""

    ${If} $0 != 0
      StrCpy $SetupErrText ""
      ReadEnvStr $R8 LOCALAPPDATA
      ${If} ${FileExists} "$R8\Quillion\last-setup-error.txt"
        FileOpen $9 "$R8\Quillion\last-setup-error.txt" r
        FileRead $9 $SetupErrText
        FileClose $9
      ${EndIf}
      ${If} $SetupErrText != ""
        MessageBox MB_ICONEXCLAMATION|MB_OK "Quillion Desktop was installed, but server setup failed:$\r$\n$\r$\n$SetupErrText$\r$\n$\r$\nDetails: %LOCALAPPDATA%\Quillion\server-setup.log"
      ${Else}
        MessageBox MB_ICONEXCLAMATION|MB_OK "Quillion Desktop was installed, but server setup returned an error (code $0).$\r$\n$\r$\nCheck %LOCALAPPDATA%\Quillion\server-setup.log for details."
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    ${IfNot} ${Silent}
      ${If} ${FileExists} "$INSTDIR\resources\server\bootstrap-server.ps1"
        MessageBox MB_ICONQUESTION|MB_YESNO|MB_DEFBUTTON2 "Stop and remove the Quillion Docker server and ALL local server data, including users, documents, settings and keys?$\r$\n$\r$\nChoose No to keep your server data intact." IDYES quillion_remove_server IDNO quillion_keep_server
        quillion_remove_server:
          DetailPrint "Stopping and removing Quillion Docker containers and volumes..."
          nsExec::ExecToLog '"powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\server\bootstrap-server.ps1" -Uninstall'
          Pop $0
          ${If} $0 != 0
            StrCpy $1 ""
            ReadEnvStr $R8 LOCALAPPDATA
            ${If} ${FileExists} "$R8\Quillion\last-setup-error.txt"
              FileOpen $2 "$R8\Quillion\last-setup-error.txt" r
              FileRead $2 $1
              FileClose $2
            ${EndIf}
            ${If} $1 != ""
              MessageBox MB_ICONEXCLAMATION|MB_OK "Desktop app was removed, but Docker cleanup failed:$\r$\n$\r$\n$1$\r$\n$\r$\nDetails: %LOCALAPPDATA%\Quillion\server-setup.log"
            ${Else}
              MessageBox MB_ICONEXCLAMATION|MB_OK "Desktop app was removed, but Docker cleanup returned an error (code $0).$\r$\nMake sure Docker Desktop is running or see %LOCALAPPDATA%\Quillion\server-setup.log."
            ${EndIf}
          ${EndIf}
        quillion_keep_server:
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend
