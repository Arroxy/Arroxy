# Runs a bash script with the rights of a standard Windows user, and ends with
# its exit code:
#
#   pwsh.exe -ExecutionPolicy Bypass -File ci-standard-user.ps1 <bash.exe> <script>
#
# GitHub's Windows runner works as an administrator, and most people don't: a
# test that only an administrator passes, such as one that makes a file link,
# would be green there and fail for them.  The script keeps this user, folder,
# environment, console and output, and everything it starts has the same few
# rights.  It gets this process's own token with the administrators' group and
# privileges taken out, as Windows itself starts an administrator's programs
# until they ask for more.
param([string]$Bash, [string]$Script)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;

public static class StandardUser {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct StartupInfo {
    public int cb; public string reserved, desktop, title;
    public int x, y, xSize, ySize, xChars, yChars, fill, flags;
    public short show, reserved2; public IntPtr reserved3, input, output, error;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct ProcessInfo { public IntPtr process, thread; public int pid, tid; }
  [StructLayout(LayoutKind.Sequential)]
  struct Label { public IntPtr sid; public int attributes; }

  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int which);
  [DllImport("kernel32.dll", SetLastError = true)] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr process, out int code);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool CreateRestrictedToken(IntPtr token, uint flags,
    uint disabled, IntPtr disable, uint deleted, IntPtr delete, uint restricted, IntPtr restrict, out IntPtr made);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr token, int what, IntPtr value, int length);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessAsUser(IntPtr token,
    string program, StringBuilder command, IntPtr processSecurity, IntPtr threadSecurity, bool inherit, uint flags,
    IntPtr environment, string folder, ref StartupInfo startup, out ProcessInfo made);

  static void Must(bool done) { if (!done) throw new Win32Exception(); }
  static IntPtr Copied(byte[] bytes) {
    IntPtr at = Marshal.AllocHGlobal(bytes.Length);
    Marshal.Copy(bytes, 0, at, bytes.Length);
    return at;
  }
  static IntPtr Sid(SecurityIdentifier sid) {
    byte[] bytes = new byte[sid.BinaryLength];
    sid.GetBinaryForm(bytes, 0);
    return Copied(bytes);
  }
  static void Set<T>(IntPtr token, int what, T value) where T : struct {
    int size = Marshal.SizeOf(typeof(T));
    IntPtr at = Marshal.AllocHGlobal(size);
    Marshal.StructureToPtr(value, at, false);
    Must(SetTokenInformation(token, what, at, size));
  }

  public static int Run(string program, string command) {
    const uint AllAccess = 0xF01FF, LuaToken = 0x4;
    const int Owner = 4, DefaultDacl = 6, IntegrityLevel = 25, UseStdHandles = 0x100, GenericAll = 0x10000000;
    IntPtr mine, token;
    Must(OpenProcessToken(GetCurrentProcess(), AllAccess, out mine));
    Must(CreateRestrictedToken(mine, LuaToken, 0, IntPtr.Zero, 0, IntPtr.Zero, 0, IntPtr.Zero, out token));
    // What it makes is the user's, no longer the administrators'.
    SecurityIdentifier user = WindowsIdentity.GetCurrent().User;
    Set(token, Owner, Sid(user));
    RawAcl acl = new RawAcl(GenericAcl.AclRevision, 2);
    foreach (SecurityIdentifier who in new[] { user, new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null) })
      acl.InsertAce(acl.Count, new CommonAce(AceFlags.None, AceQualifier.AccessAllowed, GenericAll, who, false, null));
    byte[] bytes = new byte[acl.BinaryLength];
    acl.GetBinaryForm(bytes, 0);
    Set(token, DefaultDacl, Copied(bytes));
    // Medium, a standard user's.
    Set(token, IntegrityLevel, new Label { sid = Sid(new SecurityIdentifier("S-1-16-8192")), attributes = 0x20 });

    StartupInfo startup = new StartupInfo();
    startup.cb = Marshal.SizeOf(typeof(StartupInfo));
    startup.flags = UseStdHandles;
    startup.input = GetStdHandle(-10);
    startup.output = GetStdHandle(-11);
    startup.error = GetStdHandle(-12);
    ProcessInfo made;
    Must(CreateProcessAsUser(token, program, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero, true, 0,
      IntPtr.Zero, null, ref startup, out made));
    Must(WaitForSingleObject(made.process, 0xFFFFFFFF) == 0);
    int code;
    Must(GetExitCodeProcess(made.process, out code));
    // Bash keeps the last byte alone, which is 0 for an MSYS program a signal
    // ended.
    return code != 0 && (code & 0xFF) == 0 ? 1 : code;
  }
}
'@
exit [StandardUser]::Run($Bash, "`"$Bash`" --noprofile --norc `"$Script`"")
