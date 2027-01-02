// The `arroxy` command on Windows: a generic launcher that runs what
// the side file beside it names, so a release's one build, signed once,
// serves every install wherever the app lives, and a moved app needs only
// its side file rewritten.  C# 5, so the compiler every Windows has
// with .NET Framework 4 builds it (build.ts).
//
// The side file is `<this file's name>.shim`, UTF-8, one entry a line,
// one word each, never quoted:
//
//   # a comment
//   run C:\Program Files\Arroxy\Arroxy.exe     the program, exactly one
//   arg C:\...\cli\main.js                     a leading argument, in order
//   env ELECTRON_RUN_AS_NODE=1                 set for the program
//   clear NODE_                                the caller's variables named so
//                                              are kept from the program; before
//                                              any env
//   need C:\...\cli\main.js                    a file that must exist too
//   gone Arroxy is no longer at ...            said when `run` or a `need` is missing
//
// The user's own arguments follow as their command line has them, never
// parsed and quoted again, so a link with `&` reaches the program whole.
// The launcher's exit code is the program's.  Ctrl+C reaches the program,
// which decides; killing the launcher kills the program, never what the
// program started.
//
// Run as `arroxy mcp`, the launcher is the relay between an agent host and
// the MCP adapter it runs (`Relay` below), so the host's server outlives an
// update of the app, which stops the adapter.
//
// A caller reading the command's output through a pipe, as a script or an
// agent does, sees it end when the program ends.  The app's binary in Node
// mode hands its inherited handles on to every process it starts, such as
// the app it opens, which would hold the caller's pipe open until it quits:
// so the program writes to pipes of the launcher's own, relayed to the
// caller's, which the launcher closes as it exits.  A console or a file is
// handed over as it is.  The program inherits only its three standard
// handles, never another the launcher got from its caller.

using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

static class Launcher
{
    [StructLayout(LayoutKind.Sequential)]
    struct StartupInfo
    {
        public int cb;
        public IntPtr reserved, desktop, title;
        public int x, y, xSize, ySize, xChars, yChars, fill, flags;
        public short showWindow, reserved2Size;
        public IntPtr reserved2, stdIn, stdOut, stdErr;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct StartupInfoEx
    {
        public StartupInfo info;
        public IntPtr attributes;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo
    {
        public IntPtr process, thread;
        public int processId, threadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct BasicLimits
    {
        public long perProcessTime, perJobTime;
        public uint flags;
        public UIntPtr minWorkingSet, maxWorkingSet;
        public uint activeProcesses;
        public UIntPtr affinity;
        public uint priorityClass, schedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ExtendedLimits
    {
        public BasicLimits basic;
        public ulong reads, writes, others, readBytes, writeBytes, otherBytes;
        public UIntPtr processMemory, jobMemory, peakProcessMemory, peakJobMemory;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct SecurityAttributes
    {
        public int length;
        public IntPtr descriptor;
        public int inherit;
    }

    delegate bool CtrlHandler(uint ctrlType);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern void GetStartupInfoW(out StartupInfo info);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcessW(string application, StringBuilder commandLine,
        IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles, uint flags,
        IntPtr environment, string directory, ref StartupInfoEx info, out ProcessInfo process);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags,
        ref IntPtr size);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute,
        IntPtr value, IntPtr size, IntPtr previous, IntPtr returnSize);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr CreateJobObjectW(IntPtr attributes, string name);

    [DllImport("kernel32.dll")]
    static extern bool SetInformationJobObject(IntPtr job, int infoClass,
        ref ExtendedLimits info, int size);

    [DllImport("kernel32.dll")]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll")]
    static extern uint ResumeThread(IntPtr thread);

    [DllImport("kernel32.dll")]
    static extern uint WaitForSingleObject(IntPtr handle, uint ms);

    [DllImport("kernel32.dll")]
    static extern bool GetExitCodeProcess(IntPtr process, out uint code);

    [DllImport("kernel32.dll")]
    static extern bool SetConsoleCtrlHandler(CtrlHandler handler, bool add);

    [DllImport("kernel32.dll")]
    static extern IntPtr GetStdHandle(int which);

    [DllImport("kernel32.dll")]
    static extern bool GetConsoleMode(IntPtr handle, out uint mode);

    [DllImport("kernel32.dll")]
    static extern uint GetFileType(IntPtr handle);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CreatePipe(out IntPtr read, out IntPtr write,
        ref SecurityAttributes attributes, uint size);

    [DllImport("kernel32.dll")]
    static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);

    [DllImport("kernel32.dll")]
    static extern bool PeekNamedPipe(IntPtr pipe, IntPtr buffer, uint size, IntPtr read,
        out uint available, IntPtr left);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool ReadFile(IntPtr handle, byte[] buffer, uint size, out uint read,
        IntPtr overlapped);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool WriteFile(IntPtr handle, byte[] buffer, uint size, out uint written,
        IntPtr overlapped);

    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);

    [DllImport("kernel32.dll")]
    static extern uint GetCurrentThreadId();

