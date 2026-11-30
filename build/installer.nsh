; customUnInstall is an electron-builder hook.
; Keep this value name in sync with app.setLoginItemSettings' name. Weendows writes
; HKCU\Software\Microsoft\Windows\CurrentVersion\Run\Weendows for autostart.
!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Weendows"
!macroend
