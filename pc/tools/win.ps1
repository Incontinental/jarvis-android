param(
  [Parameter(Mandatory=$true)][ValidateSet('pin','close-orb','restore-main','frame-main')][string]$Action,
  [int]$WaitMs = 6000,
  [int]$W = 360,
  [int]$H = 450,
  [int]$InsetY = 39,
  [int]$InsetX = 16
)
# JARVIS PC - small Win32 helper for the top-center "JARVIS Orb" panel (ASCII only, PowerShell 5.1+).
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class JvWin {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int w, int h, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int n);

  public static string Title(IntPtr h) { StringBuilder sb = new StringBuilder(512); GetWindowText(h, sb, 512); return sb.ToString(); }
  public static string Cls(IntPtr h) { StringBuilder sb = new StringBuilder(256); GetClassName(h, sb, 256); return sb.ToString(); }

  // The orb: a Chrome/Edge app window whose title starts with "JARVIS Orb".
  // Hidden ones are included on purpose: Chrome may create its first window hidden, and Pin() shows it again.
  public static IntPtr FindOrb() {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      string c = Cls(h); if (!c.StartsWith("Chrome_WidgetWin")) return true;
      string t = Title(h);
      if (t.StartsWith("JARVIS Orb")) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  // The main window: Chrome app window titled "JARVIS " followed by the Persian letter B (for "for Windows").
  // The orb ("JARVIS Orb"), the console ("JARVIS PC server") and other pages do not match.
  public static IntPtr FindMain() {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      string c = Cls(h); if (!c.StartsWith("Chrome_WidgetWin")) return true;
      string t = Title(h);
      if (t.Length > 7 && t.StartsWith("JARVIS ") && (int)t[7] == 0x0628) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  // Frameless orb: w/hh is the wanted page viewport; insetX/insetY is the browser frame overhead
  // (window outer size minus page inner size). The window is moved up by insetY, so Chrome's title
  // bar and its close/maximize/minimize buttons sit above the top edge of the screen and only the
  // page is visible, hanging flush from the top, centred horizontally. The window stays topmost.
  public static string Pin(int w, int hh, int insetY, int insetX) {
    IntPtr h = FindOrb();
    if (h == IntPtr.Zero) return "none";
    if (w < 220) w = 220;
    if (w > 900) w = 900;
    if (hh < 220) hh = 220;
    if (hh > 1000) hh = 1000;
    if (insetY < 0) insetY = 0;
    if (insetY > 160) insetY = 160;
    if (insetX < 0) insetX = 0;
    if (insetX > 80) insetX = 80;
    int sw = GetSystemMetrics(0);
    if (sw <= 0) sw = 1920;
    int outW = w + insetX, outH = hh + insetY;
    int x = (sw - w) / 2 - insetX / 2;
    if (x < 0) x = 0;
    int y = -insetY;
    // Chrome ignores --window-size when it reuses an already running window, so the size is enforced here.
    // HWND_TOPMOST (-1); SWP_NOACTIVATE (0x10) | SWP_SHOWWINDOW (0x40)
    SetWindowPos(h, new IntPtr(-1), x, y, outW, outH, 0x10 | 0x40);
    return "pinned " + x + "," + y + " " + outW + "x" + outH + " page=" + w + "x" + hh + " inset=" + insetX + "x" + insetY;
  }

  public static int CloseOrb() {
    int n = 0;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      string c = Cls(h); if (!c.StartsWith("Chrome_WidgetWin")) return true;
      string t = Title(h);
      if (t.StartsWith("JARVIS Orb")) { PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); n++; }
      return true;
    }, IntPtr.Zero);
    return n;
  }

  // A reopened main window may inherit the size of the last window Chrome had open (the small orb panel).
  // If the main window came back tiny, give it the normal app size in the middle of the screen.
  public static string FrameMain(int w, int hh) {
    IntPtr h = FindMain();
    if (h == IntPtr.Zero) return "none";
    RECT r; GetWindowRect(h, out r);
    int cw = r.Right - r.Left, ch = r.Bottom - r.Top;
    if (cw >= 760 && ch >= 560) return "ok " + cw + "x" + ch;
    int sw = GetSystemMetrics(0), sh = GetSystemMetrics(1);
    if (sw <= 0) sw = 1920;
    if (sh <= 0) sh = 1080;
    int x = (sw - w) / 2; if (x < 0) x = 0;
    int y = (sh - hh) / 2; if (y < 0) y = 0;
    // HWND_TOP (0); SWP_NOACTIVATE (0x10) | SWP_SHOWWINDOW (0x40)
    SetWindowPos(h, IntPtr.Zero, x, y, w, hh, 0x10 | 0x40);
    return "framed " + w + "x" + hh;
  }

  public static string RestoreMain() {
    IntPtr h = FindMain();
    if (h == IntPtr.Zero) return "none";
    if (IsIconic(h)) ShowWindow(h, 9);
    ShowWindow(h, 5);
    SetForegroundWindow(h);
    return "restored";
  }
}
"@
switch ($Action) {
  'pin' {
    $deadline = (Get-Date).AddMilliseconds($WaitMs)
    while ($true) {
      $r = [JvWin]::Pin($W, $H, $InsetY, $InsetX)
      if ($r -ne 'none') { Write-Output $r; break }
      if ((Get-Date) -gt $deadline) { Write-Output 'none'; break }
      Start-Sleep -Milliseconds 150
    }
    # Chrome may place the window a moment after it appears: pin once more shortly after.
    Start-Sleep -Milliseconds 600
    [JvWin]::Pin($W, $H, $InsetY, $InsetX)
  }
  'close-orb' { Write-Output ('closed ' + [JvWin]::CloseOrb()) }
  'restore-main' { Write-Output ([JvWin]::RestoreMain()) }
  'frame-main' {
    $deadline = (Get-Date).AddMilliseconds($WaitMs)
    while ($true) {
      $line = [JvWin]::FrameMain(1100, 820)
      if ($line -ne 'none') { Write-Output $line; break }
      if ((Get-Date) -gt $deadline) { Write-Output 'none'; break }
      Start-Sleep -Milliseconds 200
    }
  }
}
