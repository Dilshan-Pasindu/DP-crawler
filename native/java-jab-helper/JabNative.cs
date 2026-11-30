using System.Runtime.InteropServices;

namespace JavaJabHelper;

[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
internal struct AccessibleContextInfo
{
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 1024)]
    public string name;

    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 1024)]
    public string description;

    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)]
    public string role;

    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)]
    public string role_en_US;

    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)]
    public string states;

    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)]
    public string states_en_US;

    public int indexInParent;
    public int childrenCount;
    public int x;
    public int y;
    public int width;
    public int height;
    public int accessibleComponent;
    public int accessibleAction;
    public int accessibleSelection;
    public int accessibleText;
    public int accessibleInterfaces;
}

[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
internal struct AccessibleActionInfo
{
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)]
    public string name;
}

[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
internal struct AccessibleActions
{
    public int actionsCount;
    [MarshalAs(UnmanagedType.ByValArray, SizeConst = 256)]
    public AccessibleActionInfo[] actionInfo;
}

[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
internal struct AccessibleActionsToDo
{
    public int actionsCount;
    [MarshalAs(UnmanagedType.ByValArray, SizeConst = 32)]
    public AccessibleActionInfo[] actions;
}

internal static class JabNative
{
    private const string DllName = "WindowsAccessBridge-64.dll";

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    public static extern void Windows_run();

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    public static extern void releaseJavaObject(int vmId, IntPtr javaObj);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    public static extern int isJavaWindow(IntPtr hwnd);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    public static extern int getAccessibleContextFromHWND(IntPtr hwnd, out int vmId, out IntPtr ac);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    public static extern int getAccessibleContextInfo(int vmId, IntPtr ac, out AccessibleContextInfo info);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    public static extern IntPtr getAccessibleChildFromContext(int vmId, IntPtr ac, int index);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    public static extern int getAccessibleActions(int vmId, IntPtr ac, out AccessibleActions actions);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    public static extern int doAccessibleActions(
        int vmId,
        IntPtr ac,
        ref AccessibleActionsToDo actionsToDo,
        out int failure
    );

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl, CharSet = CharSet.Unicode)]
    public static extern int setTextContents(int vmId, IntPtr ac, string text);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    public static bool TryProbeJabLibrary(out string reason)
    {
        if (!OperatingSystem.IsWindows())
        {
            reason = "WindowsAccessBridge-64.dll requires Windows OS.";
            return false;
        }

        if (NativeLibrary.TryLoad(DllName, out var handle))
        {
            NativeLibrary.Free(handle);
            reason = "WindowsAccessBridge-64.dll loaded cleanly.";
            return true;
        }

        var winDir = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        var sys32Candidate = Path.Combine(winDir, "System32", DllName);
        var javaHome = Environment.GetEnvironmentVariable("JAVA_HOME");
        var javaCandidate = string.IsNullOrWhiteSpace(javaHome)
            ? null
            : Path.Combine(javaHome, "bin", DllName);

        foreach (var candidate in new[] { sys32Candidate, javaCandidate })
        {
            if (!string.IsNullOrWhiteSpace(candidate) && File.Exists(candidate) && NativeLibrary.TryLoad(candidate, out var h))
            {
                NativeLibrary.Free(h);
                reason = $"Loaded {candidate}.";
                return true;
            }
        }

        reason = "WindowsAccessBridge-64.dll not found or not enabled (run jabswitch -enable).";
        return false;
    }
}
