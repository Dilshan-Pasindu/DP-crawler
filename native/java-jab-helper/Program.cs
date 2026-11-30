using System.Text;
using System.Text.Json;

namespace JavaJabHelper;

internal static class Program
{
    private const int MaxFrameBytes = 1024 * 1024;
    private const string ProtocolVersion = "1.0.0";

    [STAThread]
    private static int Main()
    {
        using var engine = new JabEngine();
        string? line;
        while ((line = Console.In.ReadLine()) is not null)
        {
            if (Encoding.UTF8.GetByteCount(line) > MaxFrameBytes)
            {
                WriteError(null, -32600, "Frame exceeds 1 MiB limit");
                continue;
            }

            JsonDocument doc;
            try
            {
                doc = JsonDocument.Parse(line);
            }
            catch
            {
                WriteError(null, -32700, "Parse error");
                continue;
            }

            using (doc)
            {
                var root = doc.RootElement;
                JsonElement? id = root.TryGetProperty("id", out var idEl) ? idEl.Clone() : null;
                var method = root.TryGetProperty("method", out var mEl) ? mEl.GetString() : null;
                var hasParams = root.TryGetProperty("params", out var pEl);

                if (method == "$/cancelRequest") continue;

                switch (method)
                {
                    case "initialize":
                        var env = engine.ProbeEnvironment();
                        WriteResult(id, new
                        {
                            protocolVersion = ProtocolVersion,
                            helperName = "dp-crawler-java-jab-helper",
                            helperVersion = "0.1.0",
                            capabilities = new
                            {
                                discovery = true,
                                invoke = true,
                                setValue = true,
                                toggle = true,
                                select = true,
                                expand = true,
                                collapse = true,
                                focus = true,
                                keyboard = false,
                                pointer = false,
                                scrolling = false,
                                screenshots = env.interactiveDesktop,
                                accessibilityEvents = true,
                                stateRestore = false,
                            },
                            environment = env,
                        });
                        break;

                    case "ping":
                        WriteResult(id, new { ok = true });
                        break;

                    case "attachTarget":
                        if (!hasParams) { WriteError(id, -32602, "Missing params"); break; }
                        var ep = pEl.GetProperty("entryPoint").GetString() ?? "";
                        var pi = pEl.TryGetProperty("processIdentity", out var piEl) ? piEl.GetString() : null;
                        var sc = pEl.TryGetProperty("startCommand", out var scEl) ? scEl.GetString() : null;
                        WriteResult(id, engine.AttachTarget(ep, pi, sc));
                        break;

                    case "discover":
                        WriteResult(id, engine.Discover());
                        break;

                    case "resolveNode":
                        if (!hasParams) { WriteError(id, -32602, "Missing params"); break; }
                        var rRole = pEl.GetProperty("role").GetString() ?? "";
                        var rName = pEl.GetProperty("name").GetString() ?? "";
                        var rCtx = pEl.GetProperty("context").GetString() ?? "";
                        WriteResult(id, engine.ResolveNode(rRole, rName, rCtx));
                        break;

                    case "executeAction":
                        if (!hasParams) { WriteError(id, -32602, "Missing params"); break; }
                        var nodeKey = pEl.GetProperty("nodeKey").GetString() ?? "";
                        var driverRef = pEl.GetProperty("driverRef").GetString() ?? "";
                        var eRole = pEl.GetProperty("role").GetString() ?? "";
                        var eName = pEl.GetProperty("name").GetString() ?? "";
                        var actEl = pEl.GetProperty("action");
                        var actType = actEl.GetProperty("type").GetString() ?? "invoke";
                        var actVal = actEl.TryGetProperty("value", out var vEl) ? vEl.GetString() : null;
                        WriteResult(id, engine.ExecuteAction(nodeKey, driverRef, eRole, eName, actType, actVal));
                        break;

                    case "captureScreenshot":
                        var b64 = engine.CaptureScreenshotBase64();
                        WriteResult(id, b64 is null ? null : new { pngBase64 = b64 });
                        break;

                    case "shutdown":
                        WriteResult(id, new { ok = true });
                        return 0;

                    default:
                        WriteError(id, -32601, $"Unknown method {method}");
                        break;
                }
            }
        }

        return 0;
    }

    private static void WriteResult(JsonElement? id, object? result)
    {
        var payload = JsonSerializer.Serialize(new { jsonrpc = "2.0", id, result });
        Console.Out.WriteLine(payload);
        Console.Out.Flush();
    }

    private static void WriteError(JsonElement? id, int code, string message)
    {
        var payload = JsonSerializer.Serialize(new { jsonrpc = "2.0", id, error = new { code, message } });
        Console.Out.WriteLine(payload);
        Console.Out.Flush();
    }
}