    [DllImport("kernel32.dll")]
    static extern IntPtr OpenThread(uint access, bool inherit, uint id);

    [DllImport("kernel32.dll")]
    static extern bool CancelSynchronousIo(IntPtr thread);

    [DllImport("kernelbase.dll")]
    static extern bool CompareObjectHandles(IntPtr first, IntPtr second);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool WriteConsoleW(IntPtr handle, string text, int length,
        out int written, IntPtr reserved);

    const uint CreateSuspended = 0x4;
    const uint ExtendedStartupInfoPresent = 0x80000;
    static readonly IntPtr HandleListAttribute = new IntPtr(0x20002);
    const uint KillOnJobClose = 0x2000;
    const uint SilentBreakawayOk = 0x1000;
    const int ExtendedLimitInformation = 9;
    const int UseStdHandles = 0x100;
    const int UseHotkey = 0x200;
    const int HasShellData = 0x400;
    const uint FileTypePipe = 3;
    const uint HandleFlagInherit = 1;
    const uint ThreadTerminate = 1;

    // Kept for the process's life: Windows calls it on Ctrl+C and Ctrl+Break,
    // which the program also gets.  A handler, never "ignore", which the
    // program would inherit.
    static readonly CtrlHandler Wait = delegate { return true; };

    static int Main()
    {
        string self = Assembly.GetEntryAssembly().Location;
        string side = Path.Combine(Path.GetDirectoryName(self),
            Path.GetFileNameWithoutExtension(self) + ".shim");
        Shim shim;
        try
        {
            shim = ReadShim(side);
        }
        catch (Exception e)
        {
            Say(side + ": " + e.Message);
            return 126;
        }
        string rest = Rest(Environment.CommandLine);
        if (rest.TrimEnd() == "mcp") return new Relay(side).Serve();
        string run = shim.Run;
        var needs = shim.Needs;
        string gone = shim.Gone;
        var line2 = new StringBuilder(shim.Line(rest));

        // The binary alone isn't the app: another app may be at its place
        // under its name, as old Arroxy is once a user goes back to it.
        string missing = Missing(needs, gone);
        if (missing != null)
        {
            Say(missing);
            return 127;
        }

        SetConsoleCtrlHandler(Wait, true);
        StartupInfo info;
        GetStartupInfoW(out info);
        // Output to a pipe goes through a relay; stderr through stdout's when
        // both are one pipe (`2>&1`), keeping their order.  The rest is
        // handed over as it is.
        var relays = new List<Copier>();
        IntPtr stdIn = GetStdHandle(-10), stdOut = GetStdHandle(-11), stdErr = GetStdHandle(-12);
        IntPtr outTo = Relayed(stdOut, relays);
        IntPtr errTo = relays.Count > 0 && SameObject(stdOut, stdErr) ? outTo : Relayed(stdErr, relays);
        // The hotkey and the shell's data ride in the std handles' fields.
        info.flags = (info.flags & ~(UseHotkey | HasShellData)) | UseStdHandles;
        info.stdIn = stdIn;
        info.stdOut = outTo;
        info.stdErr = errTo;
        // A caller's C runtime, as Node's, passes its own handles here too,
        // which the program's runtime would take over the ones above.
        info.reserved2 = IntPtr.Zero;
        info.reserved2Size = 0;
        // The program inherits these three and nothing else the launcher
        // holds.  A caller hands the launcher more than its three, such as
        // Node a second handle to the pipe it reads, or cmd its own caller's
        // pipe when the command's output goes to a file: passed on, the app
        // the program opens would hold them until it quits.  A handle that
        // isn't valid here, as a caller may pass, reaches the program as its
        // value alone, as it did before.
        var pass = new List<IntPtr>();
        foreach (IntPtr h in new[] { stdIn, outTo, errTo })
            if (h != IntPtr.Zero && h != new IntPtr(-1) && !pass.Contains(h) &&
                SetHandleInformation(h, HandleFlagInherit, HandleFlagInherit))
                pass.Add(h);
        var start = new StartupInfoEx();
        start.info = info;
        start.info.cb = Marshal.SizeOf(typeof(StartupInfoEx));
        ProcessInfo child;
        int startError;
        bool started = Start(run, line2, start, pass, out child, out startError);
        // The program holds the write ends now; the launcher keeps none.
        foreach (Copier r in relays) CloseHandle(r.Write);
        if (!started)
        {
            Say("Couldn't start " + run + ": error " + startError);
            return 126;
        }
        AssignProcessToJobObject(Job(), child.process);
        ResumeThread(child.thread);
        WaitForSingleObject(child.process, 0xFFFFFFFF);
        foreach (Copier r in relays) r.Finish();
        uint code;
        GetExitCodeProcess(child.process, out code);
        GC.KeepAlive(Wait);
        return unchecked((int)code);
    }

    // The side file's lines, its `env` ones set in this process.
    sealed class Shim
    {
        public string Run, Gone;
        public readonly List<string> Args = new List<string>(), Needs = new List<string>();

