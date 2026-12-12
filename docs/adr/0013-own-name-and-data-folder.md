---
status: accepted
---

# Its own name and data folder

New Arroxy keeps an internal app name and a data folder that differ from old Arroxy's `arroxy` by more than case, and never writes old Arroxy's data folder, while its installer keeps old Arroxy's app id so release 1 installs over it. Sharing old Arroxy's name made Electron, the updater and the uninstaller treat old Arroxy's profile folder, update cache and data as new Arroxy's, and keeping them apart lets a user go back to old Arroxy.
