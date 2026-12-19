param([int]$Topic,[int]$Port)
Add-Type -AssemblyName PresentationFramework
$window = New-Object Windows.Window
$window.WindowStyle = 'None'
$window.ShowActivated = $false
$window.ShowInTaskbar = $false
$window.Topmost = $true
$window.Width = 350
$window.Height = 98
$window.WindowStartupLocation = 'Manual'
$area = [Windows.SystemParameters]::WorkArea
$window.Top = $area.Top + 18
$window.Left = $area.Right - 370
$label = New-Object Windows.Controls.TextBlock
$label.Text = "ZIAN Ideas  /  " + $env:ZIAN_NOTICE
$label.TextWrapping = 'Wrap'
$label.FontSize = 16
$label.Margin = 16
$window.Content = $label
$window.Background = '#FFF2BD'
$window.Cursor = 'Hand'
$window.Add_MouseLeftButtonUp({
  Start-Process "http://127.0.0.1:$Port/#topics/$Topic"
  $window.Close()
})
$window.Add_Loaded({
  $slide = [Windows.Media.Animation.DoubleAnimation]::new($area.Right,$area.Right-370,[TimeSpan]::FromMilliseconds(320))
  $window.BeginAnimation([Windows.Window]::LeftProperty,$slide)
})
$timer = New-Object Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromSeconds(10)
$timer.Add_Tick({$timer.Stop(); $window.Close()})
$timer.Start()
[void]$window.ShowDialog()