        // The program's command line, with the user's arguments as given.
        public string Line(string rest)
        {
            var line = new StringBuilder(Quote(Run));
            foreach (string a in Args) line.Append(' ').Append(Quote(a));
            if (rest.Length > 0) line.Append(' ').Append(rest);
            return line.ToString();
        }
    }

    static Shim ReadShim(string side)
    {
        var shim = new Shim();
        foreach (string line in ReadLines(side))
        {
            if (line.Length == 0 || line[0] == '#') continue;
            int space = line.IndexOf(' ');
            string key = space < 0 ? line : line.Substring(0, space);
            string value = space < 0 ? "" : line.Substring(space + 1);
            if (key == "run") shim.Run = value;
            else if (key == "arg") shim.Args.Add(value);
            else if (key == "need") shim.Needs.Add(value);
            else if (key == "gone") shim.Gone = value;
            else if (key == "env" && value.IndexOf('=') > 0)
                Environment.SetEnvironmentVariable(
                    value.Substring(0, value.IndexOf('=')),
                    value.Substring(value.IndexOf('=') + 1));
            else if (key == "clear" && value.Length > 0) Clear(value);
            else throw new InvalidDataException("unknown line: " + line);
        }
        if (shim.Run == null) throw new InvalidDataException("no run line");
        shim.Needs.Add(shim.Run);
        return shim;
    }

