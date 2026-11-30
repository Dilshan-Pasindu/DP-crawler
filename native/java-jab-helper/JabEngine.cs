using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace JavaJabHelper;

internal sealed record EnvironmentTelemetryDto(
    string osVersion,
    string architecture,
    bool interactiveDesktop,
    string sessionStatus,
    string? sessionReason,
    string? displaySummary,
    int? dpi,
    string runtimeVersion,
    string backend
);

internal sealed record AttachTargetResultDto(
    bool attached,
    int processId,
    string executablePath,
    string windowTitle,
    string? reason
);

internal sealed record NodeBoundsDto(double x, double y, double width, double height);

internal sealed record RpcNodeDto(
    string key,
    string role,
    string name,
    string context,
    string? automationId,
    string? title,
    string? tooltip,
    string? value,
    NodeBoundsDto? bounds,
    bool visible,
    bool enabled,
    bool interactive,
    string[] supportedActions,
    string identityConfidence,
    string driverRef,
    RpcNodeDto[] children
);

internal sealed record DiscoverResultDto(
    string location,
    string stateHash,
    RpcNodeDto[] nodes,
    bool scrollLimitReached
);

internal sealed record SignalDto(string kind, string? targetKey, string detail, bool inClickedSubtree);

internal sealed record ExecuteResultDto(
    bool attempted,
    bool succeeded,
    bool obscured,
    bool unstable,
    bool dispatchMayHaveHappened,
    string? unsupportedReason,
    bool? foregroundProcessMismatch,
    SignalDto[] signals
);

internal sealed class JabEngine : IDisposable
{
    private Process? _targetProcess;
    private IntPtr _targetHwnd;
    private bool _jabInitialized;
    private readonly Dictionary<string, (int VmId, IntPtr Ac)> _refs = new();
    private int _refSeq;

    public EnvironmentTelemetryDto ProbeEnvironment()
    {
        var osVersion = Environment.OSVersion.VersionString;
        var arch = RuntimeInformation.OSArchitecture.ToString();
        var runtimeVer = $".NET {Environment.Version}";
        const string backend = "java-access-bridge";

        if (!OperatingSystem.IsWindows())
        {
            return new EnvironmentTelemetryDto(
                osVersion, arch, false, "BLOCKED_ENVIRONMENT",
                "Java Access Bridge requires a Windows host.",
                null, null, runtimeVer, backend
            );
        }

        if (!Environment.UserInteractive)
        {
            return new EnvironmentTelemetryDto(
                osVersion, arch, false, "BLOCKED_ENVIRONMENT",
                "Interactive Windows user session is required for Java Access Bridge.",
                null, null, runtimeVer, backend
            );
        }

        var hDesktop = JabNative.OpenInputDesktop(0, false, 0x0001);
        if (hDesktop == IntPtr.Zero)
        {
            return new EnvironmentTelemetryDto(
                osVersion, arch, false, "BLOCKED_ENVIRONMENT",
                "Interactive Windows desktop unavailable (headless or locked session).",
                null, null, runtimeVer, backend
            );
        }
        JabNative.CloseDesktop(hDesktop);

        if (!JabNative.TryProbeJabLibrary(out var jabReason))
        {
            return new EnvironmentTelemetryDto(
                osVersion, arch, false, "BLOCKED_ENVIRONMENT",
                jabReason,
                null, null, runtimeVer, backend
            );
        }

        var bounds = System.Windows.Forms.Screen.PrimaryScreen?.Bounds;
        var display = bounds.HasValue ? $"{bounds.Value.Width}x{bounds.Value.Height}" : "unknown";
        return new EnvironmentTelemetryDto(
            osVersion, arch, true, "OK", null, display, 96, runtimeVer, backend
        );
    }

