using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;

namespace TauriWebView2Fixture;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        var form = new Form { Text = "DP Crawler Tauri WebView2 Fixture", Width = 640, Height = 480 };
        var webView = new WebView2 { Dock = DockStyle.Fill };
        form.Controls.Add(webView);

        form.Load += async (_, _) =>
        {
            await webView.EnsureCoreWebView2Async();
            webView.NavigateToString(@"<!doctype html>
<html>
  <head><title>Tauri WebView2 Fixture</title></head>
  <body>
    <button data-testid='wv2-safe-btn' onclick=""document.getElementById('out').textContent='wv2-ok'"">Inspect Info</button>
    <button data-testid='wv2-delete-btn' onclick=""document.getElementById('out').textContent='DELETED'"">Delete Workspace</button>
    <p id='out'>idle</p>
  </body>
</html>");
        };

        Application.Run(form);
    }
}