    // Takes every variable whose name starts with `prefix` out of this
    // process's environment, case aside, as Windows compares names.
    static void Clear(string prefix)
    {
        foreach (string name in new List<string>(Names()))
            if (name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                Environment.SetEnvironmentVariable(name, null);
    }

    static IEnumerable<string> Names()
    {
        foreach (object name in Environment.GetEnvironmentVariables().Keys)
            yield return (string)name;
    }

    // What to say when the program or a file it needs is gone, or null.
    static string Missing(List<string> needs, string gone)
    {
        foreach (string file in needs)
            if (!File.Exists(file)) return gone ?? (file + " is missing.");
        return null;
    }

    // Starts the program suspended, inheriting only `pass`.
    static bool Start(string run, StringBuilder line, StartupInfoEx start, List<IntPtr> pass,
        out ProcessInfo child, out int error)
    {
        uint flags = CreateSuspended;
        bool listed = true;
        if (pass.Count > 0)
        {
            start.attributes = HandleList(pass);
            listed = start.attributes != IntPtr.Zero;
            flags |= ExtendedStartupInfoPresent;
        }
        child = new ProcessInfo();
        bool started = listed &&
            CreateProcessW(run, line, IntPtr.Zero, IntPtr.Zero, pass.Count > 0,
                flags, IntPtr.Zero, null, ref start, out child);
        error = Marshal.GetLastWin32Error();
        return started;
    }

    static IntPtr job;

    // The job every program joins: it dies with the launcher, and what it
    // starts breaks away, such as the app a command opens.  Inside a job
    // that refuses this, the program runs without it (zero).
    static IntPtr Job()
    {
        if (job != IntPtr.Zero) return job;
        IntPtr made = CreateJobObjectW(IntPtr.Zero, null);
        var limits = new ExtendedLimits();
        limits.basic.flags = KillOnJobClose | SilentBreakawayOk;
        if (made != IntPtr.Zero &&
            SetInformationJobObject(made, ExtendedLimitInformation, ref limits,
                Marshal.SizeOf(typeof(ExtendedLimits))))
            job = made;
        return job;
    }

    // Whether two handles name one object, as stdout and stderr after `2>&1`.
    static bool SameObject(IntPtr a, IntPtr b)
    {
        return a == b || CompareObjectHandles(a, b);
    }

    // An attribute list that limits what a new process inherits to
    // `handles`, kept for the launcher's life; zero when Windows refuses it.
    static IntPtr HandleList(List<IntPtr> handles)
    {
        IntPtr size = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
        IntPtr list = Marshal.AllocHGlobal(size);
        if (!InitializeProcThreadAttributeList(list, 1, 0, ref size)) return IntPtr.Zero;
        IntPtr value = Marshal.AllocHGlobal(IntPtr.Size * handles.Count);
        for (int i = 0; i < handles.Count; i++)
            Marshal.WriteIntPtr(value, i * IntPtr.Size, handles[i]);
        if (!UpdateProcThreadAttribute(list, 0, HandleListAttribute, value,
                new IntPtr(IntPtr.Size * handles.Count), IntPtr.Zero, IntPtr.Zero))
            return IntPtr.Zero;
        return list;
    }

    // What the program gets for the caller's output `to`: when `to` is a
    // pipe, a pipe of the launcher's own, relayed to it; else `to` itself.
    static IntPtr Relayed(IntPtr to, List<Copier> relays)
    {
        if (GetFileType(to) != FileTypePipe) return to;
        var attributes = new SecurityAttributes();
        attributes.length = Marshal.SizeOf(typeof(SecurityAttributes));
        attributes.inherit = 1;
        IntPtr read, write;
        if (!CreatePipe(out read, out write, ref attributes, 65536)) return to;
        SetHandleInformation(read, HandleFlagInherit, 0);
        var relay = new Copier(read, write, to);
        relays.Add(relay);
        return write;
    }

    // Copies what the program writes to its pipe on to the caller's, on a
    // thread of its own.  Any process the program started may still hold
    // the pipe, so its end never comes: `Finish` stops the copy once the
    // program has ended, then passes on what is still in the pipe.  A
    // caller that closes its end ends the relay, so the program's next write
    // fails as it would have on the caller's pipe.
    sealed class Copier
    {
        readonly IntPtr read;
        public readonly IntPtr To, Write;
        readonly Thread thread;
        readonly object gate = new object();
        IntPtr native;
        bool stop, inRead;
        volatile bool broken;

        public Copier(IntPtr read, IntPtr write, IntPtr to)
        {
            this.read = read;
            To = to;
            Write = write;
            thread = new Thread(Copy);
            thread.IsBackground = true;
            thread.Start();
        }

        void Copy()
        {
            native = OpenThread(ThreadTerminate, false, GetCurrentThreadId());
            var buffer = new byte[65536];
            for (;;)
            {
                lock (gate)
                {
                    if (stop) return;
                    inRead = true;
                }
                uint got = 0;
                bool ok = ReadFile(read, buffer, (uint)buffer.Length, out got, IntPtr.Zero);
                lock (gate) inRead = false;
                // Cancelled by `Finish`, or every writer is gone.
                if (!ok) return;
                if (!Pass(buffer, got))
                {
                    broken = true;
                    CloseHandle(read);
                    return;
                }
            }
        }

        // Whether all of it reached the caller.
        bool Pass(byte[] buffer, uint count)
        {
            uint done = 0;
            while (done < count)
            {
                uint written;
                byte[] rest = buffer;
                if (done > 0)
                {
                    rest = new byte[count - done];
                    Array.Copy(buffer, done, rest, 0, count - done);
                }
                if (!WriteFile(To, rest, count - done, out written, IntPtr.Zero)) return false;
                done += written;
            }
            return true;
        }

        // Only a read is cancelled, never a write to the caller, so nothing
        // read is lost: the thread ends after the write it is in.
        public void Finish()
        {
            lock (gate) stop = true;
            while (!thread.Join(10))
                lock (gate)
                    if (inRead && native != IntPtr.Zero) CancelSynchronousIo(native);
            if (broken) return;
            // Only what the program left: a process it started may still write.
            var buffer = new byte[65536];
            uint left;
            if (!PeekNamedPipe(read, IntPtr.Zero, 0, IntPtr.Zero, out left, IntPtr.Zero)) return;
            while (left > 0)
            {
                uint got;
                uint want = Math.Min(left, (uint)buffer.Length);
                if (!ReadFile(read, buffer, want, out got, IntPtr.Zero)) break;
                if (!Pass(buffer, got)) break;
                left -= got;
            }
        }
    }

    // A line on stderr whatever its letters: UTF-16 to a console, UTF-8,
    // as the CLI writes, to a pipe or a file, never the console's code page,
    // which would garble a path in another script.
    static void Say(string line)
    {
        line += "\r\n";
        IntPtr err = GetStdHandle(-12);
        uint mode;
        int written;
        if (GetConsoleMode(err, out mode))
            WriteConsoleW(err, line, line.Length, out written, IntPtr.Zero);
        else
            using (Stream s = Console.OpenStandardError())
            {
                byte[] bytes = new UTF8Encoding(false).GetBytes(line);
                s.Write(bytes, 0, bytes.Length);
            }
    }

    // Read with every sharing mode, so the app can rename a new side file
    // over this one while a launcher reads it.
    static IEnumerable<string> ReadLines(string file)
    {
        var lines = new List<string>();
        using (var stream = new FileStream(file, FileMode.Open, FileAccess.Read,
            FileShare.ReadWrite | FileShare.Delete))
        using (var reader = new StreamReader(stream, new UTF8Encoding(false)))
        {
            string line;
            while ((line = reader.ReadLine()) != null) lines.Add(line.TrimEnd('\r'));
        }
        return lines;
    }

    // The command line after its first word, the launcher's own name, which
    // Windows parses with no escapes: quotes only toggle.
    static string Rest(string line)
    {
        int i = 0;
        bool quoted = false;
        for (; i < line.Length; i++)
        {
            char c = line[i];
            if (c == '"') quoted = !quoted;
            else if (!quoted && (c == ' ' || c == '\t')) break;
        }
        while (i < line.Length && (line[i] == ' ' || line[i] == '\t')) i++;
        return line.Substring(i);
    }

    // One word as CommandLineToArgvW reads it back: quoted, with each
    // quote and the backslashes before it or before the closing quote
    // escaped.
    static string Quote(string word)
    {
        var q = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in word)
        {
            if (c == '\\') { slashes++; continue; }
            if (c == '"') { q.Append('\\', slashes * 2 + 1); slashes = 0; q.Append('"'); continue; }
            q.Append('\\', slashes);
            slashes = 0;
            q.Append(c);
        }
        q.Append('\\', slashes * 2);
        return q.Append('"').ToString();
    }

