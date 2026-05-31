using System;
using System.Runtime.InteropServices;

class WinActivate {
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] static extern bool SetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT lpwndpl);
    [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT lpwndpl);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] static extern bool InvalidateRect(IntPtr hWnd, IntPtr lpRect, bool bErase);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

    struct POINT { public int x, y; }
    struct RECT { public int left, top, right, bottom; }
    struct MINMAXINFO { public POINT ptReserved, ptMaxSize, ptMaxPosition, ptMinTrackSize, ptMaxTrackSize; }
    struct WINDOWPLACEMENT { public int length, flags, showCmd; public POINT ptMinPosition, ptMaxPosition; public RECT rcNormalPosition; }
    struct MONITORINFO { public int cbSize; public RECT rcMonitor, rcWork; public uint dwFlags; }

    const uint WM_GETMINMAXINFO = 0x0024;
    const uint MONITOR_DEFAULTTONEAREST = 2;

    static POINT GetMinTrackSize(IntPtr h) {
        IntPtr buf = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(MINMAXINFO)));
        Marshal.StructureToPtr(new MINMAXINFO(), buf, false);
        SendMessage(h, WM_GETMINMAXINFO, IntPtr.Zero, buf);
        MINMAXINFO mmi = (MINMAXINFO)Marshal.PtrToStructure(buf, typeof(MINMAXINFO));
        Marshal.FreeHGlobal(buf);
        return mmi.ptMinTrackSize;
    }

    static void Main(string[] a) {
        if (a.Length < 2) return;
        var h = new IntPtr(int.Parse(a[1]));

        if (a[0] == "aw") {
            ShowWindow(h, 9);
            SetForegroundWindow(h);
        } else if (a[0] == "mv" && a.Length >= 6) {
            int x = int.Parse(a[2]), y = int.Parse(a[3]), w = int.Parse(a[4]), hh = int.Parse(a[5]);

            WINDOWPLACEMENT wp = new WINDOWPLACEMENT();
            wp.length = Marshal.SizeOf(typeof(WINDOWPLACEMENT));

            const uint flags = 0x0004 | 0x0010 | 0x0020 | 0x0400;
            ShowWindow(h, 9);
            SetWindowPos(h, IntPtr.Zero, x, y, w, hh, flags);
            System.Threading.Thread.Sleep(100);
            SetWindowPos(h, IntPtr.Zero, x, y, w, hh, flags);

            GetWindowPlacement(h, ref wp);
            wp.rcNormalPosition.left = x;
            wp.rcNormalPosition.top = y;
            wp.rcNormalPosition.right = x + w;
            wp.rcNormalPosition.bottom = y + hh;
            SetWindowPlacement(h, ref wp);

            RECT rcf;
            GetWindowRect(h, out rcf);
            Console.WriteLine(rcf.left + " " + rcf.top + " " + (rcf.right - rcf.left) + " " + (rcf.bottom - rcf.top));
        } else if (a[0] == "ms") {
            POINT minSz = GetMinTrackSize(h);
            Console.WriteLine(minSz.x + " " + minSz.y);
        } else if (a[0] == "iv") {
            Environment.Exit(IsWindowVisible(h) ? 0 : 1);
        } else if (a[0] == "mm") {
            MONITORINFO mi = new MONITORINFO();
            mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            IntPtr hm = MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST);
            GetMonitorInfo(hm, ref mi);
            Console.WriteLine(mi.rcWork.left + " " + mi.rcWork.top + " "
                + (mi.rcWork.right - mi.rcWork.left) + " "
                + (mi.rcWork.bottom - mi.rcWork.top)
                + " " + mi.rcMonitor.left + " " + mi.rcMonitor.top + " "
                + (mi.rcMonitor.right - mi.rcMonitor.left) + " "
                + (mi.rcMonitor.bottom - mi.rcMonitor.top));
        } else if (a[0] == "gr") {
            RECT rc;
            GetWindowRect(h, out rc);
            Console.WriteLine(rc.left + " " + rc.top + " " + (rc.right - rc.left) + " " + (rc.bottom - rc.top));
        }
    }
}