    public AttachTargetResultDto AttachTarget(string entryPoint, string? processIdentity, string? startCommand)
    {
        var env = ProbeEnvironment();
        if (env.sessionStatus == "BLOCKED_ENVIRONMENT")
        {
            return new AttachTargetResultDto(false, 0, "", "", $"BLOCKED_ENVIRONMENT: {env.sessionReason}");
        }

        if (!_jabInitialized)
        {
            JabNative.Windows_run();
            _jabInitialized = true;
            System.Windows.Forms.Application.DoEvents();
        }

        if (!string.IsNullOrWhiteSpace(startCommand))
        {
            _targetProcess = Process.Start(new ProcessStartInfo
            {
                FileName = startCommand,
                UseShellExecute = false,
            });
        }
        else if (int.TryParse(entryPoint, out var pid) && pid > 0)
        {
            _targetProcess = Process.GetProcessById(pid);
        }
        else if (!string.IsNullOrWhiteSpace(processIdentity))
        {
            var procs = Process.GetProcessesByName(Path.GetFileNameWithoutExtension(processIdentity));
            _targetProcess = procs.FirstOrDefault();
        }

        if (_targetProcess is null || _targetProcess.HasExited)
        {
            return new AttachTargetResultDto(false, 0, "", "", $"Unable to attach Java target process for {entryPoint}");
        }

        for (var i = 0; i < 30; i++)
        {
            System.Windows.Forms.Application.DoEvents();
            _targetProcess.Refresh();
            if (_targetProcess.MainWindowHandle != IntPtr.Zero && JabNative.isJavaWindow(_targetProcess.MainWindowHandle) != 0)
            {
                _targetHwnd = _targetProcess.MainWindowHandle;
                break;
            }
            Thread.Sleep(100);
        }

        if (_targetHwnd == IntPtr.Zero)
        {
            return new AttachTargetResultDto(
                false, _targetProcess.Id,
                _targetProcess.MainModule?.FileName ?? "",
                _targetProcess.MainWindowTitle,
                "Target process did not expose a Java Access Bridge window."
            );
        }

        return new AttachTargetResultDto(
            true,
            _targetProcess.Id,
            _targetProcess.MainModule?.FileName ?? "",
            _targetProcess.MainWindowTitle,
            null
        );
    }

    public DiscoverResultDto Discover()
    {
        ReleaseRefs();
        if (_targetHwnd == IntPtr.Zero)
        {
            return new DiscoverResultDto("detached", "jab_detached", Array.Empty<RpcNodeDto>(), false);
        }

        System.Windows.Forms.Application.DoEvents();
        if (JabNative.getAccessibleContextFromHWND(_targetHwnd, out var vmId, out var rootAc) == 0 || rootAc == IntPtr.Zero)
        {
            return new DiscoverResultDto("unavailable", "jab_no_ac", Array.Empty<RpcNodeDto>(), false);
        }

        var nodes = new List<RpcNodeDto>();
        var textSig = new StringBuilder();
        var location = _targetProcess?.MainWindowTitle ?? "Java Window";
        var budget = 300;
        TraverseAc(vmId, rootAc, location, 0, 16, ref budget, nodes, textSig);

        var sig = string.Join("\n", nodes.Select(n => $"{n.key}|{n.value}|{n.enabled}|{n.visible}")) + "|" + textSig;
        return new DiscoverResultDto(location, Sha256Prefix(sig), nodes.ToArray(), budget <= 0);
    }

    private void TraverseAc(
        int vmId,
        IntPtr ac,
        string context,
        int depth,
        int maxDepth,
        ref int budget,
        List<RpcNodeDto> nodes,
        StringBuilder textSig
    )
    {
        if (depth > maxDepth || budget <= 0 || ac == IntPtr.Zero) return;
        if (JabNative.getAccessibleContextInfo(vmId, ac, out var info) == 0) return;

        var role = NormalizeRole(info.role_en_US);
        var states = info.states_en_US ?? string.Empty;
        var visible = states.Contains("visible", StringComparison.OrdinalIgnoreCase);
        var enabled = states.Contains("enabled", StringComparison.OrdinalIgnoreCase);
        var name = (info.name ?? string.Empty).Trim();

        if (role == "Label" && !string.IsNullOrEmpty(name))
        {
            textSig.Append(name).Append('\n');
        }

        var actions = new List<string>();
        if (info.accessibleAction != 0 && JabNative.getAccessibleActions(vmId, ac, out var jabActions) != 0)
        {
            if (role is "CheckBox" or "RadioButton" or "ToggleButton")
            {
                actions.Add("toggle");
            }
            else if (role is "TextField" or "TextArea")
            {
                actions.Add("setValue");
            }
            else if (jabActions.actionsCount > 0)
            {
                actions.Add("invoke");
            }
        }
        if (states.Contains("focusable", StringComparison.OrdinalIgnoreCase))
        {
            actions.Add("focus");
        }

        if (IsInteractiveRole(role) && actions.Count > 0)
        {
            budget--;
            var driverRef = $"jab_ref_{++_refSeq}";
            _refs[driverRef] = (vmId, ac);
            var conf = !string.IsNullOrEmpty(name) ? "MEDIUM" : "LOW";
            var key = Sha256Prefix($"{role}|{name}|{context}|{info.indexInParent}");
            nodes.Add(new RpcNodeDto(
                key, role, name, context, null, name,
                string.IsNullOrWhiteSpace(info.description) ? null : info.description,
                null,
                new NodeBoundsDto(info.x, info.y, info.width, info.height),
                visible, enabled, true, actions.ToArray(), conf, driverRef, Array.Empty<RpcNodeDto>()
            ));
        }

        for (var i = 0; i < info.childrenCount && budget > 0; i++)
        {
            var child = JabNative.getAccessibleChildFromContext(vmId, ac, i);
            if (child != IntPtr.Zero)
            {
                TraverseAc(vmId, child, context, depth + 1, maxDepth, ref budget, nodes, textSig);
            }
        }
    }