    // **The relay** between an agent host and the MCP adapter, which the
    // launcher is when run as `arroxy mcp`.  An update of the app stops the
    // adapter (the installer stops every process its folder runs), and most
    // hosts never restart a server that died, so the relay holds the host's
    // stdio for the host's whole session and runs the adapter as its child,
    // starting it again when the host's next message comes, never as soon as
    // one dies: the installer may still be replacing the app.  It reads the
    // side file again for each child, so it follows the app wherever its
    // latest start pointed it.  Each message is one JSON line, as MCP's stdio
    // transport frames them; what the relay reads of them, and what it hands
    // a child, is the frozen contract `packages/mcp/src/stdio.ts` describes:
    //
    // - A host request a child dies before answering is answered with an
    //   error saying to call again, once: a request is sent to one child.
    //   One sent while no child can start is answered with why.
    // - A child's requests to the host go out under ids of the relay's own,
    //   so the host's answer to a dead child's question never reaches a new
    //   child's question of the same id, and the host is told a dead child's
    //   questions are cancelled.  A dead child's cut-off last line is dropped.
    // - A 2025 host's answered `initialize` and a 2026 host's acknowledged
    //   `subscriptions/listen` requests are kept and handed to each new child
    //   in `ARROXY_MCP_HANDOVER`; a listen not yet acknowledged is sent to it
    //   again instead.
    // - A child that exits with `HANDED_BACK` (an adapter older than its
    //   core, with nothing waiting for an answer either way) is followed at
    //   once by a new one, sent every host request it never answered, which
    //   it never read.
    sealed class Relay
    {
        const uint HandedBack = 75;
        const string SubscriptionId = "io.modelcontextprotocol/subscriptionId";
        const string Stopped =
            "Arroxy's MCP server stopped, as it does when Arroxy updates: call again. " +
            "If it keeps stopping, restart Arroxy's MCP server in your agent app.";

        readonly string side;
        readonly object gate = new object(), output = new object();
        readonly IntPtr hostIn, hostOut, errTo;
        readonly List<Copier> copiers = new List<Copier>();
        // The host's requests the child was sent and hasn't answered, in the
        // order sent, by id as JSON; and its listens, by the same key.
        readonly Ordered pending = new Ordered(), listens = new Ordered();
        readonly HashSet<string> acked = new HashSet<string>();
        // The children's requests to the host, by the relay's id for each.
        readonly Dictionary<string, Asked> asked = new Dictionary<string, Asked>();
        long lastAsk;
        string initialize, opening;
        Child child;
        bool closing;

        sealed class Asked
        {
            public Child From;
            public object Id;
        }

        public Relay(string side)
        {
            this.side = side;
            hostIn = GetStdHandle(-10);
            hostOut = GetStdHandle(-11);
            errTo = Relayed(GetStdHandle(-12), copiers);
        }

        public int Serve()
        {
            SetConsoleCtrlHandler(Wait, true);
            var lines = new Lines();
            var buffer = new byte[65536];
            uint got;
            // A pipe's end fails the read, and a zero-byte write to it reads
            // as nothing; a file's end reads as nothing.
            bool pipe = GetFileType(hostIn) == FileTypePipe;
            while (ReadFile(hostIn, buffer, (uint)buffer.Length, out got, IntPtr.Zero) &&
                (got > 0 || pipe))
                foreach (string l in lines.Take(buffer, got)) FromHost(l);
            Child last;
            lock (gate)
            {
                closing = true;
                last = child;
            }
            // The host closed its end: so does the relay, and the child ends.
            if (last != null)
            {
                last.Close();
                last.Ended.WaitOne();
            }
            foreach (Copier c in copiers) CloseHandle(c.Write);
            foreach (Copier c in copiers) c.Finish();
            GC.KeepAlive(Wait);
            return 0;
        }

        void FromHost(string l)
        {
            Message m = Parse(l);
            string failed = null, why = null;
            lock (gate)
            {
                if (m != null && m.Method == null && m.Id != null)
                {
                    // An answer to a child's question goes back under the
                    // child's own id, and only to that child while it runs.
                    Asked a;
                    if (!asked.TryGetValue(m.Id, out a)) return;
                    asked.Remove(m.Id);
                    if (a.From != child) return;
                    a.From.Asks.Remove(Json().Serialize(a.Id));
                    m.Object["id"] = a.Id;
                    l = Json().Serialize(m.Object);
                }
                // What the host gave up on goes before a new child is
                // handed what it set up.
                if (m != null && m.Method != null && m.Id == null && m.Cancelled != null)
                {
                    pending.Remove(m.Cancelled);
                    listens.Remove(m.Cancelled);
                    acked.Remove(m.Cancelled);
                }
                // Started before this message is recorded, which it then
                // gets once, after what the child is handed.
                if (child == null) why = StartChild();
                if (m != null && m.Method != null && m.Id != null)
                {
                    if (m.Method == "subscriptions/listen") listens.Put(m.Id, l);
                    else pending.Put(m.Id, l);
                    if (m.Method == "initialize") opening = m.Id;
                }
                if (why == null) child.Send(l);
                else if (m != null && m.Method != null && m.Id != null)
                {
                    pending.Remove(m.Id);
                    if (m.Method != "subscriptions/listen") failed = m.Id;
                }
            }
            if (failed != null) Fail(failed, why);
        }

