using System.Diagnostics;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace DpCrawler.WindowsWorker;

internal sealed record CapabilityReport(
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("verifiedAt")] string? VerifiedAt = null,
    [property: JsonPropertyName("reason")] string? Reason = null
);

internal sealed record RegisterWorkerRequest(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("os")] string Os,
    [property: JsonPropertyName("osVersion")] string OsVersion,
    [property: JsonPropertyName("arch")] string Arch,
    [property: JsonPropertyName("workerVersion")] string WorkerVersion,
    [property: JsonPropertyName("adapters")] IReadOnlyList<string> Adapters,
    [property: JsonPropertyName("capabilities")] IReadOnlyDictionary<string, CapabilityReport> Capabilities
);

internal sealed record WorkerInfo(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("name")] string Name
);

internal sealed record RegisterWorkerData(
    [property: JsonPropertyName("worker")] WorkerInfo Worker,
    [property: JsonPropertyName("token")] string Token
);

internal sealed record ApiEnvelope<T>(
    [property: JsonPropertyName("success")] bool Success,
    [property: JsonPropertyName("data")] T? Data
);

internal sealed record WorkerJobInfo(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("projectId")] string ProjectId,
    [property: JsonPropertyName("requiredAdapter")] string RequiredAdapter
);

internal sealed record PollJobData(
    [property: JsonPropertyName("job")] WorkerJobInfo? Job
);

internal static class Program
{
    private const string WorkerVersion = "0.1.0";

    public static async Task<int> Main(string[] args)
    {
        if (!OperatingSystem.IsWindows())
        {
            Console.Error.WriteLine("DpCrawler.WindowsWorker must run on Windows for UI Automation execution.");
            return 1;
        }

        var serverUrl = GetArg(args, "--server")
            ?? Environment.GetEnvironmentVariable("DPCRAWL_SERVER_URL")
            ?? "http://127.0.0.1:4170";
        serverUrl = serverUrl.TrimEnd('/');

        var workerName = GetArg(args, "--name")
            ?? Environment.GetEnvironmentVariable("DPCRAWL_WORKER_NAME")
            ?? $"{Environment.MachineName}-win32";

        var helperPath = GetArg(args, "--helper")
            ?? Environment.GetEnvironmentVariable("DPCRAWL_WINDOWS_HELPER")
            ?? ResolveDefaultHelperPath();

        var hasHelper = helperPath is not null && File.Exists(helperPath);
        var hasInteractiveSession = Environment.UserInteractive;

        var capabilities = BuildCapabilities(hasHelper, hasInteractiveSession);
        var adapters = hasHelper && hasInteractiveSession
            ? new[] { "windows-uia" }
            : Array.Empty<string>();

        using var http = new HttpClient { BaseAddress = new Uri(serverUrl) };
        using var cts = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) =>
        {
            e.Cancel = true;
            cts.Cancel();
        };

        var registerPayload = new RegisterWorkerRequest(
            Name: workerName,
            Os: "win32",
            OsVersion: Environment.OSVersion.VersionString,
            Arch: RuntimeInformation.OSArchitecture.ToString().ToLowerInvariant(),
            WorkerVersion: WorkerVersion,
            Adapters: adapters,
            Capabilities: capabilities
        );

        var regResponse = await http.PostAsJsonAsync("/api/workers/register", registerPayload, cts.Token);
        if (!regResponse.IsSuccessStatusCode)
        {
            Console.Error.WriteLine($"Worker registration failed: HTTP {(int)regResponse.StatusCode}");
            return 1;
        }

        var regEnvelope = await regResponse.Content.ReadFromJsonAsync<ApiEnvelope<RegisterWorkerData>>(cancellationToken: cts.Token);
        if (regEnvelope?.Data is null)
        {
            Console.Error.WriteLine("Worker registration returned an empty payload.");
            return 1;
        }

        var workerId = regEnvelope.Data.Worker.Id;
        var token = regEnvelope.Data.Token;
        http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        http.DefaultRequestHeaders.Add("X-Worker-Id", workerId);

        Console.WriteLine($"Registered Windows worker {workerId} ({workerName}), helper={(hasHelper ? helperPath : "missing")}, interactive={hasInteractiveSession}");

