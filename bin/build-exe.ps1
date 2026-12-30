$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$src = Join-Path $PSScriptRoot "launcher.cs"
$ico = Join-Path $PSScriptRoot "zian-ideas.ico"
$out = Join-Path $root "ZIAN-Ideas.exe"

if (-not (Test-Path $csc)) { throw "未找到 .NET Framework C# 编译器: $csc" }
if (-not (Test-Path $src)) { throw "未找到启动器源码: $src" }

$args = @(
    "/nologo",
    "/optimize+",
    "/target:winexe",
    "/out:$out",
    "/r:System.Windows.Forms.dll",
    "/r:System.Net.dll"
)
if (Test-Path $ico) {
    $args += "/win32icon:$ico"
}
$args += $src

& $csc @args
if ($LASTEXITCODE -ne 0) { throw "编译失败，退出码 $LASTEXITCODE" }

$info = Get-Item $out
Write-Output "Built $($info.FullName) ($($info.Length) bytes)"
