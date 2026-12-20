; Closes any running DigoPLAY before installing/updating, so files are not locked.
!macro customCheckAppRunning
  nsExec::Exec 'taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}"'
  Sleep 1500
!macroend
