# Copies the installed app's folder beside it, for the gate's Windows machines, and prints the
# copy's program: the installer of an update ends every program that runs from the folder it
# installs into, so the journey that takes the update runs on the copy's binary.
# Arguments: <installed app's program> <folder to make>.
$ErrorActionPreference = 'Stop'
$app = Get-Item -LiteralPath $args[0]
Copy-Item -LiteralPath $app.DirectoryName -Destination $args[1] -Recurse
Join-Path (Resolve-Path -LiteralPath $args[1]).ProviderPath $app.Name
