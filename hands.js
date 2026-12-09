'use strict';
/* «دست‌های» ایجنت روی ویندوز: حرکت موس، کلیک، تایپ، اسکرول، کلید، فهرست پنجره‌ها و خواندن عناصر صفحه (UI Automation).
   - یک پروسه‌ی PowerShell دائمی با کد C# (user32 + UIAutomation) اجرا می‌شود؛ هیچ پکیج npm یا فایل اضافه لازم نیست.
   - ارتباط: هر خط stdin = «id <TAB> op <TAB> آرگومان‌ها (base64)»؛ هر خط stdout = «@@id <TAB> 1/0 <TAB> نتیجه (base64 از JSON یا پیام خطا)».
   - مختصات همه‌جا «پیکسل واقعی صفحه» است (پروسه DPI-aware است). */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

/* ---------- کد C# (سازگار با C# 5 که Add-Type ویندوز PowerShell 5.1 دارد: بدون ?. و بدون $"" ) ---------- */
const CS = String.raw`
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

public static class SvHands
{
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }
    delegate bool EnumProc(IntPtr h, IntPtr l);

    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern void mouse_event(uint f, int dx, int dy, uint data, UIntPtr extra);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] i, int size);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr h, bool alt);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder sb, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int idx);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);

    static readonly CultureInfo IC = CultureInfo.InvariantCulture;

    public static void Init()
    {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
        catch (Exception) { try { SetProcessDPIAware(); } catch (Exception) { } }
    }

    // ---------- JSON کمکی ----------
    static string Q(string s)
    {
        if (s == null) s = "";
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < s.Length; i++)
        {
            char c = s[i];
            if (c == '"') b.Append("\\\"");
            else if (c == '\\') b.Append("\\\\");
            else if (c < 32) b.Append("\\u" + ((int)c).ToString("x4"));
            else b.Append(c);
        }
        return b.Append('"').ToString();
    }
    static int I(string s) { return (int)Math.Round(double.Parse(s, IC)); }
    static IntPtr H(string s) { return new IntPtr(long.Parse(s, IC)); }
    static string PName(uint pid) { try { return Process.GetProcessById((int)pid).ProcessName; } catch (Exception) { return ""; } }
    static string Clean(string s)
    {
        if (s == null) return "";
        StringBuilder b = new StringBuilder();
        bool sp = false;
        for (int i = 0; i < s.Length; i++)
        {
            char c = s[i];
            if (c < 32 || c == 160 || c == 0x200E || c == 0x200F || c == 0x202A || c == 0x202B || c == 0x202C) c = ' ';
            if (c == ' ') { if (sp) continue; sp = true; } else sp = false;
            b.Append(c);
        }
        return b.ToString().Trim();
    }
    static string Clip(string s, int n) { s = Clean(s); return s.Length > n ? s.Substring(0, n) : s; }

    // ---------- ورودی ----------
    public static string Handle(string line)
    {
        string id = "0";
        try
        {
            string[] p = line.Split('\t');
            id = p[0];
            string op = p[1];
            string[] a = new string[Math.Max(0, p.Length - 2)];
            for (int i = 0; i < a.Length; i++)
                a[i] = p[i + 2].Length == 0 ? "" : Encoding.UTF8.GetString(Convert.FromBase64String(p[i + 2]));
            string res = Run(op, a);
            return "@@" + id + "\t1\t" + Convert.ToBase64String(Encoding.UTF8.GetBytes(res));
        }
        catch (Exception ex)
        {
            string m = ex.GetType().Name + ": " + ex.Message;
            return "@@" + id + "\t0\t" + Convert.ToBase64String(Encoding.UTF8.GetBytes(m));
        }
    }

    static string Run(string op, string[] a)
    {
        switch (op)
        {
            case "ping": return "{\"ok\":1}";
            case "cursor": { POINT p; GetCursorPos(out p); return "{\"x\":" + p.X + ",\"y\":" + p.Y + "}"; }
            case "fg": return FgInfo();
            case "windows": return Windows(uint.Parse(a[0], IC));
            case "snap": return Snap(H(a[0]), I(a[1]), I(a[2]), I(a[3]), I(a[4]), I(a[5]), I(a[6]));
            case "locate": return Locate(H(a[0]), a[1]);
            case "move": Glide(I(a[0]), I(a[1]), I(a[2])); return "{\"ok\":1}";
            case "click": Click(I(a[0]), I(a[1]), a[2], I(a[3]), I(a[4])); return "{\"ok\":1}";
            case "wheel": Wheel(I(a[0]), I(a[1]), a[2] == "h", I(a[3]), I(a[4])); return "{\"ok\":1}";
            case "type": TypeText(a[0]); return "{\"ok\":1}";
            case "key": Combo(a[0]); return "{\"ok\":1}";
            case "focus": return "{\"ok\":" + (Focus(H(a[0])) ? 1 : 0) + "}";
            case "place": return Place(H(a[0]), I(a[1]), I(a[2]), I(a[3]), I(a[4]), a[5] == "1");
            case "unplace": return Unplace(H(a[0]), I(a[1]), I(a[2]), I(a[3]), I(a[4]), a[5] == "1");
            default: throw new Exception("unknown op " + op);
        }
    }

    // ---------- موس ----------
    static void Glide(int tx, int ty, int ms)
    {
        POINT p; GetCursorPos(out p);
        int sx = p.X, sy = p.Y;
        if (ms < 40) { SetCursorPos(tx, ty); return; }
        int steps = Math.Max(5, ms / 10);
        int pause = Math.Max(1, ms / steps);
        for (int i = 1; i <= steps; i++)
        {
            double t = (double)i / steps;
            t = t < 0.5 ? 2 * t * t : 1 - Math.Pow(-2 * t + 2, 2) / 2;
            SetCursorPos((int)Math.Round(sx + (tx - sx) * t), (int)Math.Round(sy + (ty - sy) * t));
            Thread.Sleep(pause);
        }
        SetCursorPos(tx, ty);
    }
    static void Click(int x, int y, string btn, int count, int ms)
    {
        Glide(x, y, ms);
        Thread.Sleep(70);
        uint down = btn == "r" ? 0x0008u : 0x0002u;
        uint up = btn == "r" ? 0x0010u : 0x0004u;
        for (int i = 0; i < Math.Max(1, count); i++)
        {
            mouse_event(down, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(40);
            mouse_event(up, 0, 0, 0, UIntPtr.Zero);
            if (i + 1 < count) Thread.Sleep(90);
        }
    }
    static void Wheel(int x, int y, bool horizontal, int notches, int ms)
    {
        Glide(x, y, ms);
        Thread.Sleep(80);
        int n = Math.Abs(notches);
        int sign = notches < 0 ? -1 : 1;
        for (int i = 0; i < n; i++)
        {
            mouse_event(horizontal ? 0x1000u : 0x0800u, 0, 0, unchecked((uint)(sign * 120)), UIntPtr.Zero);
            Thread.Sleep(55);
        }
    }

    // ---------- کیبورد ----------
    static bool Ext(int vk) { return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E; }
    static void SendKey(int vk, bool up)
    {
        INPUT[] arr = new INPUT[1];
        arr[0].type = 1;
        arr[0].u.ki.wVk = (ushort)vk;
        arr[0].u.ki.dwFlags = (uint)((Ext(vk) ? 1 : 0) | (up ? 2 : 0));
        SendInput(1, arr, Marshal.SizeOf(typeof(INPUT)));
    }
    static void SendUni(char ch, bool up)
    {
        INPUT[] arr = new INPUT[1];
        arr[0].type = 1;
        arr[0].u.ki.wScan = (ushort)ch;
        arr[0].u.ki.dwFlags = (uint)(4 | (up ? 2 : 0));
        SendInput(1, arr, Marshal.SizeOf(typeof(INPUT)));
    }
    static void TypeText(string s)
    {
        for (int i = 0; i < s.Length; i++)
        {
            char ch = s[i];
            if (ch == '\r') continue;
            if (ch == '\n') { SendKey(0x0D, false); SendKey(0x0D, true); }
            else if (ch == '\t') { SendKey(0x09, false); SendKey(0x09, true); }
            else { SendUni(ch, false); SendUni(ch, true); }
            Thread.Sleep(6);
        }
    }
    static int Vk(string n)
    {
        n = n.ToLowerInvariant();
        switch (n)
        {
            case "ctrl": case "control": return 0x11;
            case "shift": return 0x10;
            case "alt": return 0x12;
            case "enter": case "return": return 0x0D;
            case "tab": return 0x09;
            case "esc": case "escape": return 0x1B;
            case "space": return 0x20;
            case "backspace": return 0x08;
            case "delete": case "del": return 0x2E;
            case "home": return 0x24;
            case "end": return 0x23;
            case "pageup": return 0x21;
            case "pagedown": return 0x22;
            case "left": return 0x25;
            case "up": return 0x26;
            case "right": return 0x27;
            case "down": return 0x28;
            case "insert": return 0x2D;
        }
        if (n.Length == 1)
        {
            char c = char.ToUpperInvariant(n[0]);
            if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return (int)c;
            if (c == '=') return 0xBB;
            if (c == '-') return 0xBD;
            if (c == '/') return 0xBF;
            if (c == '.') return 0xBE;
            if (c == ',') return 0xBC;
        }
        if (n.Length >= 2 && n[0] == 'f')
        {
            int k;
            if (int.TryParse(n.Substring(1), out k) && k >= 1 && k <= 12) return 0x6F + k;
        }
        throw new Exception("bad key " + n);
    }
    static void Combo(string combo)
    {
        string[] parts = combo.Split('+');
        List<int> vks = new List<int>();
        for (int i = 0; i < parts.Length; i++) vks.Add(Vk(parts[i].Trim()));
        for (int i = 0; i < vks.Count; i++) { SendKey(vks[i], false); Thread.Sleep(25); }
        Thread.Sleep(40);
        for (int i = vks.Count - 1; i >= 0; i--) { SendKey(vks[i], true); Thread.Sleep(20); }
    }

    // ---------- پنجره‌ها ----------
    static string Title(IntPtr h) { StringBuilder sb = new StringBuilder(260); GetWindowText(h, sb, 260); return sb.ToString(); }
    static string Cls(IntPtr h) { StringBuilder sb = new StringBuilder(120); GetClassName(h, sb, 120); return sb.ToString(); }
    static bool Cloaked(IntPtr h) { int v; try { return DwmGetWindowAttribute(h, 14, out v, 4) == 0 && v != 0; } catch (Exception) { return false; } }

    static string WinJson(IntPtr h)
    {
        RECT r; GetWindowRect(h, out r);
        uint pid; GetWindowThreadProcessId(h, out pid);
        bool owned = GetWindow(h, 4) != IntPtr.Zero;
        bool cap = (GetWindowLong(h, -16) & 0x00C00000) == 0x00C00000;
        return "{\"h\":" + h.ToInt64() + ",\"pid\":" + pid + ",\"p\":" + Q(PName(pid)) + ",\"t\":" + Q(Clip(Title(h), 160)) + ",\"c\":" + Q(Cls(h))
            + ",\"l\":" + r.Left + ",\"tp\":" + r.Top + ",\"r\":" + r.Right + ",\"b\":" + r.Bottom
            + ",\"z\":" + (IsZoomed(h) ? 1 : 0) + ",\"o\":" + (owned ? 1 : 0) + ",\"cap\":" + (cap ? 1 : 0) + "}";
    }
    static string FgInfo()
    {
        IntPtr h = GetForegroundWindow();
        if (h == IntPtr.Zero) return "{\"h\":0}";
        return WinJson(h);
    }
    static string Windows(uint ownPid)
    {
        List<string> items = new List<string>();
        EnumWindows(delegate(IntPtr h, IntPtr l)
        {
            if (items.Count >= 24) return false;
            if (!IsWindowVisible(h) || IsIconic(h)) return true;
            uint pid; GetWindowThreadProcessId(h, out pid);
            if (pid == ownPid) return true;
            if (Cloaked(h)) return true;
            RECT r; GetWindowRect(h, out r);
            if (r.Right - r.Left < 40 || r.Bottom - r.Top < 30) return true;
            string t = Title(h);
            int ex = GetWindowLong(h, -20);
            bool tool = (ex & 0x80) != 0;
            bool noact = (ex & 0x08000000) != 0;
            if (noact) return true;
            if (t.Length == 0 && tool) return true;
            if (t.Length == 0) return true;
            items.Add(WinJson(h));
            return true;
        }, IntPtr.Zero);
        return "{\"list\":[" + string.Join(",", items.ToArray()) + "]}";
    }
    static bool Focus(IntPtr h)
    {
        if (!IsWindow(h)) return false;
        if (IsIconic(h)) ShowWindow(h, 9);
        IntPtr fg = GetForegroundWindow();
        if (fg == h) return true;
        uint fpid;
        uint ft = GetWindowThreadProcessId(fg, out fpid);
        uint mt = GetCurrentThreadId();
        bool at = false;
        if (ft != 0 && ft != mt) at = AttachThreadInput(mt, ft, true);
        SetForegroundWindow(h);
        BringWindowToTop(h);
        if (at) AttachThreadInput(mt, ft, false);
        Thread.Sleep(90);
        if (GetForegroundWindow() != h) { SwitchToThisWindow(h, true); Thread.Sleep(120); }
        return GetForegroundWindow() == h;
    }
    static string Place(IntPtr h, int l, int t, int r, int b, bool resize)
    {
        RECT o; GetWindowRect(h, out o);
        bool z = IsZoomed(h);
        if (z) ShowWindow(h, 9);
        if (IsIconic(h)) ShowWindow(h, 9);
        if (resize) SetWindowPos(h, IntPtr.Zero, l, t, r - l, b - t, 0x0004 | 0x0040);
        else
        {
            RECT c; GetWindowRect(h, out c);
            int w = c.Right - c.Left, hh = c.Bottom - c.Top;
            int nx = l + Math.Max(0, ((r - l) - w) / 2);
            int ny = t + Math.Max(0, ((b - t) - hh) / 2);
            SetWindowPos(h, IntPtr.Zero, nx, ny, 0, 0, 0x0001 | 0x0004 | 0x0040);
        }
        return "{\"l\":" + o.Left + ",\"tp\":" + o.Top + ",\"r\":" + o.Right + ",\"b\":" + o.Bottom + ",\"z\":" + (z ? 1 : 0) + "}";
    }
    static string Unplace(IntPtr h, int l, int t, int r, int b, bool zoomed)
    {
        if (!IsWindow(h)) return "{\"ok\":0}";
        if (IsIconic(h)) ShowWindow(h, 9);
        SetWindowPos(h, IntPtr.Zero, l, t, r - l, b - t, 0x0004 | 0x0040);
        if (zoomed) ShowWindow(h, 3);
        return "{\"ok\":1}";
    }

    // ---------- UI Automation ----------
    static string TypeName(ControlType ct)
    {
        if (ct == ControlType.Button || ct == ControlType.SplitButton) return "button";
        if (ct == ControlType.Hyperlink) return "link";
        if (ct == ControlType.Edit || ct == ControlType.Document) return "edit";
        if (ct == ControlType.CheckBox) return "checkbox";
        if (ct == ControlType.RadioButton) return "radio";
        if (ct == ControlType.ComboBox) return "combo";
        if (ct == ControlType.MenuItem) return "menu";
        if (ct == ControlType.TabItem) return "tab";
        return "item";
    }
    class Item { public string T; public string X; public string V; public int K; public int Pw; public string Rid; public int L; public int Tp; public int R; public int B; }

    static bool IsBrowser(string pn)
    {
        pn = pn.ToLowerInvariant();
        return pn == "chrome" || pn == "msedge" || pn == "firefox" || pn == "brave" || pn == "opera" || pn == "vivaldi" || pn == "arc";
    }

    static string Snap(IntPtr h, int al, int at, int ar, int ab, int maxEls, int maxTxt)
    {
        AutomationElement root = AutomationElement.FromHandle(h);
        uint pid; GetWindowThreadProcessId(h, out pid);
        string pn = PName(pid);
        bool browser = IsBrowser(pn);

        List<Condition> cs = new List<Condition>();
        ControlType[] types = new ControlType[] { ControlType.Button, ControlType.Hyperlink, ControlType.Edit, ControlType.CheckBox, ControlType.RadioButton, ControlType.ComboBox, ControlType.MenuItem, ControlType.TabItem, ControlType.ListItem, ControlType.TreeItem, ControlType.DataItem, ControlType.SplitButton };
        for (int i = 0; i < types.Length; i++) cs.Add(new PropertyCondition(AutomationElement.ControlTypeProperty, types[i]));
        if (!browser) cs.Add(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
        Condition cond = new OrCondition(cs.ToArray());

        CacheRequest cr = new CacheRequest();
        cr.TreeScope = TreeScope.Element;
        cr.Add(AutomationElement.NameProperty);
        cr.Add(AutomationElement.ControlTypeProperty);
        cr.Add(AutomationElement.BoundingRectangleProperty);
        cr.Add(AutomationElement.IsOffscreenProperty);
        cr.Add(AutomationElement.IsEnabledProperty);
        cr.Add(AutomationElement.IsPasswordProperty);

        AutomationElementCollection col;
        using (cr.Activate()) { col = root.FindAll(TreeScope.Descendants, cond); }

        List<Item> items = new List<Item>();
        int unlabeled = 0;
        for (int i = 0; i < col.Count && i < 2500; i++)
        {
            AutomationElement e = col[i];
            try
            {
                if (e.Cached.IsOffscreen || !e.Cached.IsEnabled) continue;
                System.Windows.Rect r = e.Cached.BoundingRectangle;
                if (r.IsEmpty) continue;
                int l = Math.Max(al, (int)Math.Round(r.Left)), t = Math.Max(at, (int)Math.Round(r.Top));
                int rr = Math.Min(ar, (int)Math.Round(r.Right)), bb = Math.Min(ab, (int)Math.Round(r.Bottom));
                if (rr - l < 4 || bb - t < 4) continue;
                ControlType ct = e.Cached.ControlType;
                string tn = TypeName(ct);
                string name = Clip(e.Cached.Name, 90);
                bool pw = e.Cached.IsPassword;
                if (name.Length == 0 && tn != "edit")
                {
                    if (++unlabeled > 8) continue;
                    name = "(unnamed)";
                }
                Item it = new Item();
                it.T = tn; it.X = name; it.V = ""; it.K = 0; it.Pw = pw ? 1 : 0;
                it.L = l; it.Tp = t; it.R = rr; it.B = bb;
                try
                {
                    int[] rid = e.GetRuntimeId();
                    string[] ps = new string[rid.Length];
                    for (int k = 0; k < rid.Length; k++) ps[k] = rid[k].ToString(IC);
                    it.Rid = string.Join(".", ps);
                }
                catch (Exception) { it.Rid = ""; }
                object pat;
                if (tn == "edit" || tn == "combo")
                {
                    if (!pw && e.TryGetCurrentPattern(ValuePattern.Pattern, out pat)) it.V = Clip(((ValuePattern)pat).Current.Value, 80);
                }
                else if (tn == "checkbox")
                {
                    if (e.TryGetCurrentPattern(TogglePattern.Pattern, out pat)) it.K = ((TogglePattern)pat).Current.ToggleState == ToggleState.On ? 1 : 0;
                }
                else if (tn == "radio" || tn == "tab" || tn == "item")
                {
                    if (e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) it.K = ((SelectionItemPattern)pat).Current.IsSelected ? 1 : 0;
                }
                items.Add(it);
            }
            catch (Exception) { }
        }
        items.Sort(delegate(Item x, Item y)
        {
            int rx = x.Tp / 14, ry = y.Tp / 14;
            if (rx != ry) return rx.CompareTo(ry);
            return x.L.CompareTo(y.L);
        });

        // متن‌های دیدنی صفحه (برای فهمیدن محتوا)
        StringBuilder txt = new StringBuilder();
        try
        {
            CacheRequest cr2 = new CacheRequest();
            cr2.TreeScope = TreeScope.Element;
            cr2.Add(AutomationElement.NameProperty);
            cr2.Add(AutomationElement.BoundingRectangleProperty);
            cr2.Add(AutomationElement.IsOffscreenProperty);
            AutomationElementCollection tc;
            using (cr2.Activate()) { tc = root.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text)); }
            List<string> seen = new List<string>();
            List<KeyValuePair<int, string>> tl = new List<KeyValuePair<int, string>>();
            for (int i = 0; i < tc.Count && i < 600; i++)
            {
                AutomationElement e = tc[i];
                try
                {
                    if (e.Cached.IsOffscreen) continue;
                    System.Windows.Rect r = e.Cached.BoundingRectangle;
                    if (r.IsEmpty) continue;
                    if (r.Right < al || r.Left > ar || r.Bottom < at || r.Top > ab) continue;
                    string nm = Clip(e.Cached.Name, 140);
                    if (nm.Length < 2 || seen.Contains(nm)) continue;
                    seen.Add(nm);
                    tl.Add(new KeyValuePair<int, string>((int)(r.Top / 14) * 100000 + (int)Math.Max(0, r.Left), nm));
                }
                catch (Exception) { }
            }
            tl.Sort(delegate(KeyValuePair<int, string> x, KeyValuePair<int, string> y) { return x.Key.CompareTo(y.Key); });
            for (int i = 0; i < tl.Count; i++)
            {
                if (txt.Length + tl[i].Value.Length > maxTxt) break;
                if (txt.Length > 0) txt.Append(" | ");
                txt.Append(tl[i].Value);
            }
        }
        catch (Exception) { }

        StringBuilder sb = new StringBuilder();
        sb.Append("{\"pn\":").Append(Q(pn)).Append(",\"els\":[");
        int n = Math.Min(items.Count, maxEls);
        for (int i = 0; i < n; i++)
        {
            Item it = items[i];
            if (i > 0) sb.Append(",");
            sb.Append("{\"t\":").Append(Q(it.T)).Append(",\"x\":").Append(Q(it.X)).Append(",\"v\":").Append(Q(it.V))
              .Append(",\"k\":").Append(it.K).Append(",\"pw\":").Append(it.Pw).Append(",\"rid\":").Append(Q(it.Rid))
              .Append(",\"l\":").Append(it.L).Append(",\"tp\":").Append(it.Tp).Append(",\"r\":").Append(it.R).Append(",\"b\":").Append(it.B).Append("}");
        }
        sb.Append("],\"total\":").Append(items.Count).Append(",\"txt\":").Append(Q(txt.ToString())).Append("}");
        return sb.ToString();
    }

    static string Locate(IntPtr h, string rid)
    {
        if (!IsWindow(h)) return "{\"found\":0,\"reason\":\"window\"}";
        if (rid == null || rid.Length == 0) return "{\"found\":0,\"reason\":\"norid\"}";
        string[] ps = rid.Split('.');
        int[] ids = new int[ps.Length];
        for (int i = 0; i < ps.Length; i++) ids[i] = int.Parse(ps[i], IC);
        AutomationElement root = AutomationElement.FromHandle(h);
        AutomationElement e = root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.RuntimeIdProperty, ids));
        if (e == null) return "{\"found\":0,\"reason\":\"gone\"}";
        if (e.Current.IsOffscreen)
        {
            object sp;
            if (e.TryGetCurrentPattern(ScrollItemPattern.Pattern, out sp))
            {
                try { ((ScrollItemPattern)sp).ScrollIntoView(); Thread.Sleep(250); } catch (Exception) { }
            }
            if (e.Current.IsOffscreen) return "{\"found\":0,\"reason\":\"offscreen\"}";
        }
        System.Windows.Rect r = e.Current.BoundingRectangle;
        if (r.IsEmpty) return "{\"found\":0,\"reason\":\"empty\"}";
        return "{\"found\":1,\"l\":" + (int)Math.Round(r.Left) + ",\"tp\":" + (int)Math.Round(r.Top) + ",\"r\":" + (int)Math.Round(r.Right) + ",\"b\":" + (int)Math.Round(r.Bottom) + "}";
    }
}
`;