        while (!cts.Token.IsCancellationRequested)
        {
            try
            {
                await http.PostAsJsonAsync(
                    $"/api/workers/{Uri.EscapeDataString(workerId)}/heartbeat",
                    new { state = "idle" },
                    cts.Token
                );

                var pollResp = await http.PostAsJsonAsync(
                    $"/api/worker-jobs/{Uri.EscapeDataString(workerId)}/poll",
                    new { },
                    cts.Token
                );

                if (pollResp.IsSuccessStatusCode)
                {
                    var pollEnvelope = await pollResp.Content.ReadFromJsonAsync<ApiEnvelope<PollJobData>>(cancellationToken: cts.Token);
                    var job = pollEnvelope?.Data?.Job;
                    if (job is not null)
                    {
                        await ExecuteJobAsync(http, workerId, job, helperPath, cts.Token);
                    }
                }
                else if ((int)pollResp.StatusCode == 401)
                {
                    Console.Error.WriteLine("Worker token rejected or revoked (401). Stopping.");
                    break;
                }
            }
            catch (OperationCanceledException) when (cts.Token.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"Worker loop error: {ex.Message}");
            }

            try
            {
                await Task.Delay(TimeSpan.FromSeconds(5), cts.Token);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }

        return 0;
    }

    private static async Task ExecuteJobAsync(
        HttpClient http,
        string workerId,
        WorkerJobInfo job,
        string? helperPath,
        CancellationToken ct)
    {
        await http.PostAsJsonAsync(
            $"/api/workers/{Uri.EscapeDataString(workerId)}/heartbeat",
            new { state = "busy", activeJobId = job.Id },
            ct
        );

        string completionState = "completed";
        string completionReason;

        if (job.RequiredAdapter == "windows-uia" && (helperPath is null || !File.Exists(helperPath)))
        {
            completionState = "failed";
            completionReason = "WindowsHelper.exe not found on worker host.";
        }
        else if (helperPath is not null && File.Exists(helperPath))
        {
            var probeOk = await RunHelperCheckAsync(helperPath, ct);
            completionState = probeOk ? "completed" : "failed";
            completionReason = probeOk
                ? $"Windows UIA helper check succeeded on {Environment.MachineName}"
                : $"Windows UIA helper check failed on {Environment.MachineName}";
        }
        else
        {
            completionReason = $"Completed job {job.Id} on {Environment.MachineName}";
        }

        await http.PostAsJsonAsync(
            $"/api/worker-jobs/{Uri.EscapeDataString(job.Id)}/complete",
            new { state = completionState, reason = completionReason },
            ct
        );
    }

    private static async Task<bool> RunHelperCheckAsync(string helperPath, CancellationToken ct)
    {
        using var proc = new Process
        {
            StartInfo = new ProcessStartInfo
            {
                FileName = helperPath,
                Arguments = "--check",
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
            },
        };
        if (!proc.Start()) return false;
        await proc.WaitForExitAsync(ct);
        return proc.ExitCode == 0;
    }

    private static IReadOnlyDictionary<string, CapabilityReport> BuildCapabilities(
        bool hasHelper,
        bool hasInteractiveSession)
    {
        var now = DateTime.UtcNow.ToString("O");
        var helperStatus = hasHelper && hasInteractiveSession ? "supported" : "unsupported";
        var reason = !hasHelper
            ? "WindowsHelper.exe binary not found."
            : !hasInteractiveSession
                ? "Requires an interactive Windows desktop session for UI Automation."
                : null;

        return new Dictionary<string, CapabilityReport>
        {
            ["windows-uia.accessibility"] = new(helperStatus, hasHelper && hasInteractiveSession ? now : null, reason),
            ["windows-uia.interactiveInput"] = new(helperStatus, hasHelper && hasInteractiveSession ? now : null, reason),
            ["windows-uia.screenshots"] = new(helperStatus, hasHelper && hasInteractiveSession ? now : null, reason),
            ["windows-uia.fillForm"] = new("unsupported", null, "Structured form fill is not implemented on Windows UIA."),
            ["windows-uia.networkMonitoring"] = new("unsupported", null, "Network interception is not available via Windows UIA."),
        };
    }

    private static string? ResolveDefaultHelperPath()
    {
        var candidates = new[]
        {
            Path.Combine(AppContext.BaseDirectory, "WindowsHelper.exe"),
            Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "windows-helper", "bin", "Release", "net8.0-windows", "WindowsHelper.exe")),
            Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "windows-helper", "bin", "Debug", "net8.0-windows", "WindowsHelper.exe")),
        };
        return candidates.FirstOrDefault(File.Exists);
    }

    private static string? GetArg(string[] args, string flag)
    {
        for (var i = 0; i < args.Length - 1; i++)
        {
            if (string.Equals(args[i], flag, StringComparison.OrdinalIgnoreCase))
            {
                return args[i + 1];
            }
        }
        return null;
    }
}
