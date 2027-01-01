$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$entry = Join-Path $PSScriptRoot '../src/nutstore.js'
$node = Join-Path $env:USERPROFILE '.local/node/node.exe'
if (!(Test-Path $node)) { $node = 'node.exe' }
$cache = Join-Path $PSScriptRoot '../data/nutstore-credential.xml'
$title = 'ZIAN Ideas · 坚果云同步'
try {
    $answer = [Windows.Forms.MessageBox]::Show("将项目简介、版本记录、GitHub 链接、待办（含已完成）、README 和全部标签的笔记正文同步到个人坚果云。接收手机待办修改、正文、重命名和换标签。云端使用明文 JSON 文件。请确认同步范围。","$title",'OKCancel','Information')
    if ($answer -ne 'OK') { return }
    if ((Test-Path $cache) -and !([Windows.Forms.Control]::ModifierKeys -band [Windows.Forms.Keys]::Shift)) {
        $credential = Import-Clixml $cache
    } else {
        $credential = Get-Credential -Message '输入坚果云账号与第三方应用密码'
        $newCredential = $true
        if (!$credential) { return }
    }
    $env:ZIAN_NUTSTORE_ACCOUNT = $credential.UserName
    $env:ZIAN_NUTSTORE_PASSWORD = $credential.GetNetworkCredential().Password
    $result = & $node --disable-warning=ExperimentalWarning $entry init 2>&1
    if ($LASTEXITCODE) { throw ($result -join [Environment]::NewLine) }
    $summary = $result | ConvertFrom-Json
    if ($newCredential -and [Windows.Forms.MessageBox]::Show('使用当前 Windows 账户加密保存应用密码，方便下次同步？',$title,'YesNo') -eq 'Yes') {
        $credential | Export-Clixml $cache
    }
    $message = "已同步 $($summary.projects) 个项目、$($summary.notes) 篇笔记。收到手机修改 $($summary.applied) 篇笔记、$($summary.plans) 项待办。"
    if ($summary.conflicts.Count) { $message += [Environment]::NewLine + '已保留冲突副本：' + ($summary.conflicts -join '、') }
    if ($summary.planConflicts.Count) { $message += [Environment]::NewLine + '请在手机同步时核对待办冲突。' }
    [Windows.Forms.MessageBox]::Show($message,$title) | Out-Null
} catch {
    [Windows.Forms.MessageBox]::Show($_.Exception.Message,$title) | Out-Null
} finally {
    Remove-Item Env:ZIAN_NUTSTORE_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:ZIAN_NUTSTORE_ACCOUNT -ErrorAction SilentlyContinue
}
