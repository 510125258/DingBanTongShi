param(
    [string]$Title = 'DingBanTongShi UIA Fixture'
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName System.Windows.Forms

[xml]$xaml = @"
<Window
    xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
    xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
    Title="$Title"
    Width="760"
    Height="760"
    WindowStartupLocation="CenterScreen">
  <Grid Margin="20">
    <Grid.RowDefinitions>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="*"/>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/>
    </Grid.RowDefinitions>

    <StackPanel Grid.Row="0" Margin="0,0,0,12">
      <TextBlock Text="账期" Margin="0,0,0,4"/>
      <ComboBox x:Name="periodCombo"
                AutomationProperties.AutomationId="periodCombo"
                AutomationProperties.Name="账期"
                SelectedIndex="0">
        <ComboBoxItem Content="本月"/>
        <ComboBoxItem Content="下月"/>
      </ComboBox>
    </StackPanel>

    <StackPanel Grid.Row="1" Orientation="Horizontal" Margin="0,0,0,12">
      <CheckBox x:Name="rememberCheck"
                AutomationProperties.AutomationId="rememberCheck"
                AutomationProperties.Name="记住选项"
                Content="记住选项"/>
    </StackPanel>

    <StackPanel Grid.Row="2" Orientation="Horizontal" Margin="0,0,0,12">
      <TextBlock Text="备注" Margin="0,0,8,0" VerticalAlignment="Center"/>
      <TextBox x:Name="notesInput"
               AutomationProperties.AutomationId="notesInput"
               AutomationProperties.Name="备注"
               Width="320"/>
    </StackPanel>

    <WrapPanel Grid.Row="3" Margin="0,0,0,12">
      <TextBlock x:Name="loadingText"
                 AutomationProperties.AutomationId="loadingText"
                 AutomationProperties.Name="加载中"
                 Text="加载中"
                 Margin="0,0,16,0"
                 VerticalAlignment="Center"/>
      <Button x:Name="hideLoadingButton"
              AutomationProperties.AutomationId="hideLoadingButton"
              AutomationProperties.Name="隐藏加载中"
              Content="隐藏加载中"
              Padding="10,4"/>
      <Button x:Name="showLoadingButton"
              AutomationProperties.AutomationId="showLoadingButton"
              AutomationProperties.Name="显示加载中"
              Content="显示加载中"
              Margin="12,0,0,0"
              Padding="10,4"/>
      <Button x:Name="doubleClickButton"
              AutomationProperties.AutomationId="doubleClickButton"
              AutomationProperties.Name="双击我"
              Content="双击我"
              Margin="12,0,0,0"
              Padding="10,4"/>
      <Button x:Name="digitButton"
              AutomationProperties.AutomationId="digitButton"
              AutomationProperties.Name="数字7"
              Content="MATRIX7"
              Margin="12,0,0,0"
              Padding="16,4"/>
      <Button x:Name="openDialogButton"
              AutomationProperties.AutomationId="openDialogButton"
              AutomationProperties.Name="打开文件对话框"
              Content="打开文件对话框"
              Margin="12,0,0,0"
              Padding="10,4"/>
    </WrapPanel>

    <TextBlock Grid.Row="4" Text="订单树" Margin="0,0,0,4"/>
    <TreeView Grid.Row="5"
              x:Name="ordersTree"
              AutomationProperties.AutomationId="ordersTree"
              AutomationProperties.Name="订单树"
              Height="110"
              Margin="0,0,0,12">
      <TreeViewItem Header="订单"
                    AutomationProperties.AutomationId="ordersRoot"
                    AutomationProperties.Name="订单">
        <TreeViewItem Header="订单 A-1"
                      AutomationProperties.AutomationId="ordersA1"
                      AutomationProperties.Name="订单 A-1"/>
      </TreeViewItem>
    </TreeView>

    <TextBlock Grid.Row="6" Text="订单列表" Margin="0,0,0,4"/>
    <ListView Grid.Row="7"
              x:Name="ordersList"
              AutomationProperties.AutomationId="ordersList"
              AutomationProperties.Name="订单列表">
      <ListView.View>
        <GridView>
          <GridViewColumn Header="订单号" Width="180" DisplayMemberBinding="{Binding 订单号}"/>
          <GridViewColumn Header="金额" Width="120" DisplayMemberBinding="{Binding 金额}"/>
        </GridView>
      </ListView.View>
    </ListView>

    <StackPanel Grid.Row="8" Orientation="Horizontal" Margin="0,12,0,0">
      <TextBlock Text="音量" Margin="0,0,8,0" VerticalAlignment="Center"/>
      <Slider x:Name="volumeSlider"
              AutomationProperties.AutomationId="volumeSlider"
              AutomationProperties.Name="音量滑块"
              Width="240"
              Minimum="0"
              Maximum="100"
              Value="50"/>
    </StackPanel>

    <TextBlock Grid.Row="9"
               x:Name="statusText"
               AutomationProperties.AutomationId="statusText"
               Text="就绪"
               Margin="0,12,0,0"/>
  </Grid>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader $xaml
$window = [Windows.Markup.XamlReader]::Load($reader)

$table = New-Object System.Data.DataTable
[void]$table.Columns.Add('订单号')
[void]$table.Columns.Add('金额')
[void]$table.Rows.Add('A-1', '100')
[void]$table.Rows.Add('B-2', '200')
for ($index = 3; $index -le 30; $index++) {
    [void]$table.Rows.Add(('A-{0}' -f $index), ('{0}' -f ($index * 100)))
}
$ordersList = $window.FindName('ordersList')
$ordersList.ItemsSource = $table.DefaultView

$statusText = $window.FindName('statusText')
$loadingText = $window.FindName('loadingText')

$window.FindName('hideLoadingButton').Add_Click({
    $loadingText.Visibility = 'Collapsed'
})
$window.FindName('showLoadingButton').Add_Click({
    $loadingText.Visibility = 'Visible'
})
$window.FindName('doubleClickButton').Add_MouseDoubleClick({
    $statusText.Text = '双击成功'
})
$window.FindName('digitButton').Add_Click({
    $statusText.Text = '数字7'
})
$statusText.Add_MouseRightButtonUp({
    $statusText.Text = '右键成功'
})
$window.FindName('openDialogButton').Add_Click({
    $dialog = New-Object Microsoft.Win32.OpenFileDialog
    $dialog.Title = 'DingBanTongShi Fixture Open'
    $dialog.CheckFileExists = $true
    if ($dialog.ShowDialog($window)) {
        $statusText.Text = $dialog.FileName
    }
})

[void]$window.ShowDialog()
