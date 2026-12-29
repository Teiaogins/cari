!macro NSIS_HOOK_POSTINSTALL
  ; Windows caches shortcut icons. Refresh them so an update shows the new logo.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
!macroend
