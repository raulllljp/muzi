; Muzi uninstaller extras.
; The downloaded engine and AI models (%LOCALAPPDATA%\Muzi, several GB) are offered
; for removal. Your songs, scores and recordings (%APPDATA%\Muzi) are never touched.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    IfFileExists "$LOCALAPPDATA\Muzi\*.*" 0 +3
      MessageBox MB_YESNO|MB_ICONQUESTION "Also remove Muzi's downloaded audio engine and AI models (several GB)?$\r$\n$\r$\nYour songs, scores and recordings are kept either way." /SD IDNO IDNO +2
        RMDir /r "$LOCALAPPDATA\Muzi"
  ${endIf}
!macroend