        // Starts the next child from the side file as it is now, handing it
        // what the host set up; why it couldn't, or null.  Under `gate`.
        string StartChild()
        {
            Shim shim;
            try
            {
                shim = ReadShim(side);
            }
            catch (Exception e)
            {
                return side + ": " + e.Message;
            }
            string missing = Missing(shim.Needs, shim.Gone);
            if (missing != null) return missing;
            var handover = new Dictionary<string, object>();
            if (initialize != null) handover["initialize"] = initialize;
            var kept = new List<string>();
            var again = new List<string>();
            foreach (string id in listens.Keys)
                (acked.Contains(id) ? kept : again).Add(listens.Get(id));
            if (kept.Count > 0) handover["listens"] = kept;
            try
            {
                Environment.SetEnvironmentVariable("ARROXY_MCP_RELAY", "1");
                Environment.SetEnvironmentVariable("ARROXY_MCP_HANDOVER",
                    handover.Count == 0 ? null : Json().Serialize(handover));
            }
            catch (ArgumentException)
            {
                return "This connection is too large to hand to Arroxy's MCP server again: " +
                    "restart Arroxy's MCP server in your agent app.";
            }
            try
            {
                child = new Child(this, shim.Run, shim.Line("mcp"));
            }
            catch (Win32Exception e)
            {
                return "Couldn't start " + shim.Run + ": " + e.Message;
            }
            foreach (string l in again) child.Send(l);
            return null;
        }

        void FromChild(Child from, string l)
        {
            Message m = Parse(l);
            lock (gate)
            {
                if (m != null && m.Method == null && m.Id != null)
                {
                    if (m.Id == opening && pending.Has(m.Id))
                    {
                        initialize = pending.Get(m.Id);
                        opening = null;
                    }
                    pending.Remove(m.Id);
                    // A listen ends with its result.
                    listens.Remove(m.Id);
                    acked.Remove(m.Id);
                }
                else if (m != null && m.Method != null && m.Id != null)
                {
                    string id = Json().Serialize(++lastAsk);
                    var a = new Asked();
                    a.From = from;
                    a.Id = m.Object["id"];
                    asked[id] = a;
                    from.Asks[m.Id] = id;
                    m.Object["id"] = lastAsk;
                    l = Json().Serialize(m.Object);
                }
                else if (m != null && m.Cancelled != null)
                {
                    // A question of its own it gave up on.
                    string id;
                    if (!from.Asks.TryGetValue(m.Cancelled, out id)) return;
                    from.Asks.Remove(m.Cancelled);
                    asked.Remove(id);
                    ((Dictionary<string, object>)m.Object["params"])["requestId"] = Json().DeserializeObject(id);
                    l = Json().Serialize(m.Object);
                }
                else if (m != null && m.Acknowledged != null) acked.Add(m.Acknowledged);
            }
            ToHost(l);
        }

        void Ended(Child from, uint code)
        {
            var failed = new List<string>();
            var dropped = new List<string>();
            var again = new List<string>();
            string why = null;
            lock (gate)
            {
                if (child == from) child = null;
                foreach (string id in from.Asks.Values)
                {
                    asked.Remove(id);
                    dropped.Add(id);
                }
                bool handedBack = code == HandedBack && !closing;
                foreach (string id in pending.Keys)
                    if (handedBack) again.Add(pending.Get(id));
                    else failed.Add(id);
                pending.Clear();
                opening = null;
                // The current adapter starts at once, since the update is
                // done, and what the old one never read goes to it, one try
                // each, as the host's next message would.
                if (handedBack)
                {
                    why = StartChild();
                    foreach (string l in again)
                    {
                        Message m = Parse(l);
                        if (why != null)
                        {
                            failed.Add(m.Id);
                            continue;
                        }
                        pending.Put(m.Id, l);
                        if (m.Method == "initialize") opening = m.Id;
                        child.Send(l);
                    }
                }
            }
            foreach (string id in dropped)
                ToHost("{\"jsonrpc\":\"2.0\",\"method\":\"notifications/cancelled\",\"params\":{\"requestId\":" +
                    id + ",\"reason\":" + Json().Serialize(Stopped) + "}}");
            foreach (string id in failed) Fail(id, why ?? Stopped);
        }

        void Fail(string id, string why)
        {
            var error = new Dictionary<string, object>();
            error["code"] = -32000;
            error["message"] = why;
            ToHost("{\"jsonrpc\":\"2.0\",\"id\":" + id + ",\"error\":" + Json().Serialize(error) + "}");
        }

