$ErrorActionPreference = 'Stop'
$target = (Get-Item -LiteralPath $env:ZIAN_OPEN_FOLDER).FullName
$shell = New-Object -ComObject Shell.Application
function Find-FolderWindow {
    foreach ($window in $shell.Windows()) {
        try {
            if ($window.Document.Folder.Self.Path -eq $target) {
                if ($window.Visible) { return $window }
                $hidden = $window
            }
        } catch { continue }
    }
    return $hidden
}
$window = Find-FolderWindow
if (!$window) {
    $shell.Open($target)
    for ($i = 0; $i -lt 40 -and !$window; $i++) {
        Start-Sleep -Milliseconds 100
        $window = Find-FolderWindow
    }
}
if (!$window) { throw 'Explorer window not found' }
if (!$window.Visible) { $window.Visible = $true }
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class FolderWindow {
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, IntPtr pid);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hwnd);
    public static void Activate(IntPtr hwnd) {
        uint current = GetCurrentThreadId();
        uint active = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero);
        if (active == 0 || !AttachThreadInput(current, active, true)) return;
        try { BringWindowToTop(hwnd); SetForegroundWindow(hwnd); }
        finally { AttachThreadInput(current, active, false); }
    }
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int cmd);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
"@
$handle = [IntPtr]([long]$window.HWND)
if ([FolderWindow]::IsIconic($handle)) {
    [void][FolderWindow]::ShowWindowAsync($handle, 9)
    Start-Sleep -Milliseconds 100
}
if ([FolderWindow]::GetForegroundWindow() -ne $handle) {
    [void][FolderWindow]::SetForegroundWindow($handle)
    Start-Sleep -Milliseconds 80
}
if ([FolderWindow]::GetForegroundWindow() -ne $handle) {
    [FolderWindow]::Activate($handle)
    Start-Sleep -Milliseconds 120
}
if ([FolderWindow]::GetForegroundWindow() -ne $handle) {
    Add-Type -AssemblyName UIAutomationClient
    try { [Windows.Automation.AutomationElement]::FromHandle($handle).SetFocus() } catch {}
}
[FolderWindow]::GetForegroundWindow() -eq $handle
