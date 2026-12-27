using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Shotlink Setup")]
[assembly: AssemblyProduct("Shotlink")]
[assembly: AssemblyVersion("1.1.0.0")]
[assembly: DefaultDllImportSearchPaths(DllImportSearchPath.System32)] // never a DLL lying next to it in Downloads

class Problem : Exception { public Problem(string m) : base(m) { } }

static class Setup
{
    const string PluginName = "shotlink";
    static readonly string[] OldNames = { "shotping", "shots-to-phone" };
    static readonly string[] Files = { @"plugin.json", @"backend\main.lua", @".millennium\Dist\index.js" };
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);

    // Arabic for anyone with an Arabic keyboard in Windows, as in the plugin; English for the rest.
    static bool arabic = InputLanguage.InstalledInputLanguages.Cast<InputLanguage>().Any(x => (x.Handle.ToInt64() & 0x3ff) == 1);
    static string T(string ar, string en) { return arabic ? ar : en; }

    // Shutdown and restart are skipped when a folder is passed on the command line (used for testing).
    static string steam;
    static bool manageSteam = true;

    static string PluginsDir { get { return Path.Combine(steam, @"millennium\plugins"); } }
    static string ConfigFile { get { return Path.Combine(steam, @"millennium\config\config.json"); } }

    static void Check()
    {
        if (steam == null)
        {
            var path = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Valve\Steam", "SteamPath", null) as string;
            if (string.IsNullOrEmpty(path) || !Directory.Exists(path)) throw new Problem(T("ما لقيت Steam على هذا الجهاز.", "Steam was not found on this PC."));
            steam = Path.GetFullPath(path);
        }
        string loader = Path.Combine(steam, "wsock32.dll");
        var version = File.Exists(loader) ? FileVersionInfo.GetVersionInfo(loader) : null;
        bool active = version != null && (version.ProductName ?? "").Contains("Millennium")
            && Regex.IsMatch(version.FileVersion ?? "", @"^v?([3-9]|\d\d)\.");
        if (!active)
            throw new Problem(T("Shotlink يحتاج Millennium 3 أو أحدث.\nثبّته من steambrew.app، شغّل Steam مرة، ثم افتح هذا البرنامج من جديد.", "Shotlink needs Millennium 3 or newer.\nInstall it from steambrew.app, start Steam once, then open this again."));
        if (!File.Exists(ConfigFile))
            throw new Problem(T("Millennium مثبت بس ما اشتغل للحين.\nشغّل Steam مرة، ثم افتح هذا البرنامج من جديد.", "Millennium is installed but has not run yet.\nStart Steam once, then open this again."));
    }

    static bool Running(string name) { return Process.GetProcessesByName(name).Length > 0; }

    static bool StopSteam()
    {
        bool wasRunning = Running("steam");
        if (!manageSteam || !wasRunning && !Running("millennium.luavm64")) return false;
        var app = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Valve\Steam", "RunningAppID", 0);
        if (app is int && (int)app != 0) throw new Problem(T("فيه لعبة شغالة. اقفلها أول ثم حاول مرة ثانية.", "A game is running. Close it first, then try again."));
        if (wasRunning) Process.Start(Path.Combine(steam, "steam.exe"), "-shutdown");
        for (int i = 0; i < 90; i++)
        {
            if (!Running("steam") && !Running("millennium.luavm64")) return wasRunning;
            Thread.Sleep(500);
        }
        throw new Problem(T("Steam ما تقفل. اقفله بنفسك ثم حاول مرة ثانية.", "Steam did not close. Close it yourself, then try again."));
    }

    static void StartSteam()
    {
        // through Explorer, so Steam does not inherit administrator rights from this program
        try { if (manageSteam) Process.Start(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"), "\"" + Path.Combine(steam, "steam.exe") + "\""); }
        catch (System.ComponentModel.Win32Exception) { }
    }

    static bool Enabled()
    {
        var list = Regex.Match(File.ReadAllText(ConfigFile, Utf8), "\"enabledPlugins\"\\s*:\\s*\\[[^\\]]*\\]");
        return list.Value.Contains("\"" + PluginName + "\"");
    }

    // Adds or removes names in plugins.enabledPlugins and leaves the rest of the file as it is.
    static string EditConfig(string json, string add)
    {
        var parser = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        Dictionary<string, object> root = null;
        try { root = parser.DeserializeObject(json) as Dictionary<string, object>; } catch (ArgumentException) { }
        if (root == null) throw new Problem(T("إعدادات Millennium بشكل ما أعرفه.\nشغّل Steam مرة ثم حاول مرة ثانية.", "Millennium's settings file could not be read.\nStart Steam once, then try again."));
        // Millennium writes "enabledPlugins" only once a first plugin has been enabled.
        object value;
        var plugins = root.TryGetValue("plugins", out value) ? value as Dictionary<string, object> : null;
        var list = plugins != null && plugins.TryGetValue("enabledPlugins", out value) ? value as object[] : null;
        if (list != null && list.Any(x => !(x is string))) throw new Problem(T("إعدادات Millennium بشكل ما أعرفه.", "Millennium's settings file could not be read."));
        var names = (list ?? new object[0]).Cast<string>().Where(x => x != PluginName && !OldNames.Contains(x)).ToList();
        if (add != null) names.Add(add);

        var found = Regex.Matches(json, "\"enabledPlugins\"\\s*:\\s*\\[[^\\]]*\\]");
        if (list == null || found.Count != 1)
        {
            if (plugins == null) root["plugins"] = plugins = new Dictionary<string, object>();
            plugins["enabledPlugins"] = names;
            return parser.Serialize(root);
        }
        string nl = json.Contains("\r\n") ? "\r\n" : "\n";
        string text = names.Count == 0 ? "\"enabledPlugins\": []"
            : "\"enabledPlugins\": [" + nl + string.Join("," + nl, names.Select(n => "      " + parser.Serialize(n))) + nl + "    ]";
        string result = json.Substring(0, found[0].Index) + text + json.Substring(found[0].Index + found[0].Length);
        parser.DeserializeObject(result);
        return result;
    }

    static void SaveConfig(string text)
    {
        string temp = ConfigFile + ".shotlink-tmp";
        File.WriteAllText(temp, text, Utf8);
        File.Replace(temp, ConfigFile, ConfigFile + ".before-shotlink");
    }

    static void Delete(string dir) { if (Directory.Exists(dir)) Directory.Delete(dir, true); }

    static void Change(bool install)
    {
        Check();
        bool wasRunning = StopSteam();
        string root = Path.Combine(steam, "millennium");
        string fresh = Path.Combine(root, "shotlink-new"), backup = Path.Combine(root, "shotlink-backup");
        var moved = new List<string>();
        string target = Path.Combine(PluginsDir, PluginName);
        try
        {
            string config = EditConfig(File.ReadAllText(ConfigFile, Utf8), install ? PluginName : null);
            // left by a run that was cut off: put back what is missing
            if (Directory.Exists(backup))
                foreach (string dir in Directory.GetDirectories(backup))
                    if (!Directory.Exists(Path.Combine(PluginsDir, Path.GetFileName(dir)))) Directory.Move(dir, Path.Combine(PluginsDir, Path.GetFileName(dir)));
            Delete(fresh); Delete(backup);
            if (install)
            {
                foreach (string file in Files)
                {
                    string path = Path.Combine(fresh, file);
                    Directory.CreateDirectory(Path.GetDirectoryName(path));
                    using (var from = Assembly.GetExecutingAssembly().GetManifestResourceStream(Path.GetFileName(file)))
                    using (var to = File.Create(path)) from.CopyTo(to);
                }
            }
            Directory.CreateDirectory(backup); Directory.CreateDirectory(PluginsDir);
            bool placed = false;
            try
            {
                foreach (string name in OldNames.Concat(new[] { PluginName }))
                {
                    if (!Directory.Exists(Path.Combine(PluginsDir, name))) continue;
                    Directory.Move(Path.Combine(PluginsDir, name), Path.Combine(backup, name));
                    moved.Add(name);
                }
                if (install) { Directory.Move(fresh, target); placed = true; }
                SaveConfig(config);
            }
            catch
            {
                // put everything back as it was
                if (placed) try { Delete(target); } catch (IOException) { } catch (UnauthorizedAccessException) { }
                foreach (string name in moved)
                    if (!Directory.Exists(Path.Combine(PluginsDir, name))) Directory.Move(Path.Combine(backup, name), Path.Combine(PluginsDir, name));
                throw;
            }
            // the list of unsent pictures holds account numbers and file names
            if (!install) try { File.Delete(Path.Combine(root, @"config\shotlink-queue.txt")); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            try { Delete(backup); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
        catch
        {
            if (wasRunning) StartSteam();
            throw;
        }
        if (install || wasRunning) StartSteam();
    }

    static string Explain(Exception e)
    {
        if (e is Problem) return e.Message;
        if (e is UnauthorizedAccessException) return T("ما عندي صلاحية أكتب في مجلد Steam.\nشغّل البرنامج كمسؤول (Run as administrator).", "No permission to write to the Steam folder.\nRight-click this program and choose Run as administrator.");
        return T("صار خطأ: ", "Something went wrong: ") + e.Message;
    }

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length == 2 && (args[0] == "install" || args[0] == "uninstall"))
        {
            steam = Path.GetFullPath(args[1]); manageSteam = false;
            try { Change(args[0] == "install"); return 0; }
            catch (Exception e) { File.WriteAllText(Path.Combine(steam, "setup-error.txt"), Explain(e), Utf8); return 1; }
        }
        if (args.Length == 2 && args[0] == "window") { steam = Path.GetFullPath(args[1]); manageSteam = false; }
        bool first;
        using (new Mutex(true, "Shotlink-Setup" + (manageSteam ? "" : steam.GetHashCode().ToString()), out first))
        {
            if (!first) return 0; // the window is already open
            Application.EnableVisualStyles();
            Application.Run(new Window());
        }
        return 0;
    }

    static readonly Color Back = Color.FromArgb(23, 29, 37), Panel = Color.FromArgb(35, 42, 53), Accent = Color.FromArgb(26, 159, 255),
        Ink = Color.FromArgb(240, 244, 248), Soft = Color.FromArgb(160, 172, 186), Good = Color.FromArgb(108, 203, 95), Bad = Color.FromArgb(255, 122, 107);

    static GraphicsPath Rounded(RectangleF r, float d)
    {
        var p = new GraphicsPath();
        p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    class FlatButton : Button
    {
        public bool Primary;
        bool over, down;
        public FlatButton() { SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true); Cursor = Cursors.Hand; }
        protected override void OnMouseEnter(EventArgs e) { over = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { over = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { down = true; Invalidate(); base.OnMouseDown(e); }
        protected override void OnMouseUp(MouseEventArgs e) { down = false; Invalidate(); base.OnMouseUp(e); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.Clear(Back);
            float k = g.DpiX / 96f;
            Color fill = !Enabled ? Panel : Primary ? (down ? Color.FromArgb(18, 130, 214) : over ? Color.FromArgb(64, 176, 255) : Accent) : over ? Color.FromArgb(52, 61, 75) : Panel;
            Color ink = !Enabled ? Soft : Primary ? Color.FromArgb(8, 20, 32) : Ink;
            var box = new RectangleF(2 * k, 2 * k, Width - 4 * k - 1, Height - 4 * k - 1);
            using (var p = Rounded(box, 10 * k)) using (var b = new SolidBrush(fill)) g.FillPath(b, p);
            if (Focused && ShowFocusCues)
                using (var p = Rounded(new RectangleF(k / 2, k / 2, Width - k - 1, Height - k - 1), 13 * k)) using (var pen = new Pen(Ink, k)) g.DrawPath(pen, p);
            TextRenderer.DrawText(g, Text, Font, ClientRectangle, ink, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | (arabic ? TextFormatFlags.RightToLeft : 0));
        }
    }

    class Window : Form
    {
        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int what, ref int value, int size);

        string status = "";
        readonly FlatButton install = new FlatButton { Primary = true }, remove = new FlatButton();
        readonly Image logo = Image.FromStream(Assembly.GetExecutingAssembly().GetManifestResourceStream("shotlink.png"));
        Color dot = Soft;
        bool busy;

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (busy && e.CloseReason == CloseReason.UserClosing) e.Cancel = true;
            base.OnFormClosing(e);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            int on = 1, color = ColorTranslator.ToWin32(Back);
            try { DwmSetWindowAttribute(Handle, 20, ref on, 4); DwmSetWindowAttribute(Handle, 35, ref color, 4); } catch (DllNotFoundException) { }
        }

        Label Line(string text, float size, string font, Color color, int top, int height, int right)
        {
            var l = new Label { Text = text, Font = new Font(font, size), ForeColor = color, RightToLeft = arabic ? RightToLeft.Yes : RightToLeft.No, UseMnemonic = false,
                Bounds = new Rectangle(arabic ? 28 : 28 + right, top, 424 - right, height) };
            Controls.Add(l);
            return l;
        }

        public Window()
        {
            SuspendLayout();
            AutoScaleDimensions = new SizeF(96, 96); AutoScaleMode = AutoScaleMode.Dpi; ClientSize = new Size(480, 358);
            Text = "Shotlink"; Font = new Font("Segoe UI", 10); BackColor = Back; ForeColor = Ink; DoubleBuffered = true;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen;

            Line("Shotlink", 20, "Segoe UI Semibold", Ink, 24, 38, 76);
            Line("Screenshots to your phone, for Steam", 9.5f, "Segoe UI", Soft, 62, 22, 76);
            Line(T("صوّر بـF12، وتوصلك الصورة على جوالك.", "Press F12 and the screenshot is on your phone."), 13, "Segoe UI Semibold", Ink, 112, 32, 0);
            Line(T("الصور تنرفع بحسابك لسيرفرات Valve، وتوصلك في تطبيق Steam.", "Uploaded to Valve with your account, shown in the Steam app."), 10, "Segoe UI", Soft, 148, 26, 0);

            install.Bounds = new Rectangle(118, 292, 336, 44); install.Font = new Font("Segoe UI Semibold", 11);
            remove.Text = T("إزالة", "Remove"); remove.Bounds = new Rectangle(26, 292, 84, 44);
            install.Click += delegate { Run(true); };
            remove.Click += delegate { Run(false); };
            Activated += delegate { if (!busy && !install.Enabled) Refresh(null); }; // Millennium may be ready by now
            AcceptButton = install;
            Controls.AddRange(new Control[] { install, remove });
            ResumeLayout(false); PerformAutoScale();
            Refresh(null);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; float k = g.DpiX / 96f;
            g.SmoothingMode = SmoothingMode.AntiAlias; g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.DrawImage(logo, (arabic ? 392 : 28) * k, 26 * k, 60 * k, 60 * k);
            using (var p = Rounded(new RectangleF(28 * k, 194 * k, 424 * k, 76 * k), 16 * k)) using (var b = new SolidBrush(Panel)) g.FillPath(b, p);
            using (var b = new SolidBrush(dot)) g.FillEllipse(b, (arabic ? 422 : 48) * k, 227 * k, 10 * k, 10 * k);
            // drawn here instead of in a Label: the Label got scaled twice above 100%
            var box = Rectangle.Round(new RectangleF((arabic ? 44 : 70) * k, 200 * k, 366 * k, 64 * k));
            var flags = (arabic ? TextFormatFlags.RightToLeft | TextFormatFlags.Right : 0) | TextFormatFlags.WordBreak | TextFormatFlags.TextBoxControl | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix;
            int height = Math.Min(box.Height, TextRenderer.MeasureText(g, status, Font, box.Size, flags).Height);
            TextRenderer.DrawText(g, status, Font, new Rectangle(box.X, box.Y + (box.Height - height) / 2, box.Width, height), Ink, flags);
        }

        void Show(string text, Color color) { status = AccessibleDescription = text; dot = color; Invalidate(); }

        void Refresh(string error)
        {
            bool ready = true, present = false, enabled = false;
            try { Check(); present = Directory.Exists(Path.Combine(PluginsDir, PluginName)); enabled = Enabled(); }
            catch (Exception e) { ready = false; error = Explain(e); }
            bool removable = ready && present;
            install.Enabled = ready; remove.Visible = removable; install.Primary = !present;
            int right = install.Right, left = removable ? remove.Right + remove.Left / 3 : remove.Left;
            install.Bounds = new Rectangle(left, install.Top, right - left, install.Height);
            install.Text = present ? T("إعادة التثبيت", "Reinstall") : T("تثبيت", "Install");
            if (error != null) Show(error, Bad);
            else if (present && !enabled) Show(T("مركّب بس معطّل في Millennium.\nاضغط إعادة التثبيت عشان يشتغل.", "Installed, but disabled in Millennium.\nPress Reinstall to turn it on."), Bad);
            else if (present) Show(T("مركّب ومفعّل.\nلأعلى جودة، فعّل حفظ نسخة غير مضغوطة من إعدادات Steam.", "Installed and enabled.\nFor best quality, save an uncompressed copy in Steam's settings."), Good);
            else Show(T("جاهز للتثبيت. لو Steam مفتوح بيتقفل ويفتح من جديد.", "Ready to install. If Steam is open, it will restart."), Accent);
        }

        void Run(bool installing)
        {
            busy = true; install.Enabled = remove.Enabled = false;
            Show(installing ? T("جاري التثبيت، لحظة...", "Installing...") : T("جاري الإزالة، لحظة...", "Removing..."), Accent);
            new Thread(delegate()
            {
                string error = null, details = null;
                try { Change(installing); }
                catch (Problem e) { error = e.Message; }
                catch (UnauthorizedAccessException e) { error = Explain(e); }
                catch (Exception e) { error = T("ما كملت العملية. حاول مرة ثانية.", "That did not finish. Try again."); details = e.Message; }
                try
                {
                    BeginInvoke(new Action(delegate
                    {
                        busy = false; remove.Enabled = true; Refresh(error);
                        if (details != null) MessageBox.Show(this, details, "Shotlink", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    }));
                }
                catch (InvalidOperationException) { } // the window is gone, Windows is shutting down
            }) { IsBackground = false }.Start();
        }
    }
}
