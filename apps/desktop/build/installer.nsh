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
  Var AdminNameVal
  Var AdminEmailVal
  Var AdminPassVal
  Var PullModelsVal
!endif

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

      ${NSD_CreateLabel} 100u 85u 195u 10u "Minimum 8 characters. Only one Admin account is permitted."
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
      ${NSD_GetState} $ChkSetupServer $DoSetupServer
      ${If} $DoSetupServer != ${BST_CHECKED}
        StrCpy $AdminNameVal ""
        StrCpy $AdminEmailVal ""
        StrCpy $AdminPassVal ""
        StrCpy $PullModelsVal "0"
        Return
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

      ${If} $AdminPassVal != $1
        MessageBox MB_ICONEXCLAMATION|MB_OK "Admin Password and Confirm Password do not match."
        Abort
      ${EndIf}

      nsExec::Exec '"cmd.exe" /C docker version >NUL 2>&1'
      Pop $4
      ${If} $4 != 0
        MessageBox MB_ICONEXCLAMATION|MB_OK "Docker Desktop does not appear to be running.$\r$\n$\r$\nPlease start Docker Desktop and click Next, or uncheck 'Set up Quillion Server on this PC'."
        Abort
      ${EndIf}
    FunctionEnd
  !endif
!macroend

!macro customInstall
  ${If} $DoSetupServer == ${BST_CHECKED}
    DetailPrint "Setting up Quillion Docker server and Admin account..."
    System::Call 'Kernel32::SetEnvironmentVariable(t "QUILLION_ADMIN_NAME", t "$AdminNameVal")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "QUILLION_ADMIN_EMAIL", t "$AdminEmailVal")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "QUILLION_ADMIN_PASSWORD", t "$AdminPassVal")'

    ${If} $PullModelsVal == "1"
      nsExec::ExecToLog '"powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\server\bootstrap-server.ps1" -PullModels'
    ${Else}
      nsExec::ExecToLog '"powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\server\bootstrap-server.ps1"'
    ${EndIf}
    Pop $0

    ; Wipe password from process memory/environment immediately after bootstrap finishes
    System::Call 'Kernel32::SetEnvironmentVariable(t "QUILLION_ADMIN_NAME", i 0)'
    System::Call 'Kernel32::SetEnvironmentVariable(t "QUILLION_ADMIN_EMAIL", i 0)'
    System::Call 'Kernel32::SetEnvironmentVariable(t "QUILLION_ADMIN_PASSWORD", i 0)'
    StrCpy $AdminPassVal ""

    ${If} $0 != 0
      MessageBox MB_ICONEXCLAMATION|MB_OK "Quillion Desktop was installed, but server setup returned an error (code $0).$\r$\n$\r$\nCheck %LOCALAPPDATA%\Quillion\server-setup.log for details."
    ${EndIf}
  ${EndIf}
!macroend