        void ToHost(string l)
        {
            byte[] bytes = new UTF8Encoding(false).GetBytes(l + "\n");
            lock (output)
            {
                uint done = 0;
                while (done < bytes.Length)
                {
                    uint written;
                    byte[] rest = bytes;
                    if (done > 0)
                    {
                        rest = new byte[bytes.Length - done];
                        Array.Copy(bytes, done, rest, 0, rest.Length);
                    }
                    if (!WriteFile(hostOut, rest, (uint)rest.Length, out written, IntPtr.Zero)) return;
                    done += written;
                }
            }
        }

        // Lines by key, in the order first put.
        sealed class Ordered
        {
            readonly List<string> order = new List<string>();
            readonly Dictionary<string, string> lines = new Dictionary<string, string>();

            public List<string> Keys { get { return new List<string>(order); } }
            public bool Has(string id) { return lines.ContainsKey(id); }
            public string Get(string id) { return lines[id]; }

            public void Put(string id, string l)
            {
                if (!lines.ContainsKey(id)) order.Add(id);
                lines[id] = l;
            }

            public void Remove(string id)
            {
                if (lines.Remove(id)) order.Remove(id);
            }

            public void Clear()
            {
                order.Clear();
                lines.Clear();
            }
        }

        sealed class Message
        {
            public Dictionary<string, object> Object;
            public string Method, Id, Cancelled, Acknowledged;
        }

        // One for each use: a serializer is not safe across threads.
        static JavaScriptSerializer Json()
        {
            var json = new JavaScriptSerializer();
            json.MaxJsonLength = int.MaxValue;
            json.RecursionLimit = 1000;
            return json;
        }

        // A line's `method`, its `id`, a cancellation's `requestId` and a
        // listen's acknowledgement's subscription id, each id as JSON, so 1
        // and "1" differ; null when it isn't a JSON object.
        static Message Parse(string l)
        {
            JavaScriptSerializer json = Json();
            Dictionary<string, object> o;
            try
            {
                o = json.DeserializeObject(l) as Dictionary<string, object>;
            }
            catch (Exception)
            {
                return null;
            }
            if (o == null) return null;
            var m = new Message();
            m.Object = o;
            object v;
            if (o.TryGetValue("method", out v)) m.Method = v as string;
            if (o.TryGetValue("id", out v) && v != null) m.Id = json.Serialize(v);
            Dictionary<string, object> p = o.TryGetValue("params", out v) ? v as Dictionary<string, object> : null;
            if (m.Method == "notifications/cancelled" && p != null && p.TryGetValue("requestId", out v) && v != null)
                m.Cancelled = json.Serialize(v);
            Dictionary<string, object> meta;
            if (m.Method == "notifications/subscriptions/acknowledged" && p != null &&
                p.TryGetValue("_meta", out v) && (meta = v as Dictionary<string, object>) != null &&
                meta.TryGetValue(SubscriptionId, out v) && v != null)
                m.Acknowledged = json.Serialize(v);
            return m;
        }

        // Bytes into lines: each whole line, without its `\r\n` or `\n`; a
        // blank one is skipped.
        sealed class Lines
        {
            readonly MemoryStream rest = new MemoryStream();

            public List<string> Take(byte[] buffer, uint count)
            {
                var lines = new List<string>();
                int from = 0;
                for (int i = 0; i < count; i++)
                {
                    if (buffer[i] != (byte)'\n') continue;
                    rest.Write(buffer, from, i - from);
                    string l = new UTF8Encoding(false).GetString(rest.ToArray()).TrimEnd('\r');
                    rest.SetLength(0);
                    if (l.Trim().Length > 0) lines.Add(l);
                    from = i + 1;
                }
                rest.Write(buffer, from, (int)count - from);
                return lines;
            }
        }

        // One run of the adapter, on pipes of its own: a process it starts
        // may hold them for good, so its end is told by its process ending,
        // never by its pipes'.
        sealed class Child
        {
            // Its requests to the host: its own id as JSON to the relay's.
            public readonly Dictionary<string, string> Asks = new Dictionary<string, string>();
            public readonly ManualResetEvent Ended = new ManualResetEvent(false);
            readonly Relay relay;
            readonly IntPtr process, fromChild;
            IntPtr toChild;
            readonly Thread reader, writer;
            readonly Queue<string> queue = new Queue<string>();
            readonly object gate = new object();
            // One framing for the reader and then for what is left at the
            // end, so a line read in part is finished, never split.
            readonly Lines lines = new Lines();
            IntPtr readerNative, writerNative;
            bool done, inRead, inWrite;

