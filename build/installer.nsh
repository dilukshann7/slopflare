; What the app itself writes into the registry once it starts with Windows or shows notifications.
; The key is ACTIVATOR in src/main/background.ts.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_ID}"
    DeleteRegKey HKCU "Software\Classes\CLSID\{40F75341-9AFE-4298-BDBC-D325513F1AA1}"
    ; Installed for all users, the shortcut is in the common Start menu. Electron adds another one for the user with the first notification.
    ${if} $installMode == "all"
      SetShellVarContext current
      Delete "$SMPROGRAMS\${PRODUCT_FILENAME}.lnk"
      SetShellVarContext all
    ${endIf}
  ${endIf}
!macroend