    public RpcNodeDto? ResolveNode(string role, string name, string context)
    {
        var snap = Discover();
        return snap.nodes.FirstOrDefault(n =>
            n.role.Equals(role, StringComparison.OrdinalIgnoreCase)
            && n.name.Equals(name, StringComparison.OrdinalIgnoreCase)
            && n.context.Equals(context, StringComparison.OrdinalIgnoreCase));
    }

    public ExecuteResultDto ExecuteAction(string nodeKey, string driverRef, string role, string name, string actionType, string? value)
    {
        if (_targetProcess is null || _targetProcess.HasExited)
        {
            return new ExecuteResultDto(
                true, false, false, true, false, "Target Java process terminated", null,
                new[] { new SignalDto("process-crash", nodeKey, "Java target exited", false) }
            );
        }

        var fgHwnd = JabNative.GetForegroundWindow();
        JabNative.GetWindowThreadProcessId(fgHwnd, out var fgPid);
        if (fgPid != _targetProcess.Id)
        {
            return new ExecuteResultDto(
                false, false, true, false, false,
                "Foreground window belongs to another process", true, Array.Empty<SignalDto>()
            );
        }

        if (!_refs.TryGetValue(driverRef, out var entry))
        {
            return new ExecuteResultDto(false, false, false, true, false, "unstable-control", null, Array.Empty<SignalDto>());
        }

        var pre = Discover();
        var ok = false;
        if (actionType == "setValue")
        {
            ok = JabNative.setTextContents(entry.VmId, entry.Ac, value ?? "Sample Input") != 0;
        }
        else
        {
            var act = new AccessibleActionsToDo
            {
                actionsCount = 1,
                actions = new AccessibleActionInfo[32],
            };
            act.actions[0] = new AccessibleActionInfo { name = "click" };
            ok = JabNative.doAccessibleActions(entry.VmId, entry.Ac, ref act, out _) != 0;
        }

        Thread.Sleep(150);
        System.Windows.Forms.Application.DoEvents();
        var post = Discover();

        var signals = pre.stateHash != post.stateHash
            ? new[] { new SignalDto("accessibility-event", nodeKey, $"JAB {actionType} updated state", true) }
            : Array.Empty<SignalDto>();

        return new ExecuteResultDto(true, ok, false, false, true, ok ? null : "JAB action failed", null, signals);
    }

    public string? CaptureScreenshotBase64()
    {
        if (!OperatingSystem.IsWindows() || _targetHwnd == IntPtr.Zero) return null;
        try
        {
            var bounds = System.Windows.Forms.Screen.PrimaryScreen?.Bounds ?? new Rectangle(0, 0, 800, 600);
            using var bmp = new Bitmap(bounds.Width, bounds.Height);
            using var g = Graphics.FromImage(bmp);
            g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size);
            using var ms = new MemoryStream();
            bmp.Save(ms, ImageFormat.Png);
            return Convert.ToBase64String(ms.ToArray());
        }
        catch
        {
            return null;
        }
    }

    private void ReleaseRefs()
    {
        foreach (var (_, pair) in _refs)
        {
            if (OperatingSystem.IsWindows() && pair.Ac != IntPtr.Zero)
            {
                JabNative.releaseJavaObject(pair.VmId, pair.Ac);
            }
        }
        _refs.Clear();
        _refSeq = 0;
    }

    private static string NormalizeRole(string raw) => raw.ToLowerInvariant() switch
    {
        "push button" => "Button",
        "check box" => "CheckBox",
        "radio button" => "RadioButton",
        "toggle button" => "ToggleButton",
        "text" => "TextField",
        "label" => "Label",
        "combo box" => "ComboBox",
        "menu item" => "MenuItem",
        _ => raw,
    };

    private static bool IsInteractiveRole(string role) => role is "Button" or "CheckBox" or "RadioButton" or "ToggleButton" or "TextField" or "TextArea" or "ComboBox" or "MenuItem";

    private static string Sha256Prefix(string input)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        return Convert.ToHexString(bytes.AsSpan(0, 8)).ToLowerInvariant();
    }

    public void Dispose() => ReleaseRefs();
}