/* ---------- اسکریپت PowerShell (فقط کامپایل C# و حلقه‌ی خواندن خط‌ها) ---------- */
const PS = [
  "$ErrorActionPreference = 'Stop'",
  "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)",
  "Add-Type -AssemblyName UIAutomationClient",
  "Add-Type -AssemblyName UIAutomationTypes",
  "Add-Type -AssemblyName WindowsBase",
  "$refs = @([System.Windows.Automation.AutomationElement].Assembly.Location, [System.Windows.Automation.ControlType].Assembly.Location, [System.Windows.Rect].Assembly.Location)",
  "$src = @'",
  CS.replace(/^\s*\n/, ''),
  "'@",
  "Add-Type -TypeDefinition $src -ReferencedAssemblies $refs -Language CSharp",
  "[SvHands]::Init()",
  "[Console]::Out.WriteLine('@@READY')",
  "[Console]::Out.Flush()",
  "while ($true) {",
  "  $line = [Console]::In.ReadLine()",
  "  if ($null -eq $line) { break }",
  "  if ($line.Length -eq 0) { continue }",
  "  $out = [SvHands]::Handle($line)",
  "  [Console]::Out.WriteLine($out)",
  "  [Console]::Out.Flush()",
  "}"
].join('\r\n');

/* ---------- مدیریت پروسه ---------- */
let proc = null, readyP = null, buf = '', seq = 0, errTail = '', idleTimer = null, dir = '';
const pending = new Map();
let impl = null; // برای تست: { call(op,args) }

