param([Parameter(Mandatory, Position = 0)][string]$Script)

$ErrorActionPreference = 'Stop'
Get-ChildItem /opt/honua/lib -Filter 'Honua.Sdk*.dll' | ForEach-Object {
    [void][Reflection.Assembly]::LoadFrom($_.FullName)
}
& (Resolve-Path -LiteralPath $Script) @args