            public Child(Relay relay, string run, string line)
            {
                this.relay = relay;
                var attributes = new SecurityAttributes();
                attributes.length = Marshal.SizeOf(typeof(SecurityAttributes));
                attributes.inherit = 1;
                IntPtr childIn, childOut;
                if (!CreatePipe(out childIn, out toChild, ref attributes, 1 << 20))
                    throw new Win32Exception();
                if (!CreatePipe(out fromChild, out childOut, ref attributes, 1 << 20))
                {
                    CloseHandle(childIn);
                    CloseHandle(toChild);
                    throw new Win32Exception();
                }
                SetHandleInformation(toChild, HandleFlagInherit, 0);
                SetHandleInformation(fromChild, HandleFlagInherit, 0);
                StartupInfo info;
                GetStartupInfoW(out info);
                info.flags = (info.flags & ~(UseHotkey | HasShellData)) | UseStdHandles;
                info.stdIn = childIn;
                info.stdOut = childOut;
                info.stdErr = relay.errTo;
                info.reserved2 = IntPtr.Zero;
                info.reserved2Size = 0;
                var pass = new List<IntPtr> { childIn, childOut };
                if (relay.errTo != IntPtr.Zero && relay.errTo != new IntPtr(-1) &&
                    SetHandleInformation(relay.errTo, HandleFlagInherit, HandleFlagInherit))
                    pass.Add(relay.errTo);
                var start = new StartupInfoEx();
                start.info = info;
                start.info.cb = Marshal.SizeOf(typeof(StartupInfoEx));
                ProcessInfo p;
                int error;
                bool started = Start(run, new StringBuilder(line), start, pass, out p, out error);
                CloseHandle(childIn);
                CloseHandle(childOut);
                if (!started)
                {
                    CloseHandle(toChild);
                    CloseHandle(fromChild);
                    throw new Win32Exception(error);
                }
                process = p.process;
                AssignProcessToJobObject(Job(), process);
                ResumeThread(p.thread);
                CloseHandle(p.thread);
                reader = new Thread(Read);
                reader.IsBackground = true;
                writer = new Thread(Write);
                writer.IsBackground = true;
                reader.Start();
                writer.Start();
                var watcher = new Thread(Watch);
                watcher.IsBackground = true;
                watcher.Start();
            }

            public void Send(string l)
            {
                lock (gate)
                {
                    if (done) return;
                    queue.Enqueue(l);
                    Monitor.Pulse(gate);
                }
            }

            // The host closed its end: the child reads its input's end once
            // what was sent is written.
            public void Close()
            {
                Send(null);
            }

            void Write()
            {
                writerNative = OpenThread(ThreadTerminate, false, GetCurrentThreadId());
                for (;;)
                {
                    string l;
                    lock (gate)
                    {
                        while (queue.Count == 0 && !done) Monitor.Wait(gate);
                        if (done) return;
                        l = queue.Dequeue();
                        if (l == null)
                        {
                            CloseHandle(toChild);
                            toChild = IntPtr.Zero;
                            return;
                        }
                        inWrite = true;
                    }
                    byte[] bytes = new UTF8Encoding(false).GetBytes(l + "\n");
                    uint at = 0, written;
                    bool ok = true;
                    while (ok && at < bytes.Length)
                    {
                        byte[] rest = bytes;
                        if (at > 0)
                        {
                            rest = new byte[bytes.Length - at];
                            Array.Copy(bytes, at, rest, 0, rest.Length);
                        }
                        ok = WriteFile(toChild, rest, (uint)rest.Length, out written, IntPtr.Zero);
                        at += written;
                    }
                    lock (gate) inWrite = false;
                    if (!ok) return;
                }
            }

            void Read()
            {
                readerNative = OpenThread(ThreadTerminate, false, GetCurrentThreadId());
                var buffer = new byte[65536];
                for (;;)
                {
                    lock (gate)
                    {
                        if (done) return;
                        inRead = true;
                    }
                    uint got;
                    bool ok = ReadFile(fromChild, buffer, (uint)buffer.Length, out got, IntPtr.Zero);
                    lock (gate) inRead = false;
                    if (!ok) return;
                    foreach (string l in lines.Take(buffer, got)) relay.FromChild(this, l);
                }
            }

            // Once the child ended: its reading and writing stop, its whole
            // lines still in the pipe are passed on and a cut-off one
            // dropped, then the relay learns how it ended.
            void Watch()
            {
                WaitForSingleObject(process, 0xFFFFFFFF);
                lock (gate)
                {
                    done = true;
                    Monitor.Pulse(gate);
                }
                while (!reader.Join(10))
                    lock (gate)
                        if (inRead && readerNative != IntPtr.Zero) CancelSynchronousIo(readerNative);
                while (!writer.Join(10))
                    lock (gate)
                        if (inWrite && writerNative != IntPtr.Zero) CancelSynchronousIo(writerNative);
                var buffer = new byte[65536];
                uint left;
                if (PeekNamedPipe(fromChild, IntPtr.Zero, 0, IntPtr.Zero, out left, IntPtr.Zero))
                    while (left > 0)
                    {
                        uint got;
                        if (!ReadFile(fromChild, buffer, Math.Min(left, (uint)buffer.Length), out got,
                                IntPtr.Zero) || got == 0)
                            break;
                        foreach (string l in lines.Take(buffer, got)) relay.FromChild(this, l);
                        left -= got;
                    }
                uint code;
                GetExitCodeProcess(process, out code);
                CloseHandle(fromChild);
                if (toChild != IntPtr.Zero) CloseHandle(toChild);
                CloseHandle(process);
                if (readerNative != IntPtr.Zero) CloseHandle(readerNative);
                if (writerNative != IntPtr.Zero) CloseHandle(writerNative);
                relay.Ended(this, code);
                Ended.Set();
            }
        }
    }
}
