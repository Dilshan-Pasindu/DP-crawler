# DP Crawler Windows Worker (.NET 8)

Cross-platform Windows worker agent for executing `windows-uia` jobs registered with the DP Crawler Dashboard Server.

## Prerequisites (Windows Host / VM)
- .NET 8 SDK (`net8.0-windows`)
- Built `WindowsHelper.exe` from `native/windows-helper`
- An interactive Windows desktop session (required for UI Automation)

## Build
```powershell
dotnet build native/windows-helper/WindowsHelper.csproj -c Release
dotnet build native/windows-worker/WindowsWorker.csproj -c Release
```

## Run
```powershell
dotnet run --project native/windows-worker/WindowsWorker.csproj -c Release -- --server http://127.0.0.1:4170 --name win-desktop-1
```

Environment variable alternatives:
- `DPCRAWL_SERVER_URL` (default `http://127.0.0.1:4170`)
- `DPCRAWL_WORKER_NAME` (default `<MachineName>-win32`)
- `DPCRAWL_WINDOWS_HELPER` (path to `WindowsHelper.exe`)