const available = () => !!impl || process.platform === 'win32';
const b64 = (s) => (s === '' || s == null) ? '' : Buffer.from(String(s), 'utf8').toString('base64');

function failAll(err) {
  for (const [, p] of pending) { clearTimeout(p.tm); p.rej(err); }
  pending.clear();
}
function kill() {
  const p = proc; proc = null; readyP = null; buf = '';
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  if (p) { try { p.stdin.end(); } catch (e) {} try { p.kill(); } catch (e) {} }
  failAll(new Error('HANDS_STOPPED'));
}
function onLine(line, onReady) {
  line = line.replace(/\r$/, '');
  if (line === '@@READY') { onReady(); return; }
  if (!line.startsWith('@@')) return;
  const parts = line.slice(2).split('\t');
  const p = pending.get(Number(parts[0])); if (!p) return;
  pending.delete(Number(parts[0])); clearTimeout(p.tm);
  let data = ''; try { data = Buffer.from(parts[2] || '', 'base64').toString('utf8'); } catch (e) {}
  if (parts[1] === '1') { try { p.res(JSON.parse(data)); } catch (e) { p.rej(new Error('HANDS_BAD_JSON')); } }
  else p.rej(new Error(data || 'HANDS_ERROR'));
}

function start(userDir) {
  if (impl) return Promise.resolve();
  if (process.platform !== 'win32') return Promise.reject(new Error('NOT_WINDOWS'));
  if (userDir) dir = userDir;
  if (readyP) return readyP;
  readyP = new Promise((resolve, reject) => {
    let file;
    try {
      const base = dir && fs.existsSync(dir) ? dir : os.tmpdir();
      file = path.join(base, 'suvreno-hands.ps1');
      fs.writeFileSync(file, '﻿' + PS, 'utf8');
    } catch (e) { return reject(new Error('HANDS_WRITE_FAILED')); }
    errTail = '';
    let done = false;
    const fin = (err) => { if (done) return; done = true; clearTimeout(to); if (err) { reject(err); kill(); } else resolve(); };
    const to = setTimeout(() => fin(new Error('HANDS_START_TIMEOUT ' + errTail.slice(-200))), 60000);
    try {
      proc = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-MTA', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) { return fin(new Error('HANDS_SPAWN_FAILED')); }
    const me = proc;
    me.stdout.setEncoding('utf8');
    me.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const ln = buf.slice(0, i); buf = buf.slice(i + 1); onLine(ln, () => fin(null)); } });
    me.stderr.setEncoding('utf8');
    me.stderr.on('data', (d) => { errTail = (errTail + d).slice(-600); });
    me.on('error', () => fin(new Error('HANDS_SPAWN_FAILED')));
    me.on('exit', () => { if (proc === me) { proc = null; readyP = null; buf = ''; } fin(new Error('HANDS_EXITED ' + errTail.slice(-200))); failAll(new Error('HANDS_EXITED')); });
  });
  readyP.catch(() => { readyP = null; });
  return readyP;
}

/* op: نام عملیات؛ args: آرایه‌ی رشته‌ها؛ نتیجه: شیء JSON */
async function call(op, args, timeoutMs) {
  if (impl) return impl.call(op, args || []);
  await start();
  if (!proc) throw new Error('HANDS_NOT_RUNNING');
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(kill, 10 * 60 * 1000); if (idleTimer.unref) idleTimer.unref();
  const id = ++seq, ms = timeoutMs || 25000;
  return new Promise((res, rej) => {
    const tm = setTimeout(() => { pending.delete(id); rej(new Error('HANDS_TIMEOUT ' + op)); kill(); }, ms);
    pending.set(id, { res, rej, tm });
    try { proc.stdin.write(id + '\t' + op + '\t' + (args || []).map(b64).join('\t') + '\n'); }
    catch (e) { pending.delete(id); clearTimeout(tm); rej(new Error('HANDS_WRITE_FAILED')); }
  });
}

module.exports = { available, start, call, kill, __test: { setImpl: (o) => { impl = o; }, PS, CS } };
