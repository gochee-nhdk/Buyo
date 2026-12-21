!macro NSIS_HOOK_POSTINSTALL
  ; Always create or refresh the Buyo Desktop shortcut (including on update/reinstall)
  CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Remove the Buyo Desktop shortcut cleanly on uninstall
  Delete "$DESKTOP\${PRODUCTNAME}.lnk"
!macroend
